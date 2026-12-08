"use client";

import React, { useState, useEffect, useRef, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";

import Navbar from "@/components/Navbar"

import Journal from "@/components/Journal";
import { 
  ArrowUp, 
  Terminal, 
  Zap, 
  Info, 
  ChevronDown, 
  Repeat2,
  TrendingUp,
  Check,
  Plus,
  LoaderCircle,
  MessageCircle,
  X,
  ChartNoAxesColumn,
  Calendar,
  Search ,
  Lock,
} from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import Pricing from "@/components/Pricing";
import * as LightweightCharts from 'lightweight-charts';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useSearchParams } from "next/navigation";

import AssistantMessage from "@/components/AssistantMessage";
import {
  streamChat,
  ChatHttpError,
  type AgentStep,
  type ChatSource,
  type ChatEvent,
} from "@/lib/chatStream";

const avatarVariants = {
  initial: { opacity: 0, scale: 0.88 },
  animate: {
    opacity: 1,
    scale: 1,
    transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] as const },
  },
};

const cn = (...classes: (string | boolean | undefined | null)[]) => 
  classes.filter(Boolean).join(" ");

interface TradeLines {
  entry: number;
  tp: number;
  sl: number;
  side: string;
  amount?: number;    // add this
  leverage?: number;  // add this
  startTime?: number;
}

interface AdvancedChartProps {
  tradeLines: TradeLines | null;
  onPriceUpdate: (price: string) => void;
  symbol?: string;
  onSymbolChange?: (s: string) => void;   // add
  symbolLocked?: boolean;                  // add
  onIntervalChange?: (interval: string) => void;
  onClose?: () => void;
  canClose?: boolean;
}

interface TradeWidgetProps {
  onReset: () => void;
  onAccept: (params: any) => Promise<number | boolean | void> | number | boolean | void;
  disabled: boolean;
  onPriceChange: (lines: TradeLines) => void;
  price: string | null;
  initialData: {
    side?: string;
    symbol?: string;
    leverage?: number | string;
    take_profit?: number | string;
    stop_loss?: number | string;
    research_summary?: string;
  };
}


interface TradeParams {
  symbol: string;
  side: string;
  leverage: string;
  amount: string;
  tp: string;
  sl: string;
  entry: number;
}


interface StreamState {
  text: string;
  steps: AgentStep[];
  searches: string[];
  sources: ChatSource[];
  streaming: boolean;
}

interface Message {
  id?: string;
  role: "user" | "ai";
  content: string | React.ReactNode;
  stream?: StreamState;
}

interface CoinItem {
  symbol: string; // "BTC/USDT"
  base: string;   // "BTC"
  price: number;
  change: number; // 24h %
  volume: number;
}

const CoinLogo = memo(function CoinLogo({ base, size = 28 }: { base: string; size?: number }) {
  const [failed, setFailed] = useState(false);

  // Binance uses names like 1000PEPE, but icon sites use PEPE
  const name = base.replace(/^1000000|^1000/, "").toLowerCase();

  if (failed) {
    return (
      <div
        style={{ width: size, height: size }}
        className="rounded-full bg-white/10 text-white/70 text-[10px] font-bold flex items-center justify-center shrink-0"
      >
        {base.slice(0, 1)}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://assets.coincap.io/assets/icons/${name}@2x.png`}
      alt={base}
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
      className="rounded-full shrink-0 bg-white/5"
    />
  );
});

const SymbolPicker = memo(function SymbolPicker({
  symbol,
  onSelect,
  disabled,
}: {
  symbol: string;
  onSelect: (s: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [coins, setCoins] = useState<CoinItem[]>([]);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // fetch the list each time the menu opens (fresh prices)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    fetch("https://fapi.binance.com/fapi/v1/ticker/24hr")
      .then((r) => r.json())
      .then((raw: any[]) => {
        if (!alive) return;
        const list = raw
          .filter((t) => t.symbol.endsWith("USDT") && !t.symbol.includes("_"))
          .map((t) => {
            const base = t.symbol.slice(0, -4);
            return {
              symbol: `${base}/USDT`,
              base,
              price: parseFloat(t.lastPrice),
              change: parseFloat(t.priceChangePercent),
              volume: parseFloat(t.quoteVolume),
            };
          })
          .sort((a, b) => b.volume - a.volume);
        setCoins(list);
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false));

   if (window.matchMedia("(min-width: 768px)").matches) {
  setTimeout(() => inputRef.current?.focus(), 50);
}
    return () => { alive = false; };
  }, [open]);

  // close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const filtered = React.useMemo(() => {
    const q = query.trim().toUpperCase();
    const list = q ? coins.filter((c) => c.base.includes(q)) : coins;
    return list.slice(0, 80);
  }, [coins, query]);

  const fmtPrice = (p: number) =>
    p >= 1 ? p.toLocaleString("en-US", { maximumFractionDigits: 2 }) : p.toFixed(5);

  return (
    <div ref={wrapRef} className="relative pointer-events-auto">
      <button
  disabled={disabled}
  onClick={() => setOpen((v) => !v)}
  className="flex items-center gap-2 font-semibold text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
>
  <CoinLogo key={symbol} base={symbol.split("/")[0]} size={20} />
{symbol}
  <ChevronDown size={14} className={cn("text-white/50 transition-transform", open && "rotate-180")} />
</button>

      {open && (
       <div className="absolute top-full left-0 mt-2 w-64 bg-[#0d0d0d] rounded-xl shadow-2xl overflow-hidden">
  {/* Search */}
  <div className="flex items-center gap-2 px-3 py-4">
    <Search size={15} className="text-white/40" />
    <input
      ref={inputRef}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      placeholder="Search coin"
      className="flex-1 bg-transparent outline-none  text-white placeholder:text-white/30"
    />
    {query && (
      <X size={12} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
    )}
  </div>

  {/* List */}
  <div className="max-h-60 overflow-y-auto custom-scrollbar p-1">
            {loading && coins.length === 0 && (
              <div className="p-4 text-center text-xs text-white/40">Loading…</div>
            )}
            {!loading && filtered.length === 0 && (
              <div className="p-4 text-center text-xs text-white/40">No coin found</div>
            )}
            {filtered.map((c) => (
              <button
                key={c.symbol}
                onClick={() => {
                  onSelect(c.symbol);
                  setOpen(false);
                  setQuery("");
                }}
                className={cn(
                  "w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left hover:bg-white/5 transition-colors cursor-pointer",
                  c.symbol === symbol && "bg-white/5"
                )}
              >
                <div className="flex items-center gap-3">
  <CoinLogo key={c.base} base={c.base} />
  <div className="flex flex-col">
    <span className="text-sm font-semibold text-white">{c.base}</span>
    <span className="text-[10px] text-white/30">USDT Perp</span>
  </div>
</div>
                <div className="flex flex-col items-end">
                  <span className="text-sm text-white">{fmtPrice(c.price)}</span>
                  <span className={cn("text-[11px] font-medium", c.change >= 0 ? "text-[#00E676]" : "text-[#FF1744]")}>
                    {c.change >= 0 ? "+" : ""}{c.change.toFixed(2)}%
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

const AdvancedChart = memo(function AdvancedChart({ tradeLines, onPriceUpdate, symbol = "BTC/USDT", onSymbolChange, symbolLocked, onIntervalChange, onClose, canClose }: AdvancedChartProps) {
  // 1. Properly typed refs using the imported library types
  const chartInstance = useRef<LightweightCharts.IChartApi | null>(null);
  const seriesRef = useRef<LightweightCharts.ISeriesApi<"Candlestick"> | null>(null);
  const tpFillRef = useRef<LightweightCharts.ISeriesApi<"Baseline"> | null>(null);
  const slFillRef = useRef<LightweightCharts.ISeriesApi<"Baseline"> | null>(null);

  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);

  const container = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeLinesRef = useRef<LightweightCharts.IPriceLine[]>([]);
  const [badgeY, setBadgeY] = useState<{ entry: number | null; tp: number | null; sl: number | null }>({ entry: null, tp: null, sl: null });
  const [interval, setInterval] = useState("15m");
  const [isChartReady, setIsChartReady] = useState(false);
  const [futureCandlesBox, setFutureCandlesBox] = useState(44);
  const [livePrice, setLivePrice] = useState<number | null>(null);

  const timeframes = ["1m", "5m", "15m", "1h", "4h", "1d"];

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]);

  const updateVisuals = (lines: TradeLines | null) => {
    // 2. NO MORE "window.LightweightCharts" check. Just check the refs.
    if (!seriesRef.current || !chartInstance.current) return;

    // CLEAR PREVIOUS LINES & FILLS
    activeLinesRef.current.forEach(line => seriesRef.current?.removePriceLine(line));
    activeLinesRef.current = [];
    if (tpFillRef.current) { chartInstance.current.removeSeries(tpFillRef.current); tpFillRef.current = null; }
    if (slFillRef.current) { chartInstance.current.removeSeries(slFillRef.current); slFillRef.current = null; }

    if (!lines) return;

    const { entry, tp, sl, side } = lines;
    const isBuy = side.toUpperCase() === 'BUY';

    // 3. Use the imported LightweightCharts directly
    tpFillRef.current = chartInstance.current.addBaselineSeries({
      baseValue: { type: 'price', price: entry },
topFillColor1: isBuy ? 'rgba(0, 230, 118, 0.30)' : 'rgba(0,0,0,0)',
topFillColor2: isBuy ? 'rgba(0, 230, 118, 0.20)' : 'rgba(0,0,0,0)',
      bottomFillColor1: !isBuy ? 'rgba(0, 230, 118, 0.25)' : 'rgba(0,0,0,0)',
      bottomFillColor2: !isBuy ? 'rgba(0, 230, 118, 0.05)' : 'rgba(0,0,0,0)',
      lineVisible: false, 
      priceLineVisible: false, 
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    slFillRef.current = chartInstance.current.addBaselineSeries({
      baseValue: { type: 'price', price: entry },
      topFillColor1: !isBuy ? 'rgba(255, 23, 68, 0.30)' : 'rgba(0,0,0,0)',
      topFillColor2: !isBuy ? 'rgba(255, 23, 68, 0.20)' : 'rgba(0,0,0,0)',
      bottomFillColor1: isBuy ? 'rgba(255, 23, 68, 0.25)' : 'rgba(0,0,0,0)',
      bottomFillColor2: isBuy ? 'rgba(255, 23, 68, 0.05)' : 'rgba(0,0,0,0)',
      lineVisible: false,
      priceLineVisible: false, 
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const intervalMap: Record<string, number> = {
  "1m": 60, "5m": 300, "15m": 900,
  "1h": 3600, "4h": 14400, "1d": 86400
};
const intervalSecs = intervalMap[interval] || 900;

// use the chart's own virtual clock, not the parent's real-time timestamp
const startTime = (tradeOpenTimeRef.current ?? currentChartTimeRef.current) as LightweightCharts.UTCTimestamp;
const endTime = (startTime + intervalSecs * futureCandlesBox) as LightweightCharts.UTCTimestamp;

tpFillRef.current.setData([{ time: startTime, value: tp }, { time: endTime, value: tp }]);
slFillRef.current.setData([{ time: startTime, value: sl }, { time: endTime, value: sl }]);

    const eLine = seriesRef.current.createPriceLine({ 
      price: entry, color: isBuy ? '#1e3a8a' : '#FF1744', 
      lineWidth: 2, lineStyle: LightweightCharts.LineStyle.Solid
    });
    const tLine = seriesRef.current.createPriceLine({ 
      price: tp, color: '#00E676', lineWidth: 2, lineStyle: LightweightCharts.LineStyle.Solid
    });
    const sLine = seriesRef.current.createPriceLine({ 
      price: sl, color: '#FF1744', lineWidth: 2, lineStyle: LightweightCharts.LineStyle.Solid
    });

    activeLinesRef.current = [eLine, tLine, sLine];
  };

   // Effect 1: create the chart once on mount
  useEffect(() => {
    if (!container.current) return;

    const chart = LightweightCharts.createChart(container.current, {
      layout: { background: { color: "#000" }, textColor: "#DDD" },
      grid: { vertLines: { color: "rgba(255,255,255,0.05)" }, horzLines: { color: "rgba(255,255,255,0.05)" } },
      width: container.current.clientWidth,
      height: container.current.clientHeight,
      timeScale: { timeVisible: true, borderVisible: false },
      rightPriceScale: { borderVisible: false }
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#00E676", downColor: "#FF1744", borderVisible: false,
      wickUpColor: "#00E676", wickDownColor: "#FF1744", priceLineColor: "#FFFFFF",
    });

    chartInstance.current = chart;
    seriesRef.current = candleSeries;
    setIsChartReady(true);

    const handleResize = () => {
      if (container.current && chartInstance.current) {
        chartInstance.current.applyOptions({ width: container.current.clientWidth, height: container.current.clientHeight });
      }
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (chartInstance.current) chartInstance.current.remove();
    };
  }, []);

 

  // Effect 2: track badge Y-positions, independent of chart creation
  useEffect(() => {
    if (!tradeLines || !seriesRef.current) {
      setBadgeY({ entry: null, tp: null, sl: null });
      return;
    }

    let rafId: number;
    const update = () => {
      if (seriesRef.current) {
        setBadgeY({
          entry: seriesRef.current.priceToCoordinate(tradeLines.entry),
          tp: seriesRef.current.priceToCoordinate(tradeLines.tp),
          sl: seriesRef.current.priceToCoordinate(tradeLines.sl),
        });
      }
      rafId = requestAnimationFrame(update);
    };
    update();

    return () => cancelAnimationFrame(rafId);
  }, [tradeLines, isChartReady]);

  useEffect(() => {
  if (!isChartReady || !seriesRef.current) return;
  
  let isCurrent = true; // Flag to prevent race conditions
  const intervalMap: Record<string, number> = {
    "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400
  };
  const intervalSecs = intervalMap[interval] || 900;

  seriesRef.current.setData([]);

  const binanceSymbol = symbol.replace("/", "").toUpperCase();

  // 1. Immediate Cleanup of existing socket
  if (wsRef.current) {
    wsRef.current.onmessage = null;
    wsRef.current.close();
    wsRef.current = null;
  }

  const restBase = "https://fapi.binance.com/fapi/v1";
  const wsBase = "fstream.binance.com/market";

  type BinanceKline = [number, string, string, string, string, string, number, string, number, string, string, string];

  // 2. Clear current data so the chart doesn't show old candles while loading
  seriesRef.current.setData([]);

  fetch(`${restBase}/klines?symbol=${binanceSymbol}&interval=${interval}&limit=300`)
    .then(res => res.json())
    .then((raw: BinanceKline[]) => {
      // If symbol changed while we were fetching, STOP.
      if (!isCurrent) return;

      const data = raw.map((c: BinanceKline) => ({
        time: (c[0] / 1000) as LightweightCharts.UTCTimestamp, 
        open: parseFloat(c[1]), 
        high: parseFloat(c[2]), 
        low: parseFloat(c[3]), 
        close: parseFloat(c[4])
      }));
      
      if (seriesRef.current) {
        const intervalSecs2 = ({ "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 })[interval] || 900;
const lastCandle = data[data.length - 1];
const futureCandles = Array.from({ length: futureCandlesBox }, (_, i) => ({
  time: (lastCandle.time + intervalSecs2 * (i + 1)) as LightweightCharts.UTCTimestamp,
  open: lastCandle.close, high: lastCandle.close,
  low: lastCandle.close, close: lastCandle.close,
}));
seriesRef.current.setData([...data, ...futureCandles]);
        chartInstance.current?.timeScale().fitContent();
      }

      if (tradeLines) updateVisuals(tradeLines);

      const socket = new WebSocket(`wss://${wsBase}/ws/${binanceSymbol.toLowerCase()}@kline_${interval}`);
      wsRef.current = socket;

      socket.onmessage = (event) => {
        if (!isCurrent) return; // Ignore if component updated
        
        const k = JSON.parse(event.data).k;
        currentChartTimeRef.current = k.t / 1000; 
        if (onPriceUpdate) onPriceUpdate(parseFloat(k.c).toFixed(2));
        setLivePrice(parseFloat(k.c));
        
        if (seriesRef.current && isChartReady) {
          try {
            const candleTime = (k.t / 1000) as LightweightCharts.UTCTimestamp;
const currentData = seriesRef.current.data() as any[];
const realData = currentData.filter((c: any) => c.time <= candleTime);
const intervalSecs3 = ({ "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 })[interval] || 900;
const futureCandles2 = Array.from({ length: futureCandlesBox }, (_, i) => ({
  time: (candleTime + intervalSecs3 * (i + 1)) as LightweightCharts.UTCTimestamp,
  open: parseFloat(k.c), high: parseFloat(k.c),
  low: parseFloat(k.c), close: parseFloat(k.c),
}));
seriesRef.current.setData([...realData, ...futureCandles2]);
seriesRef.current.update({
  time: candleTime,
  open: parseFloat(k.o), high: parseFloat(k.h),
  low: parseFloat(k.l), close: parseFloat(k.c),
});
          } catch (e) {
            console.warn("Socket update skipped: Chart re-loading");
          }
        }
      };
    });

  // 3. Cleanup function for the effect
  return () => {
    isCurrent = false;
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  };
}, [isChartReady, symbol, interval]);

useEffect(() => {
  if (tradeLines && !hadTradeLinesRef.current) {
    tradeOpenTimeRef.current = currentChartTimeRef.current;
  }
  if (!tradeLines) {
    tradeOpenTimeRef.current = null;
  }
  hadTradeLinesRef.current = !!tradeLines;
}, [tradeLines]);

  useEffect(() => {
    if (isChartReady) updateVisuals(tradeLines);
  }, [tradeLines, isChartReady]);

  const calcPnl = (target: number) => {
  if (!tradeLines) return 0;
  const { entry, side, amount = 0, leverage = 1 } = tradeLines;
  const isBuy = side.toUpperCase() === "BUY";
  const move = isBuy ? (target - entry) / entry : (entry - target) / entry;
  return amount * leverage * move;
};

const calcQty = () => {
  if (!tradeLines || !tradeLines.entry) return "0";
  const { entry, amount = 0, leverage = 1 } = tradeLines;
  const qty = (amount * leverage) / entry;
  return qty.toFixed(4);
};

  return (
    <div className="flex-1 w-full bg-black relative overflow-hidden flex flex-col"> 
      <div className="absolute top-4 left-4 z-20 flex items-center gap-3 gap-1 pointer-events-none bg-black p-2 rounded-xl">
       <SymbolPicker
  symbol={symbol}
  onSelect={(s) => onSymbolChange?.(s)}
  disabled={symbolLocked}
/>
        
        <div className="pointer-events-auto">
        
        <Select value={interval} onValueChange={setInterval}>
  <SelectTrigger className="border-none bg-transparent p-2 focus:ring-0 focus:ring-offset-0 gap-1 text-[11px] font-semibold text-white/70  hover:text-white transition-colors cursor-pointer outline-none">
    <SelectValue />
  </SelectTrigger>
  <SelectContent side="top" sideOffset={3} align="start" position="popper" className="text-white border-0">
    {timeframes.map((tf) => (
      <SelectItem
        key={tf}
        value={tf}
        className="text-[11px] font-semibold focus:text-white cursor-pointer transition-colors"
      >
        {tf.toUpperCase()}
      </SelectItem>
    ))}
  </SelectContent>
</Select>

      </div>
      </div>
      <div className="absolute inset-0 h-full w-full" ref={container} />
      {tradeLines && (
  <div className="absolute inset-0 pointer-events-none z-10">
    {badgeY.tp !== null && (
      <div className="absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#00E676] text-[#00E676] text-xs font-semibold px-3 py-1 rounded-lg"
           style={{ top: badgeY.tp }}>
        <span>{calcQty()}</span>
        |
        <span>{calcPnl(tradeLines.tp) >= 0 ? "+" : ""}{calcPnl(tradeLines.tp).toFixed(2)} USD</span>
      </div>
    )}
    {badgeY.entry !== null && (
      <div className={cn(
        "absolute right-28 -translate-y-1/2 flex items-center gap-2 text-xs font-semibold rounded-lg pr-2 border bg-black",
        tradeLines.side.toUpperCase() === "BUY" ? " border-blue-500 text-blue-400" : " border-[#FF1744] text-[#FF1744]"
      )} style={{ top: badgeY.entry }}>
        <span className={`${tradeLines.side.toUpperCase() === "BUY" ? "bg-blue-500" : " bg-[#FF1744]"} p-1 px-2
        rounded-l-lg text-white`}>{calcQty()}</span>

        <span>
  {livePrice !== null
    ? `${calcPnl(livePrice) >= 0 ? "+" : ""}${calcPnl(livePrice).toFixed(2)} USD`
    : "0.00 USD"}
</span>

{canClose && (
          <button
            onClick={onClose}
            className="pointer-events-auto cursor-pointer px-1.5 text-white/60 hover:text-white"
          >
            ✕
          </button>
        )}

      </div>
    )}
    {badgeY.sl !== null && (
      <div className="absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#FF1744] text-[#FF1744] text-xs font-semibold px-3 py-1 rounded-lg"
           style={{ top: badgeY.sl }}>
        <span>{calcQty()}</span>
        |
        <span>{calcPnl(tradeLines.sl).toFixed(2)} USD</span>
      </div>
    )}
  </div>
)}
    </div>
  );
});

/**
 * INTERACTIVE TRADE WIDGET COMPONENT (Exact UI preserved)
 */
const TradeWidget = memo(function TradeWidget({ onReset, onAccept, disabled, onPriceChange, price , initialData}: TradeWidgetProps) {
  const [side, setSide] = useState(initialData?.side || "buy"); 
  const [amount, setAmount] = useState("100");
  const [symbol, setSymbol] = useState(initialData?.symbol || "BTC/USDT");
  const [leverage, setLeverage] = useState(initialData?.leverage?.toString() || "10");
  const [tp, setTp] = useState(initialData?.take_profit?.toString() || "");
  const [sl, setSl] = useState(initialData?.stop_loss?.toString() || "");
  const [showMobileTip, setShowMobileTip] = useState(false);

// null = not yet captured, so we track live price. Once set, it's frozen forever.
const [capturedEntry, setCapturedEntry] = useState<number | null>(null);

const livePrice = price || "0.00";
const displayPrice = capturedEntry !== null ? capturedEntry.toString() : livePrice;
const entry = capturedEntry !== null ? capturedEntry : parseFloat(livePrice);

 const toggleMobileTip = () => {
    // Only show tooltip on small screens
    if (window.innerWidth < 768) {
      setShowMobileTip(!showMobileTip)
    }
  }

  const formatUSD = (value: string | number) => {
  if (!value) return "";
  return Number(value).toLocaleString("en-US");
};

// Inside TradeWidget component
const { toWin, roiPercentage } = React.useMemo(() => {
  const amt = parseFloat(amount) || 0;
  const lev = parseFloat(leverage) || 1;
  const targetPrice = parseFloat(tp) || 0;

  if (entry > 0 && targetPrice > 0 && amt > 0) {
    // 1. Calculate the raw price move percentage
    // For BUY: (TP - Entry) / Entry
    // For SELL: (Entry - TP) / Entry
    const isBuy = side.toUpperCase() === "BUY";
    const priceMove = isBuy 
      ? (targetPrice - entry) / entry 
      : (entry - targetPrice) / entry;
    
    // 2. Multiply by leverage for ROI
    const roi = priceMove * lev;
    
    // 3. Calculate Final Amount (Initial + Profit)
    const profit = amt * roi;
    const totalWin = amt + profit;

    return {
      toWin: totalWin.toFixed(2),
      roiPercentage: (roi * 100).toFixed(2) // Converts 0.267 to "267"
    };
  }
  
  return { toWin: "0.00", roiPercentage: "0" };
}, [amount, leverage, tp, entry, side]);
  

useEffect(() => {
  if (disabled) return; 
  if (onPriceChange) {
    onPriceChange({ 
      entry, 
      tp: parseFloat(tp), 
      sl: parseFloat(sl), 
      side,
      amount: parseFloat(amount),
      leverage: parseFloat(leverage)
    });
  }
}, [entry, tp, sl, side, amount, leverage, onPriceChange]);
  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "bg-[#191b1b]/40 rounded-2xl p-4 space-y-4 shadow-2xl transition-opacity",
        disabled && "opacity-10 pointer-events-none"
      )}
    >
      <div className="grid grid-cols-2 rounded-xl overflow-hidden font-bold ">
        <button 
          onClick={() => !disabled && setSide("SELL")}
          className={cn(
            "p-3 transition-all text-left  cursor-pointer",
            side === "SELL" ? "bg-[#FF1744]/20 text-[#FF1744]" : "bg-[#2a2b2b] text-[#d1d1d1] opacity-50 hover:opacity-100"
          )}
        >
          <span className="text-[10px] uppercase opacity-70 block mb-1">SELL</span>
          <div className="text-xl tracking-tighter">{displayPrice}</div>
        </button>
        <button 
          onClick={() => !disabled && setSide("BUY")}
          className={cn(
            "p-3 transition-all text-right cursor-pointer",
            side === "BUY" ? "bg-blue-500/20 text-blue-500" : "bg-[#2a2b2b] text-[#d1d1d1] opacity-50 hover:opacity-100"
          )}
        >
          <span className="text-[10px] uppercase opacity-70 block mb-1">BUY</span>
          <div className="text-xl tracking-tighter">{displayPrice}</div>
        </button>
      </div>

      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-white/30 px-1">
            Amount
          </div>
          <div className="flex items-center py-2 border-b border-white/10 transition-all">


<input 
  disabled={disabled}
  type="text" 
  inputMode="decimal"
  value={amount ? `$${formatUSD(amount)}` : ''} 
  onChange={(e) => {
    const rawValue = e.target.value.replace(/[^0-9.]/g, '');
    setAmount(rawValue);
  }}
  className="bg-transparent outline-none text-white text-right text-2xl w-full p-0 focus:ring-0"
  placeholder="$0"
/>
</div>
        </div>

        <div className="flex justify-between items-center">
                  <div className="flex justify-between items-center w-full">
                  <div className="flex flex-col gap-1">
    <span >To Win</span>
    {/* Displaying the exact ROI percentage */}
    <span className="text-zinc-500">
      +{roiPercentage}% 
      <span className="text-zinc-500 px-2">
      <Tooltip  open={showMobileTip || undefined}>
                  <TooltipTrigger asChild>
                    <button type="button" className="outline-none">
                      <Info  onClick={toggleMobileTip} size={13} className="text-zinc-600 hover:text-zinc-300 transition-colors" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    <p>ROI (Return on Investment)</p>
                  </TooltipContent>
                </Tooltip>
      </span>
    </span>
  </div> 
                  <span className={cn(
  "text-2xl",
  Number(toWin) < (parseFloat(amount) || 0) ? "text-red-500" : "text-green-500"
)}>
  {toWin ? `$${Number(toWin).toLocaleString("en-US")}` : "$0"}
</span>
                  </div>
                  </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">Symbol</label>
            <div className="flex items-center gap-2 p-2.5 px-3 rounded-lg bg-[#0d0d0d] ">
              <input 
                disabled={true}
                type="text" 
                value={symbol} 
                className="bg-transparent border-none outline-none font-medium text-white text-[13px] w-full p-0 focus:ring-0"
              />
            </div>
          </div>
          <div className="space-y-3">
  <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">Leverage</label>

  {/* Value display with – and + */}
  <div className="flex items-center gap-2">
    <button
      disabled={disabled}
      onClick={() => setLeverage(v => String(Math.max(1, parseInt(v) - 1)))}
      className="w-8 h-8 rounded bg-white/10 text-white text-lg flex items-center justify-center hover:bg-white/20 disabled:opacity-30 cursor-pointer"
    >−</button>

    <div className="flex-1 text-center text-white font-bold text-xl tracking-tight">
      {leverage}<span className="text-white text-base font-normal">x</span>
    </div>

    <button
      disabled={disabled}
      onClick={() => setLeverage(v => String(Math.min(125, parseInt(v) + 1)))}
      className="w-8 h-8 rounded bg-white/10 text-white text-lg flex items-center justify-center hover:bg-white/20 disabled:opacity-30 cursor-pointer"
    >+</button>
  </div>

  {/* Slider track with dot markers */}
  <div className="relative px-1 py-2">
    {/* Track */}
    <div className="relative h-[3px] rounded-full bg-white/15 mx-1">
      <div
        className="absolute left-0 top-0 h-full rounded-full bg-white transition-all"
        style={{ width: `${((parseInt(leverage) - 1) / 124) * 100}%` }}
      />
      {/* Thumb dot */}
      <div
        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-white border-2 border-black shadow transition-all"
        style={{ left: `${((parseInt(leverage) - 1) / 124) * 100}%` }}
      />
      {/* Tick dots */}
      {[1, 25, 50, 75, 100, 125].map(v => (
        <div
          key={v}
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full border border-white/30"
          style={{
            left: `${((v - 1) / 124) * 100}%`,
            background: '#ffffff' 
          }}
        />
      ))}
    </div>

    {/* Invisible range input */}
    <input
      disabled={disabled}
      type="range" min={1} max={125} step={1}
      value={leverage}
      onChange={(e) => setLeverage(e.target.value)}
      className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
    />
  </div>

  {/* Tick labels */}
  <div className="flex justify-between text-[9px] text-white/25 px-1">
    {[1, 25, 50, 75, 100, 125].map(v => (
      <span key={v}>{v}x</span>
    ))}
  </div>
</div>
        </div>

        <div className="pt-2">
          <div className="space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10px] uppercase text-white/30 px-1">
                Take profit
              </div>
              <div className="flex items-center gap-2 p-2.5 px-3 rounded-lg bg-zinc-900 ">
                <input 
                  disabled={disabled}
                  type="number" 
                  value={tp} 
                  onChange={(e) => setTp(e.target.value)}
                  className="bg-transparent border-none outline-none text-white text-xs w-full p-0 focus:ring-0"
                />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[10px] uppercase text-white/30 px-1">
                Stop loss
              </div>
              <div className="flex items-center gap-2 p-2.5 px-3 rounded-lg bg-zinc-900">
                <input 
                  disabled={disabled}
                  type="number"   
                  value={sl} 
                  onChange={(e) => setSl(e.target.value)}
                  className="bg-transparent border-none outline-none text-white text-xs w-full p-0 focus:ring-0"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      {!disabled && (
  <div className="flex items-center gap-2">
    <button
      onClick={async () => {
  const res = await onAccept({ symbol, side, leverage, amount, tp, sl, entry });
  if (typeof res === "number") setCapturedEntry(res);   // real Binance fill price
}}
      className="flex-1 h-10 flex items-center justify-center px-4 rounded-xl
                 bg-white hover:bg-white/90 active:scale-[0.97]
                 text-neutral-900  font-semibold 
                 transition-all duration-150 cursor-pointer"
    >
      Trade
    </button>

    <button
      onClick={onReset}
      aria-label="Cancel"
      className="h-10 w-10 shrink-0 flex items-center justify-center rounded-full
                 bg-neutral-800 hover:bg-neutral-700 active:scale-90
                 text-white transition-all duration-150 cursor-pointer"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      >
        <path d="M2 2l10 10M12 2L2 12" />
      </svg>
    </button>
  </div>
)}
    </motion.div>
  );
});


function parseSignal(params: URLSearchParams) {
  const rawSymbol = params.get("symbol");
  const side = params.get("side")?.toUpperCase();
  const tp = parseFloat(params.get("tp") ?? "");
  const sl = parseFloat(params.get("sl") ?? "");
  const lev = parseInt(params.get("lev") ?? "10", 10);

  if (!rawSymbol || (side !== "BUY" && side !== "SELL")) return null;
  if (!isFinite(tp) || !isFinite(sl) || tp <= 0 || sl <= 0) return null;

  const clean = rawSymbol.toUpperCase().replace(/[-_/]/g, "");
  if (!clean.endsWith("USDT")) return null;

  return {
    symbol: `${clean.slice(0, -4)}/USDT`,
    side,
    take_profit: tp,
    stop_loss: sl,
    leverage: Math.min(125, Math.max(1, lev || 10)),
    confidence: params.get("confidence") ?? undefined,
  };
}

interface ModelItem {
  id: string;        // must match what your backend expects
  name: string;
  provider: string;
  tag?: string;
}

const MODELS: ModelItem[] = [
  { id: "auto", name: "Auto", provider: "Richacle", tag: "Suggested" },

  // Anthropic
  { id: "claude-fable-5.2", name: "Claude Fable 5.2", provider: "Anthropic" },
  { id: "claude-opus-5.5", name: "Claude Opus 5.5", provider: "Anthropic" },
  { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5", provider: "Anthropic" },
  { id: "claude-haiku-5.5", name: "Claude Haiku 5.5", provider: "Anthropic" },

  // OpenAI
  { id: "gpt-6.2-astra-pro", name: "GPT-6.2 Astra Pro", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-sol-pro", name: "GPT-6.2 Sol Pro", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "OpenAI", tag: "New" },

  // Google
  { id: "gemini-4-neon", name: "Gemini 4 Neon", provider: "Google", tag: "New" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", provider: "Google" },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", provider: "Google" },
  { id: "gemini-4-argon", name: "Gemini 4 Argon", provider: "Google" },

  // xAI
  { id: "grok-4.7", name: "Grok 4.7", provider: "xAI" },
  { id: "grok-4.6", name: "Grok 4.6", provider: "xAI" },

  // Open / other labs
  { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro", provider: "DeepSeek" },
  { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", provider: "DeepSeek" },
  { id: "qwen4-max", name: "Qwen4 Max", provider: "Alibaba", tag: "New" },
  { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", provider: "Moonshot" },
  { id: "glm-5.3", name: "GLM 5.3", provider: "Z.ai" },
  { id: "mistral-large-4-0", name: "Mistral Large 4", provider: "Mistral" },
];

const ModelPicker = memo(function ModelPicker({
  value,
  onSelect,
  isVerified,
  onLocked,
}: {
  value: string;
  onSelect: (id: string) => void;
  isVerified: boolean;
  onLocked: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const current = MODELS.find((m) => m.id === value) ?? MODELS[0];

  useEffect(() => {
  if (open && window.matchMedia("(min-width: 768px)").matches) {
    setTimeout(() => inputRef.current?.focus(), 50);
  }
}, [open]);

  // close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MODELS;
    return MODELS.filter(
      (m) => m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 p-2 text-[11px] font-semibold text-white/70 hover:text-white transition-colors cursor-pointer"
      >
        {current.name}
        <ChevronDown size={12} className={cn("transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-2 w-64 z-50 rounded-2xl bg-black backdrop-blur-xl shadow-2xl overflow-hidden">
  {/* Search */}
  <div className="flex items-center gap-2 px-3 py-2 m-1.5 rounded-xl bg-white/5">
    <Search size={13} className="text-white/40" />
    <input
      ref={inputRef}
      value={query}
      onChange={(e) => setQuery(e.target.value)}
      placeholder="Search models"
      className="flex-1 bg-transparent outline-none  text-white placeholder:text-white/30"
    />
    {query && (
      <X size={13} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
    )}
  </div>

  {/* List */}
  <div className="max-h-64 overflow-y-auto custom-scrollbar px-1.5 pb-1.5">
            {filtered.length === 0 && (
              <div className="p-4 text-center text-xs text-white/40">No model found</div>
            )}
            {filtered.map((m) => {
              const locked = m.id !== "auto" && !isVerified;
              const selected = m.id === value;
              return (
                <button
                  key={m.id}
                  onClick={() => {
                    if (locked) {
                      setOpen(false);
                      onLocked();
                      return;
                    }
                    onSelect(m.id);
                    setOpen(false);
                    setQuery("");
                  }}
                 className={cn(
  "w-full flex items-center justify-between px-3 py-2 rounded-xl text-left hover:bg-white/5 transition-colors cursor-pointer",
  selected && "bg-white/5"
)}
>
  <div className={cn("flex flex-col leading-snug", locked && "opacity-40")}>
    <span className="flex items-center gap-2 text-[13px] font-semibold text-white">
      {m.name}
      {m.tag && <span className="text-[10px] font-medium text-white/40">{m.tag}</span>}
    </span>
    <span className="text-[10px] text-white/30">{m.provider}</span>
  </div>
  {locked ? (
    <SolidLock size={13} className="text-white/50" />
  ) : selected ? (
    <Check size={14} className="text-white" />
  ) : null}
</button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});


const SolidLock = ({ size = 14, className = "text-white" }: { size?: number; className?: string }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    {/* shackle */}
    <path
      d="M7.9 10.5V8a4.1 4.1 0 0 1 8.2 0v2.5"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="butt"
    />
    {/* body */}
    <rect x="5.6" y="10" width="12.8" height="10.8" rx="2.4" fill="currentColor" />
  </svg>
);

function VibeTradingUIContent() {
  const scrollRef = useRef<HTMLDivElement>(null);
const stickToBottomRef = useRef(true);
const prevMsgCountRef = useRef(0);

  const searchParams = useSearchParams();

  const [prompt, setPrompt] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [showAgent, setShowAgent] = useState(false);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
    const [email, setEmail] = useState("");
    const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
    const [activeTimeframe, setActiveTimeframe] = useState("15m"); 
  const [isConfigLoaded, setIsConfigLoaded] = useState(false);
  // Add this near your other state declarations in VibeTradingUI
const [confirmedEntryPrice, setConfirmedEntryPrice] = useState<number | null>(null);
const [lastResearch, setLastResearch] = useState<any>(null);
const [activeTradeParams, setActiveTradeParams] = useState<any>(null);
const [selectedModel, setSelectedModel] = useState("auto");
const [loading, setLoading] = useState(false)
const [isWidgetActive, setIsWidgetActive] = useState(false);
const [isPositionClosed, setIsPositionClosed] = useState(false);
const [isRejected, setIsRejected] = useState(false);
const [showJournal, setShowJournal] = useState(false);
const [userProfile, setUserProfile] = useState({
  avatarUrl: "",
  username: "",
  name: "",
});
const [tradeStatusText, setTradeStatusText] = useState<string | null>(null);
const [showModeMenu, setShowModeMenu] = useState(false);
const [activeTradeWidgetIndex, setActiveTradeWidgetIndex] = useState<number | null>(null);
const [isVerified, setIsVerified] = useState(false);

const insertMode = (mode: string) => {
  setPrompt(mode + " ");
  setShowModeMenu(false);
  textareaRef.current?.focus();
};



const calcTerminalPnl = (priceOverride?: number) => {
  if (!activeLines) return { pnl: 0, roi: 0 };
  const { entry, side, amount = 0, leverage = 1 } = activeLines;
  const isBuy = side.toUpperCase() === "BUY";
  const price = priceOverride ?? parseFloat(currentPrice || "0");
  if (!price) return { pnl: 0, roi: 0 };
  const move = isBuy ? (price - entry) / entry : (entry - price) / entry;
  const roi = move * leverage;
  return { pnl: amount * roi, roi: roi * 100 };
};

  useEffect(() => {
    if (searchParams.get("agent") === "true") {
      setShowAgent(true);
    } else {
      setShowAgent(false);
    }
  }, [searchParams]);

  useEffect(() => {
  if (!isVerified && selectedModel !== "auto") {
    setSelectedModel("auto");
  }
}, [isVerified]);


const hasClosedRef = useRef(false);

useEffect(() => {
  if (isExecuted) hasClosedRef.current = false; // reset for new trade
}, [isExecuted]);

useEffect(() => {
  if (!isExecuted || !activeLines || !currentPrice) return;
  if (hasClosedRef.current) return; // already fired, stop here

  const price = parseFloat(currentPrice);
  const { tp, sl, side } = activeLines;
  const isBuy = side.toUpperCase() === "BUY";

  const tpHit = isBuy ? price >= tp : price <= tp;
  const slHit = isBuy ? price <= sl : price >= sl;

  if (tpHit || slHit) {
    hasClosedRef.current = true; 
    const exactExitPrice = tpHit ? tp : sl; 
    handleCloseOrder(activeSymbol, exactExitPrice);

    if (tpHit) {
      toast(`TAKE PROFIT HIT ${tp}`);
    } else {
      toast.error(`STOP LOSS HIT ${sl}`);
    }
  }
}, [currentPrice, isExecuted, activeLines, activeSymbol]);

      useEffect(() => {
    const getUser = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setEmail(session?.user?.email || "");
    };
    getUser();
  }, []);

  
 useEffect(() => {
  if (!email) return;

  const fetchBinance = async () => {
    try {
      // 1. Fetch User Data (Binance Keys)
      const userRes = await fetch(`https://api.richacle.com/user/${email}`);
      const userData = await userRes.json();

      setUserProfile({
      avatarUrl: userData?.avatar || "",
      username: userData?.username || "",
      name: userData?.name || "",
    });
      
       setIsVerified(!!userData?.active); 
      setIsConfigLoaded(true);

    } catch (error) {
      console.error("Poll error:", error);
      setIsConfigLoaded(true);
    }
  };

  fetchBinance(); 
}, [email]);

const redirectToUpgrade = () => {
  window.location.href = `https://mellvitta.vercel.app/pricing?email=${encodeURIComponent(email)}`;
};

  // Inside VibeTradingUI component
const handleAccept = async (tradeParams: TradeParams) => {
   if (!isVerified) {
    toast("Upgrade your plan to trade on binance.");
    redirectToUpgrade();
    return false;
  }
  setActiveTradeParams(tradeParams);
  setIsTrading(true);

  

  try {
    const formData = new FormData();
    formData.append("email", email);
    formData.append("symbol", tradeParams.symbol);
    formData.append("side", tradeParams.side);
    formData.append("leverage", tradeParams.leverage);
    formData.append("amount", tradeParams.amount);
    formData.append("tp", tradeParams.tp);
    formData.append("sl", tradeParams.sl);

    const response = await fetch("https://api.richacle.com/api/execute-trade", {
      method: "POST",
      body: formData,
    });

    const result = await response.json();

    // after: const result = await response.json(); and the !response.ok check
const realEntry = Number(result.entryPrice);

setConfirmedEntryPrice(realEntry);
setIsExecuted(true);
setIsPositionClosed(false);

// update chart lines with the real entry
setActiveLines(prev => (prev ? { ...prev, entry: realEntry } : prev));

setMessages(prev => [ ...prev, { /* your "Order placed" message, unchanged */ } ]);

return realEntry;   // <-- send it back to the widget

    if (!response.ok) {
      throw new Error(result.detail || "Trade execution failed");
    }

    // Success state
    setConfirmedEntryPrice(result.entryPrice);
    setIsExecuted(true);
    setIsPositionClosed(false)
    setMessages(prev => [
  ...prev,
  {
    role: "ai",
    content: (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-2 flex flex-col gap-2">
        <div className="flex items-center">Order placed {tradeParams.symbol}</div>
      </motion.div>
    )
  }
]);
  } catch (error) {
    console.error("Trade Error:", error);
    if (error instanceof Error) {
    toast.error(error.message);
  } else {
    toast.error("An unexpected error occurred");
  }
    setIsExecuted(false);
     return false;     
  } finally {
    setIsTrading(false);
  }
};


const handleReject = () => {
  setIsWidgetActive(false);
  setActiveLines(null);
  setIsRejected(true);
};

// Called on full reset (trade closed, new session)
const handleReset = () => {
  setMessages([]);
  setIsSearching(false);
  setPrompt("");
  setIsExecuted(false);
  setActiveLines(null);
  setIsWidgetActive(false);
  setIsRejected(false);
};

const showTradeWidget = (data: any) => {
  setLastResearch(data);
  setIsRejected(false);
  setIsWidgetActive(true);

  if (data.symbol) {
    setActiveSymbol(data.symbol);
    setActiveLines({
      entry: parseFloat(data.entry_price || currentPrice || "0"),
      tp: parseFloat(data.take_profit),
      sl: parseFloat(data.stop_loss),
      side: data.side,
      startTime: Math.floor(Date.now() / 1000),
    });
  }

  setMessages(prev => {
    const next: Message[] = [
      ...prev,
      ...(data.confidence
        ? [{
            role: "ai" as const,
            content: (
              <div className="p-3.5 text-xl text-zinc-200 flex justify-between items-center w-full">
                <h1 className="">Confidence {data.confidence}%</h1>
                <h1 className="font-bold text-2xl theseason">RICHACLE</h1>
              </div>
            ),
          }]
        : []),
      {
        role: "ai",
        content: (
          <TradeWidget
            initialData={data}
            onPriceChange={setActiveLines}
            onReset={handleReject}
            onAccept={handleAccept}
            disabled={false}
            price={currentPrice}
          />
        ),
      },
    ];
    setActiveTradeWidgetIndex(next.length - 1);
    return next;
  });
};

const signalHandledRef = useRef(false);

useEffect(() => {
  if (signalHandledRef.current) return;
  const signal = parseSignal(searchParams);
  if (!signal) return;
  signalHandledRef.current = true;
  showTradeWidget(signal);
}, [searchParams]);

  // Inside VibeTradingUI component
const handleCloseOrder = async (symbol: string , exitPriceOverride?: number) => {
  if(isPositionClosed || isClosing){
    setMessages(prev => [
      ...prev,
      {
        role: "ai",
        content: (
          <div className="text-left p-4">
            Position for {symbol} has already closed.
          </div>
        )
      }
    ]);
    return;
  }

  setIsClosing(true); // Re-use the trading loading state

  try {
    const formData = new FormData();
    formData.append("email", email);
    formData.append("symbol", symbol);

    const response = await fetch("https://api.richacle.com/api/close-position", {
      method: "POST",
      body: formData,
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.detail || "Failed to close position");
    }
    
    // Add a "Closed" message to the chat
    setIsPositionClosed(true)
    setMessages(prev => [
      ...prev,
      {
        role: "ai",
        content: (
          <div className="text-left p-4">
            Position for {symbol} has been closed.
          </div>
        )
      }
    ]);

    setIsWidgetActive(false);
    setActiveLines(null);
    setIsExecuted(false);
    setConfirmedEntryPrice(null);
    hasClosedRef.current = false;
    setIsPositionClosed(false);
    setIsRejected(false);

  } catch (error) {
    console.error("Close Error:", error);
    toast.error(error instanceof Error ? error.message : "Failed to close position");
  } finally {
    setIsClosing(false);
  }
};

 // Around line 542
useEffect(() => {
  if (textareaRef.current) {
    const el = textareaRef.current as HTMLTextAreaElement; // Add this type cast
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }
}, [prompt]);

 // Track whether the user is near the bottom
const handleScroll = () => {
  const el = scrollRef.current;
  if (!el) return;
  stickToBottomRef.current =
    el.scrollHeight - el.scrollTop - el.clientHeight < 120;
};

useEffect(() => {
  const el = scrollRef.current;
  if (!el) return;

  const isNewMessage = messages.length !== prevMsgCountRef.current;
  prevMsgCountRef.current = messages.length;

  const last = messages[messages.length - 1];
  const isStreaming = !!last?.stream?.streaming;

  // A message you just sent should always scroll down
  if (isNewMessage && last?.role === "user") stickToBottomRef.current = true;
  if (!stickToBottomRef.current) return;

  if (isStreaming && !isNewMessage) {
    // streaming tokens: instant, no animation to restart
    el.scrollTop = el.scrollHeight;
  } else {
    // new message / widget: one smooth scroll
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }
}, [messages, isSearching]);

const handleSend = async () => {
  if (!prompt.trim() || !email) return;
  setLoading(true);

  const currentPrompt = prompt;
  const msgId = `ai-${Date.now()}`;

  setMessages(prev => [
    ...prev,
    { role: "user", content: currentPrompt },
    {
      id: msgId,
      role: "ai",
      content: "",
      stream: { text: "", steps: [], searches: [], sources: [], streaming: true },
    },
  ]);
  setPrompt("");

  const patch = (fn: (s: StreamState) => StreamState) =>
    setMessages(prev =>
      prev.map(m => (m.id === msgId && m.stream ? { ...m, stream: fn(m.stream) } : m))
    );

  // batch tokens: one render per animation frame (real tokens, no fake typing)
  let pending = "";
  let raf = 0;
  const flushTokens = () => {
    raf = 0;
    if (!pending) return;
    const chunk = pending;
    pending = "";
    patch(s => ({ ...s, text: s.text + chunk }));
  };

  let tradeData: any = null;

  const onEvent = (ev: ChatEvent) => {
    switch (ev.type) {
      case "token":
        pending += ev.text;
        if (!raf) raf = requestAnimationFrame(flushTokens);
        break;
      case "status":
        patch(s => {
          const last = s.steps[s.steps.length - 1];
          if (last && last.stage === ev.stage) return s;
          const done = s.steps.map(x => ({ ...x, done: true }));
          return { ...s, steps: [...done, { stage: ev.stage, label: ev.label, done: false }] };
        });
        break;
      case "search":
        patch(s => (s.searches.includes(ev.query) ? s : { ...s, searches: [...s.searches, ev.query] }));
        break;
      case "source":
        patch(s =>
          s.sources.some(x => x.url === ev.url)
            ? s
            : { ...s, sources: [...s.sources, { url: ev.url, title: ev.title, domain: ev.domain }] }
        );
        break;
      case "trade":
        tradeData = ev.trade_data;
        break;
      case "error":
        toast.error(ev.message);
        break;
    }
  };

  try {
    const formData = new FormData();
    formData.append("email", email);
    formData.append("prompt", currentPrompt);
    formData.append("price", currentPrice || "");
    formData.append("timeframe", activeTimeframe);
    formData.append("model", selectedModel);
    formData.append("symbol", activeSymbol);

    await streamChat("https://api.richacle.com/api/chat", formData, onEvent);

    if (raf) cancelAnimationFrame(raf);
    flushTokens();
    patch(s => ({
      ...s,
      streaming: false,
      steps: s.steps.map(x => ({ ...x, done: true })),
    }));

    if (tradeData) showTradeWidget(tradeData);
  } catch (error) {
    if (raf) cancelAnimationFrame(raf);
    setMessages(prev => prev.filter(m => m.id !== msgId));

    if (error instanceof ChatHttpError && error.status === 403) {
      setMessages(prev => [
        ...prev,
        {
          role: "ai",
          content: (
            <div>
              You run out of credits. Please{" "}
              <span onClick={redirectToUpgrade} className="underline cursor-pointer text-zinc-100">
                upgrade your plan
              </span>{" "}
              to continue trading.
            </div>
          ),
        },
      ]);
      toast("You've run out of credits. Please upgrade your plan to continue trading.");
      redirectToUpgrade();
    } else {
      console.error("Error:", error);
      toast.error("Could not connect to the research server.");
    }
  } finally {
    setLoading(false);
  }
};

const handleClearMemory = async () => {
  if (!email) return;
  try {
    const formData = new FormData();
    formData.append("email", email);
    await fetch("https://api.richacle.com/api/clear-memory", { method: "POST", body: formData });
    setMessages([])
  } catch {
    toast.error("Failed to New Chat.");
  }
};



  return (
    <>
       <Navbar   isVerified={isVerified}/>
    <div className="flex h-[94vh] bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans">

      {/* LEFT SIDE: 70% */}
<div className="flex-[7] flex flex-col min-w-0 relative">
  <AdvancedChart
  symbol={activeSymbol}
  tradeLines={activeLines}
  onPriceUpdate={setCurrentPrice}
  onIntervalChange={setActiveTimeframe}
  onClose={() => handleCloseOrder(activeSymbol)}
  canClose={isExecuted && !isClosing}
  onSymbolChange={(s) => {
    setCurrentPrice(null);   // avoid showing the old coin's price
    setActiveSymbol(s);
  }}
  symbolLocked={isExecuted}  // can't switch coin while a trade is open
/>

</div>



      

      {/* RIGHT SIDE: 30% (Exactly as you wanted it) */}
  <div className={cn(
  "flex-[2] flex flex-col bg-black min-w-[320px] max-w-[400px] transition-all md:relative isolate",
  !showAgent ? "hidden md:flex" : "fixed inset-0 z-40 md:relative md:inset-auto"
)}>
<div className="bg-black flex justify-end items-center p-2 px-4 gap-2">

<h1 onClick={handleClearMemory} className="cursor-pointer p-2 text-right"><Plus size={20}/></h1>
<Link className="md:hidden flex" href="/dashboard">Close</Link>


</div>



{messages.length === 0 && (
  <div className="w-full justify-center items-center flex h-full">
 
    <h1 
      className="text-4xl  font-bold pulse"
    >
      RICHACLE
    </h1>
  </div>
)}
       <div
  ref={scrollRef}
  onScroll={handleScroll}
  className="flex-1 overflow-y-auto p-4 space-y-6 custom-scrollbar"
>
          <AnimatePresence>
            {messages.map((msg, i) => (
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                key={i} 
                className={cn("flex flex-col gap-2", msg.role === "user" ? "items-end" : "items-start")}
              >
               {msg.stream ? (
  <div className="w-full">
    <AssistantMessage
      text={msg.stream.text}
      steps={msg.stream.steps}
      searches={msg.stream.searches}
      sources={msg.stream.sources}
      streaming={msg.stream.streaming}
    />
  </div>
) : typeof msg.content === 'string' ? (
                  <div className={cn(
                    "max-w-[90%] p-3 text-[16px] leading-7 rounded-lg",
                    msg.role === "user" ? "bg-zinc-950 text-white" : "bg-transparent text-[#d1d1d1] pl-4"
                  )}>
{msg.content.split(/(\Start Trade Setup)/gi).map((part, i) =>
  /^\Start Trade Setup$/i.test(part) ? (
    <span key={i} className="font-bold pulse">{part}</span>
  ) : (
    <span key={i}>{part}</span>
  )
)}
                  </div>
                ) : (
                  <div className="w-full">
                  
{React.isValidElement(msg.content) && msg.content.type === TradeWidget 
  ? React.cloneElement(msg.content as React.ReactElement<TradeWidgetProps>, { 
      disabled: i === activeTradeWidgetIndex 
        ? (isTrading || isExecuted || isRejected || !isWidgetActive) 
        : true,   
      onAccept: handleAccept, 
      price: isExecuted && confirmedEntryPrice 
             ? confirmedEntryPrice.toString() 
             : (currentPrice || "0.00") 
    }) 
  : msg.content}
                  </div>
                  
                )}
              </motion.div>
            ))}
            
            {isSearching && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
                
                
 {tradeStatusText && (
      <span className="text-white/40 pulse">{tradeStatusText}</span>
    )}
              </motion.div>
            )}

            {isTrading && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
              
                <span className=" text-white/40 pulse">Trading</span>
              </motion.div>
            )}
            {isClosing && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
              
                <span className=" text-white/40 pulse">Closing</span>
              </motion.div>
            )}
          </AnimatePresence>
          <div ref={chatEndRef} />
        </div>

        <AnimatePresence>
          { (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              className="p-4"
            >
           <div className="relative bg-zinc-950  backdrop-blur-xl rounded-2xl p-3 flex flex-col transition-all">
              
                <div className="relative w-full">
  {/* Highlighted text layer — purely visual, sits behind the textarea */}
  <div
    aria-hidden="true"
    className="absolute inset-0 w-full text-[16px] px-0 py-0 whitespace-pre-wrap break-words pointer-events-none"
    style={{ fontFamily: "inherit", lineHeight: "inherit" }}
  >
{prompt.split(/(\Start Trade Setup)/gi).map((part, i) =>
  /^\Start Trade Setup$/i.test(part) ? (
    <span key={i} className="font-bold pulse">{part}</span>
  ) : (
    <span key={i} className="text-white">{part}</span>
  )
)}
    {/* trailing space so caret has room to sit after last char */}
    {prompt.length === 0 && <span className="text-white/50">Ask Richacle</span>}
  </div>
<textarea
  ref={textareaRef}
  rows={1}
  maxLength={500}
  value={prompt}
  onChange={(e) => setPrompt(e.target.value)}
  onKeyDown={(e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }}
  placeholder=""
  className="select-text relative block w-full bg-transparent border-none outline-none focus:ring-0 text-[16px] leading-6 min-h-[24px] px-0 py-0 resize-none text-transparent caret-white max-h-32 overflow-y-auto"
/>
</div>
                <div className="flex justify-between items-center mt-auto">
                <div className="flex items-center gap-2">
                <div className="relative">
  <Plus
    size={40}
    onClick={() => setShowModeMenu(v => !v)}
    className="hover:bg-zinc-950 p-2 rounded-full cursor-pointer"
  />
  {showModeMenu && (
    <div className="absolute bottom-12 left-0 bg-[#141414] rounded-lg p-1 overflow-hidden z-50 min-w-[150px] shadow-xl">
      {["Start Trade Setup"].map((mode) => (
  <button
    key={mode}
    onClick={() => insertMode(mode)}
    className="block w-full text-left px-3 rounded-lg py-2 text-xs hover:bg-zinc-800 transition-colors cursor-pointer"
  >
    {mode}
  </button>
))}
    </div>
  )}
</div>

              <ModelPicker
  value={selectedModel}
  onSelect={setSelectedModel}
  isVerified={isVerified}
  onLocked={() => {
    toast("Upgrade your plan to unlock Top models.");
    redirectToUpgrade();
  }}
/>
                 
</div>
                  <button 
                    onClick={handleSend}
                    disabled={!prompt.trim() || loading || isWidgetActive || isTrading || isClosing}
                    className={`p-1.5 bg-white cursor-pointer text-black rounded-full  transition-all active:scale-90 shadow-xl ${!prompt.trim() || loading|| isWidgetActive || isTrading || isClosing ? "opacity-50 hover:opacity-50" : "hover:opacity-80"}`}
                  >
                    {loading || isWidgetActive || isTrading || isClosing ? <LoaderCircle className="animate-spin" size={16} strokeWidth={2.5} /> :  <ArrowUp size={16} strokeWidth={2.5} />}
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.05); border-radius: 10px; }
        input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
      `}} />
    </div>
    </>
  );
}

export default function VibeTradingUI() {
  return (
    <Suspense fallback={null}>
      <VibeTradingUIContent />
        
    </Suspense>
  );
}