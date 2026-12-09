"use client";

import React, { useState, useEffect, useRef, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Menu from "@/components/Menu";
import {
  ArrowUp,
  Info,
  Plus,
  LoaderCircle,
  X,
  ChevronDown,
  Search,
  Check,
  Copy,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import Pricing from "@/components/Pricing";
import * as LightweightCharts from "lightweight-charts";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSearchParams } from "next/navigation";
import AssistantMessage from "@/components/AssistantMessage";
import type { AgentStep, ChatSource } from "@/lib/chatStream";

/* ───────────────────────── HELPERS ───────────────────────── */

const cn = (...classes: (string | boolean | undefined | null)[]) =>
  classes.filter(Boolean).join(" ");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// fake placeholder credentials for the demo popup (nothing is sent anywhere)
const randomKey = (n = 64) => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
};

const SERVER_IP = "15.252.188.100";
const BINANCE_REF_LINK = "https://www.binance.com/register?ref=YCOBTLY6";

const bnField =
  "w-full rounded-lg bg-white/5 px-3 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/25 focus:bg-white/10";
const bnLabel = "px-1 text-[11px] uppercase tracking-wider text-white/40";

const BinanceIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z" />
  </svg>
);

const INTERVAL_SECS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

// GAME MODE tuning
const SIM_TICK_MS = 700; // how often the simulated price updates
const SIM_TICKS_PER_CANDLE = 20; // ticks per candle (one candle ~ 14 seconds)
const SIM_MAX_CANDLES = 6;
const SIM_NOISE = 0.12; // bigger = bigger candles and wicks
const SIM_WAVE = 0.12; // bigger = bigger pullbacks // the whole move uses only this many candles

const MODE_NAME = "Start Trading";
const MODE_SPLIT = /(Start Trading)/gi;
const MODE_TEST = /^Start Trading$/i;
const AGENT_RE = /Start Trading/i;

/* ───────────────────────── TYPES ───────────────────────── */

interface TradeLines {
  entry: number;
  tp: number;
  sl: number;
  side: string;
  amount?: number;
  leverage?: number;
  startTime?: number;
}

interface AdvancedChartProps {
  tradeLines: TradeLines | null;
  onPriceUpdate: (price: string) => void;
  symbol?: string;
  onSymbolChange?: (s: string) => void;
  symbolLocked?: boolean;
  onIntervalChange?: (interval: string) => void;
  onClose?: () => void;
  canClose?: boolean;
  simPrice?: number | null; // GAME MODE: simulated price (null = use the real feed)
}

interface TradeWidgetProps {
  onReset: () => void;
  onAccept: (params: any) => Promise<boolean | void> | boolean | void;
  disabled: boolean;
  onPriceChange: (lines: TradeLines) => void;
  price: string | null;
  initialData: {
    side?: string;
    symbol?: string;
    leverage?: number | string;
    amount?: number | string;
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
  symbol: string;
  base: string;
  price: number;
  change: number;
  volume: number;
}

/* ───────────────────────── COIN LOGO ───────────────────────── */

const CoinLogo = memo(function CoinLogo({ base, size = 28 }: { base: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const name = base.replace(/^(1000000|1000|1M)/, "").toLowerCase();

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
      style={{ width: size, height: size }}
    />
  );
});

/* ───────────────────────── SYMBOL PICKER ───────────────────────── */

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

    setTimeout(() => inputRef.current?.focus(), 50);
    return () => {
      alive = false;
    };
  }, [open]);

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
        <div className="absolute top-full left-0 mt-3 w-80 bg-[#0d0d0d] rounded-2xl shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-3">
            <Search size={14} className="text-white/40" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search coin (BTC, ETH, SOL…)"
              className="select-text flex-1 bg-transparent outline-none text-sm text-white placeholder:text-white/30"
            />
            {query && (
              <X size={14} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
            )}
          </div>

          <div className="max-h-80 overflow-y-auto custom-scrollbar p-1">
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
                  <span
                    className={cn(
                      "text-[11px] font-medium",
                      c.change >= 0 ? "text-[#00E676]" : "text-[#FF1744]"
                    )}
                  >
                    {c.change >= 0 ? "+" : ""}
                    {c.change.toFixed(2)}%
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

/* ───────────────────────── CHART ───────────────────────── */

const AdvancedChart = memo(function AdvancedChart({
  tradeLines,
  onPriceUpdate,
  symbol = "BTC/USDT",
  onSymbolChange,
  symbolLocked,
  onIntervalChange,
  onClose,
  canClose,
  simPrice,
}: AdvancedChartProps) {
  const chartInstance = useRef<LightweightCharts.IChartApi | null>(null);
  const seriesRef = useRef<LightweightCharts.ISeriesApi<"Candlestick"> | null>(null);
  const tpFillRef = useRef<LightweightCharts.ISeriesApi<"Baseline"> | null>(null);
  const slFillRef = useRef<LightweightCharts.ISeriesApi<"Baseline"> | null>(null);
  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);
  const lastCandleRef = useRef<{ time: number; open: number; high: number; low: number; close: number } | null>(null);
  const simPriceRef = useRef<number | null>(null);
  const simRef = useRef<{
    baseTime: number;
    ticks: number;
    candles: { time: number; open: number; high: number; low: number; close: number }[];
  } | null>(null);

  const container = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeLinesRef = useRef<LightweightCharts.IPriceLine[]>([]);
  const [badgeY, setBadgeY] = useState<{ entry: number | null; tp: number | null; sl: number | null }>({
    entry: null,
    tp: null,
    sl: null,
  });
  const [interval, setInterval] = useState("15m");
  const [isChartReady, setIsChartReady] = useState(false);
  const [futureCandlesBox] = useState(44);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const timeframes = ["1m", "5m", "15m", "1h", "4h", "1d"];

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]);

  const updateVisuals = (lines: TradeLines | null) => {
    if (!seriesRef.current || !chartInstance.current) return;

    // clear previous lines and fills
    activeLinesRef.current.forEach((line) => seriesRef.current?.removePriceLine(line));
    activeLinesRef.current = [];
    if (tpFillRef.current) {
      chartInstance.current.removeSeries(tpFillRef.current);
      tpFillRef.current = null;
    }
    if (slFillRef.current) {
      chartInstance.current.removeSeries(slFillRef.current);
      slFillRef.current = null;
    }

    if (!lines) return;

    const { entry, tp, sl, side } = lines;
    const isBuy = side.toUpperCase() === "BUY";

    tpFillRef.current = chartInstance.current.addBaselineSeries({
      baseValue: { type: "price", price: entry },
      topFillColor1: isBuy ? "rgba(0, 230, 118, 0.30)" : "rgba(0,0,0,0)",
      topFillColor2: isBuy ? "rgba(0, 230, 118, 0.20)" : "rgba(0,0,0,0)",
      bottomFillColor1: !isBuy ? "rgba(0, 230, 118, 0.25)" : "rgba(0,0,0,0)",
      bottomFillColor2: !isBuy ? "rgba(0, 230, 118, 0.05)" : "rgba(0,0,0,0)",
      lineVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    slFillRef.current = chartInstance.current.addBaselineSeries({
      baseValue: { type: "price", price: entry },
      topFillColor1: !isBuy ? "rgba(255, 23, 68, 0.30)" : "rgba(0,0,0,0)",
      topFillColor2: !isBuy ? "rgba(255, 23, 68, 0.20)" : "rgba(0,0,0,0)",
      bottomFillColor1: isBuy ? "rgba(255, 23, 68, 0.25)" : "rgba(0,0,0,0)",
      bottomFillColor2: isBuy ? "rgba(255, 23, 68, 0.05)" : "rgba(0,0,0,0)",
      lineVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const intervalSecs = INTERVAL_SECS[interval] || 900;
    const startTime = (tradeOpenTimeRef.current ?? currentChartTimeRef.current) as LightweightCharts.UTCTimestamp;
    const endTime = (startTime + intervalSecs * futureCandlesBox) as LightweightCharts.UTCTimestamp;

    tpFillRef.current.setData([
      { time: startTime, value: tp },
      { time: endTime, value: tp },
    ]);
    slFillRef.current.setData([
      { time: startTime, value: sl },
      { time: endTime, value: sl },
    ]);

    const eLine = seriesRef.current.createPriceLine({
      price: entry,
      color: isBuy ? "#1e3a8a" : "#FF1744",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Solid,
    });
    const tLine = seriesRef.current.createPriceLine({
      price: tp,
      color: "#00E676",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Solid,
    });
    const sLine = seriesRef.current.createPriceLine({
      price: sl,
      color: "#FF1744",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Solid,
    });

    activeLinesRef.current = [eLine, tLine, sLine];
  };

  // Effect 1: create the chart once on mount
  useEffect(() => {
    if (!container.current) return;

    const chart = LightweightCharts.createChart(container.current, {
      layout: { background: { color: "#000" }, textColor: "#DDD" },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.05)" },
        horzLines: { color: "rgba(255,255,255,0.05)" },
      },
      width: container.current.clientWidth,
      height: container.current.clientHeight,
      timeScale: { timeVisible: true, borderVisible: false },
      rightPriceScale: { borderVisible: false },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: "#00E676",
      downColor: "#FF1744",
      borderVisible: false,
      wickUpColor: "#00E676",
      wickDownColor: "#FF1744",
      priceLineColor: "#FFFFFF",
    });

    chartInstance.current = chart;
    seriesRef.current = candleSeries;
    setIsChartReady(true);

    const ro = new ResizeObserver(() => {
      if (container.current && chartInstance.current) {
        chartInstance.current.applyOptions({
          width: container.current.clientWidth,
          height: container.current.clientHeight,
        });
      }
    });
    ro.observe(container.current);

    return () => {
      ro.disconnect();
      if (chartInstance.current) chartInstance.current.remove();
    };
  }, []);

  // Effect 2: track badge Y-positions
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

  // Effect 3: load history and follow the real Binance live feed
  useEffect(() => {
    if (!isChartReady || !seriesRef.current) return;

    let isCurrent = true;
    const intervalSecs = INTERVAL_SECS[interval] || 900;
    const binanceSymbol = symbol.replace("/", "").toUpperCase();

    if (wsRef.current) {
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    const restBase = "https://fapi.binance.com/fapi/v1";
    const wsBase = "fstream.binance.com/market";

    type BinanceKline = [number, string, string, string, string, string, number, string, number, string, string, string];

    // clear old candles while loading
    seriesRef.current.setData([]);

    fetch(`${restBase}/klines?symbol=${binanceSymbol}&interval=${interval}&limit=300`)
      .then((res) => res.json())
      .then((raw: BinanceKline[]) => {
        // symbol or interval changed while fetching
        if (!isCurrent) return;

        const data = raw.map((c: BinanceKline) => ({
          time: (c[0] / 1000) as LightweightCharts.UTCTimestamp,
          open: parseFloat(c[1]),
          high: parseFloat(c[2]),
          low: parseFloat(c[3]),
          close: parseFloat(c[4]),
        }));

        if (seriesRef.current) {
          const lastCandle = data[data.length - 1];
          const futureCandles = Array.from({ length: futureCandlesBox }, (_, i) => ({
            time: (lastCandle.time + intervalSecs * (i + 1)) as LightweightCharts.UTCTimestamp,
            open: lastCandle.close,
            high: lastCandle.close,
            low: lastCandle.close,
            close: lastCandle.close,
          }));
          seriesRef.current.setData([...data, ...futureCandles]);
          chartInstance.current?.timeScale().fitContent();
        }

        if (tradeLines) updateVisuals(tradeLines);

        const socket = new WebSocket(`wss://${wsBase}/ws/${binanceSymbol.toLowerCase()}@kline_${interval}`);
        wsRef.current = socket;

        socket.onmessage = (event) => {
          if (!isCurrent) return;

          const k = JSON.parse(event.data).k;
          const close = parseFloat(k.c);
          lastCandleRef.current = {
            time: k.t / 1000,
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close,
          };
          if (simPriceRef.current != null) return; // game mode: ignore real ticks
          currentChartTimeRef.current = k.t / 1000;
          onPriceUpdate(close.toFixed(2));
          setLivePrice(close);

          if (seriesRef.current) {
            try {
              const candleTime = (k.t / 1000) as LightweightCharts.UTCTimestamp;
              const currentData = seriesRef.current.data() as any[];
              const realData = currentData.filter((c: any) => c.time < candleTime);

              const liveCandle = {
                time: candleTime,
                open: parseFloat(k.o),
                high: parseFloat(k.h),
                low: parseFloat(k.l),
                close,
              };
              const futureCandles2 = Array.from({ length: futureCandlesBox }, (_, i) => ({
                time: (candleTime + intervalSecs * (i + 1)) as LightweightCharts.UTCTimestamp,
                open: close,
                high: close,
                low: close,
                close,
              }));
              seriesRef.current.setData([...realData, liveCandle, ...futureCandles2]);
            } catch (e) {
              console.warn("Socket update skipped: chart re-loading");
            }
          }
        };
      })
      .catch((e) => console.error("Chart load error:", e));

    return () => {
      isCurrent = false;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isChartReady, symbol, interval, reloadKey]);

  // GAME MODE: draw the simulated price as realistic candles
  useEffect(() => {
    simPriceRef.current = simPrice ?? null;

    if (simPrice == null) {
      if (simRef.current) {
        simRef.current = null;
        setReloadKey((k) => k + 1); // reload the real candles
      }
      return;
    }
    if (!seriesRef.current || !lastCandleRef.current) return;

    const secs = INTERVAL_SECS[interval] || 900;
    const TICKS_PER_CANDLE = SIM_TICKS_PER_CANDLE;

    if (!simRef.current) {
      simRef.current = { baseTime: lastCandleRef.current.time, ticks: 0, candles: [] };
    }
    const sim = simRef.current;

    // after the last allowed candle, keep updating it instead of adding more
    const idx = Math.min(SIM_MAX_CANDLES - 1, Math.floor(sim.ticks / TICKS_PER_CANDLE));
    sim.ticks++;

    let candle = sim.candles[idx];
    if (!candle) {
      if (idx === 0) {
        candle = { ...lastCandleRef.current };
      } else {
        const open = sim.candles[idx - 1].close;
        candle = { time: sim.baseTime + secs * idx, open, high: open, low: open, close: open };
      }
      sim.candles[idx] = candle;
    }
    candle.high = Math.max(candle.high, simPrice);
    candle.low = Math.min(candle.low, simPrice);
    candle.close = simPrice;

    const all = seriesRef.current.data() as any[];
    const real = all.filter((x: any) => x.time < sim.baseTime);
    const lastTime = sim.baseTime + secs * idx;
    const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
      time: (lastTime + secs * (i + 1)) as LightweightCharts.UTCTimestamp,
      open: simPrice,
      high: simPrice,
      low: simPrice,
      close: simPrice,
    }));

    setLivePrice(simPrice);
    try {
      seriesRef.current.setData([
        ...real,
        ...sim.candles.map((c) => ({ ...c, time: c.time as LightweightCharts.UTCTimestamp })),
        ...future,
      ]);
    } catch {}
  }, [simPrice]);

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
        <SymbolPicker symbol={symbol} onSelect={(s) => onSymbolChange?.(s)} disabled={symbolLocked} />

        <div className="pointer-events-auto">
          <Select value={interval} onValueChange={setInterval}>
            <SelectTrigger className="border-none bg-transparent p-2 focus:ring-0 focus:ring-offset-0 gap-1 text-[11px] font-semibold text-white/70 hover:text-white transition-colors cursor-pointer outline-none">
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
            <div
              className="absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#00E676] text-[#00E676] text-xs font-semibold px-3 py-1 rounded-lg"
              style={{ top: badgeY.tp }}
            >
              <span>{calcQty()}</span>
              |
              <span>
                {calcPnl(tradeLines.tp) >= 0 ? "+" : ""}
                {calcPnl(tradeLines.tp).toFixed(2)} USD
              </span>
            </div>
          )}
          {badgeY.entry !== null && (
            <div
              className={cn(
                "absolute right-28 -translate-y-1/2 flex items-center gap-2 text-xs font-semibold rounded-lg pr-2 border bg-black",
                tradeLines.side.toUpperCase() === "BUY"
                  ? " border-blue-500 text-blue-400"
                  : " border-[#FF1744] text-[#FF1744]"
              )}
              style={{ top: badgeY.entry }}
            >
              <span
                className={`${
                  tradeLines.side.toUpperCase() === "BUY" ? "bg-blue-500" : " bg-[#FF1744]"
                } p-1 px-2 rounded-l-lg text-white`}
              >
                {calcQty()}
              </span>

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
            <div
              className="absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#FF1744] text-[#FF1744] text-xs font-semibold px-3 py-1 rounded-lg"
              style={{ top: badgeY.sl }}
            >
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

/* ───────────────────────── TRADE WIDGET ───────────────────────── */

const TradeWidget = memo(function TradeWidget({
  onReset,
  onAccept,
  disabled,
  onPriceChange,
  price,
  initialData,
}: TradeWidgetProps) {
  const [side, setSide] = useState(initialData?.side || "buy");
  const [amount, setAmount] = useState(initialData?.amount?.toString() || "10000");
  const [symbol] = useState(initialData?.symbol || "BTC/USDT");
  const [leverage, setLeverage] = useState(initialData?.leverage?.toString() || "10");
  const [tp, setTp] = useState(initialData?.take_profit?.toString() || "");
  const [sl, setSl] = useState(initialData?.stop_loss?.toString() || "");
  const [showMobileTip, setShowMobileTip] = useState(false);

  // null = not captured yet, so we track the live price. Once set, it stays frozen.
  const [capturedEntry, setCapturedEntry] = useState<number | null>(null);

  const livePrice = price || "0.00";
  const displayPrice = capturedEntry !== null ? capturedEntry.toString() : livePrice;
  const entry = capturedEntry !== null ? capturedEntry : parseFloat(livePrice);

  const toggleMobileTip = () => {
    if (window.innerWidth < 768) setShowMobileTip(!showMobileTip);
  };

  const formatUSD = (value: string | number) => {
    if (!value) return "";
    return Number(value).toLocaleString("en-US");
  };

  const { toWin, roiPercentage } = React.useMemo(() => {
    const amt = parseFloat(amount) || 0;
    const lev = parseFloat(leverage) || 1;
    const targetPrice = parseFloat(tp) || 0;

    if (entry > 0 && targetPrice > 0 && amt > 0) {
      const isBuy = side.toUpperCase() === "BUY";
      const priceMove = isBuy ? (targetPrice - entry) / entry : (entry - targetPrice) / entry;
      const roi = priceMove * lev;
      const profit = amt * roi;
      const totalWin = amt + profit;

      return {
        toWin: totalWin.toFixed(2),
        roiPercentage: (roi * 100).toFixed(2),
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
        leverage: parseFloat(leverage),
      });
    }
  }, [entry, tp, sl, side, amount, leverage, onPriceChange]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        "bg-[#191b1b]/40 rounded-2xl p-4 space-y-4 transition-opacity",
        disabled && "opacity-10 pointer-events-none"
      )}
    >
      <div className="grid grid-cols-2 rounded-xl overflow-hidden font-bold">
        <button
          onClick={() => !disabled && setSide("SELL")}
          className={cn(
            "p-3 transition-all text-left cursor-pointer",
            side === "SELL"
              ? "bg-[#FF1744]/20 text-[#FF1744]"
              : "bg-[#2a2b2b] text-[#d1d1d1] opacity-50 hover:opacity-100"
          )}
        >
          <span className="text-[10px] uppercase opacity-70 block mb-1">SELL</span>
          <div className="text-xl tracking-tighter">{displayPrice}</div>
        </button>
        <button
          onClick={() => !disabled && setSide("BUY")}
          className={cn(
            "p-3 transition-all text-right cursor-pointer",
            side === "BUY"
              ? "bg-blue-500/20 text-blue-500"
              : "bg-[#2a2b2b] text-[#d1d1d1] opacity-50 hover:opacity-100"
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
              value={amount ? `$${formatUSD(amount)}` : ""}
              onChange={(e) => {
                const rawValue = e.target.value.replace(/[^0-9.]/g, "");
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
              <span>To Win</span>
              <span className="text-zinc-500">
                +{roiPercentage}%
                <span className="text-zinc-500 px-2">
                  <Tooltip open={showMobileTip || undefined}>
                    <TooltipTrigger asChild>
                      <button type="button" className="outline-none">
                        <Info
                          onClick={toggleMobileTip}
                          size={13}
                          className="text-zinc-600 hover:text-zinc-300 transition-colors"
                        />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>
                      <p>ROI (Return on Investment)</p>
                    </TooltipContent>
                  </Tooltip>
                </span>
              </span>
            </div>
            <span
              className={cn(
                "text-2xl",
                Number(toWin) < (parseFloat(amount) || 0) ? "text-red-500" : "text-green-500"
              )}
            >
              {toWin ? `$${Number(toWin).toLocaleString("en-US")}` : "$0"}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">Symbol</label>
            <div className="flex items-center gap-2 p-2.5 px-3 rounded-lg bg-[#0d0d0d]">
              <input
                disabled={true}
                type="text"
                value={symbol}
                readOnly
                className="bg-transparent border-none outline-none font-medium text-white text-[13px] w-full p-0 focus:ring-0"
              />
            </div>
          </div>
          <div className="space-y-3">
            <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">Leverage</label>

            <div className="flex items-center gap-2">
              <button
                disabled={disabled}
                onClick={() => setLeverage((v) => String(Math.max(1, parseInt(v) - 1)))}
                className="w-8 h-8 rounded bg-white/10 text-white text-lg flex items-center justify-center hover:bg-white/20 disabled:opacity-30 cursor-pointer"
              >
                −
              </button>

              <div className="flex-1 text-center text-white font-bold text-xl tracking-tight">
                {leverage}
                <span className="text-white text-base font-normal">x</span>
              </div>

              <button
                disabled={disabled}
                onClick={() => setLeverage((v) => String(Math.min(125, parseInt(v) + 1)))}
                className="w-8 h-8 rounded bg-white/10 text-white text-lg flex items-center justify-center hover:bg-white/20 disabled:opacity-30 cursor-pointer"
              >
                +
              </button>
            </div>

            <div className="relative px-1 py-2">
              <div className="relative h-[3px] rounded-full bg-white/15 mx-1">
                <div
                  className="absolute left-0 top-0 h-full rounded-full bg-white transition-all"
                  style={{ width: `${((parseInt(leverage) - 1) / 124) * 100}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-white border-2 border-black shadow transition-all"
                  style={{ left: `${((parseInt(leverage) - 1) / 124) * 100}%` }}
                />
                {[1, 25, 50, 75, 100, 125].map((v) => (
                  <div
                    key={v}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full border border-white/30"
                    style={{
                      left: `${((v - 1) / 124) * 100}%`,
                      background: "#ffffff",
                    }}
                  />
                ))}
              </div>

              <input
                disabled={disabled}
                type="range"
                min={1}
                max={125}
                step={1}
                value={leverage}
                onChange={(e) => setLeverage(e.target.value)}
                className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
              />
            </div>

            <div className="flex justify-between text-[9px] text-white/25 px-1">
              {[1, 25, 50, 75, 100, 125].map((v) => (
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
              <div className="flex items-center gap-2 p-2.5 px-3 rounded-lg bg-zinc-900">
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
              setCapturedEntry(entry); // freeze the price at click time
              const ok = await onAccept({ symbol, side, leverage, amount, tp, sl, entry });
              if (ok === false) setCapturedEntry(null); // trade rejected, track live price again
            }}
            className="flex-1 h-10 flex items-center justify-center gap-1.5 px-4 rounded-xl
                       bg-white hover:bg-white/90 active:scale-[0.97]
                       text-neutral-900 font-semibold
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
            <X size={16} strokeWidth={2.5} />
          </button>
        </div>
      )}
    </motion.div>
  );
});

/* ───────────────────────── MODEL PICKER ───────────────────────── */

interface ModelItem {
  id: string;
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

  // Other labs
  { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro", provider: "DeepSeek" },
  { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", provider: "DeepSeek" },
  { id: "qwen4-max", name: "Qwen4 Max", provider: "Alibaba", tag: "New" },
  { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", provider: "Moonshot" },
  { id: "glm-5.3", name: "GLM 5.3", provider: "Z.ai" },
  { id: "mistral-large-4-0", name: "Mistral Large 4", provider: "Mistral" },
];

const SolidLock = ({ size = 14, className = "text-white" }: { size?: number; className?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path d="M7.9 10.5V8a4.1 4.1 0 0 1 8.2 0v2.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="butt" />
    <rect x="5.6" y="10" width="12.8" height="10.8" rx="2.4" fill="currentColor" />
  </svg>
);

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
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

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
    return MODELS.filter((m) => m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q));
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
          <div className="flex items-center gap-2 px-3 py-2.5 m-2 rounded-xl bg-white/5">
            <Search size={13} className="text-white/40" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models"
              className="select-text flex-1 bg-transparent outline-none text-[13px] text-white placeholder:text-white/30"
            />
            {query && (
              <X size={13} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
            )}
          </div>

          <div className="max-h-72 overflow-y-auto custom-scrollbar px-1.5 pb-1.5">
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
                    "w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left hover:bg-white/5 transition-colors cursor-pointer",
                    selected && "bg-white/5"
                  )}
                >
                  <div className={cn("flex flex-col", locked && "opacity-40")}>
                    <span className="flex items-center gap-2 text-[13px] font-semibold text-white">
                      {m.name}
                      {m.tag && <span className="text-[10px] font-medium text-white/40">{m.tag}</span>}
                    </span>
                    <span className="text-[10px] text-white/30">{m.provider}</span>
                  </div>
                  {locked ? (
                    <SolidLock size={13} className="text-white/50" />
                  ) : selected ? (
                    <Check size={15} className="text-white" />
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

/* ───────────────────────── DEMO CONFIG (setup + fake research only) ───────────────────────── */

const DEMO_PROMPT = MODE_NAME;

const DEMO_SEARCHES = [
  "BTC/USDT news today",
  "Bitcoin funding rate and open interest",
  "BTC sentiment on X and Reddit",
];

const DEMO_SOURCES: ChatSource[] = [
  { url: "https://www.coindesk.com", title: "CoinDesk: Bitcoin news", domain: "coindesk.com" },
  { url: "https://www.tradingview.com/symbols/BTCUSDT/", title: "BTCUSDT chart and ideas", domain: "tradingview.com" },
  { url: "https://www.reddit.com/r/Bitcoin/", title: "r/Bitcoin community", domain: "reddit.com" },
  { url: "https://www.binance.com/en/futures/BTCUSDT", title: "BTCUSDT perpetual contract", domain: "binance.com" },
  { url: "https://x.com/search?q=%24BTC", title: "$BTC posts on X", domain: "x.com" },
];

const DEFAULT_CONFIG = {
  side: "BUY",
  research:
    "Bitcoin is holding above its 15m EMA-50 with rising buy volume and a bullish RSI divergence. Funding is neutral and order-book depth shows strong bids just below price. Short-term momentum favors a quick push higher, so I'm setting up a scalp long with a tight stop under the latest swing low.",
  tpPct: "0.6",
  slPct: "0.3",
  Confidence: "78",
  amount: "10000",
  leverage: "10",
};
type DemoConfig = typeof DEFAULT_CONFIG;

// builds the markdown report from the Edit-settings values
const buildDemoReport = (
  cfg: DemoConfig,
  t: { symbol: string; side: string; leverage: number; entry_price: number; take_profit: number; stop_loss: number }
) => {
  const thesis = cfg.research.match(/^.*?[.!?](\s|$)/)?.[0].trim() ?? cfg.research;
  const rr = (Number(cfg.tpPct) / Number(cfg.slPct)).toFixed(1);
  const n = (v: number) => v.toLocaleString("en-US");
  return [
    `## Setup: ${t.symbol} — ${t.side}`,
    `> ${thesis}`,
    "",
    "### Research",
    cfg.research,
    "",
    "### Risk management",
    `- **Entry:** market, around ${n(t.entry_price)}`,
    `- **Take profit:** ${n(t.take_profit)} (+${cfg.tpPct}%)`,
    `- **Stop loss:** ${n(t.stop_loss)} (−${cfg.slPct}%)`,
    `- **Leverage:** ${t.leverage}x`,
    "",
    `### Why ${t.side}`,
    `Momentum favors a ${t.side === "BUY" ? "long" : "short"}, and the tight stop keeps risk small against a 1:${rr} reward.`,
  ].join("\n");
};

const validateConfig = (c: DemoConfig) => {
  const errors: Partial<Record<keyof DemoConfig, string>> = {};
  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

  if (!c.research.trim()) errors.research = "Message can't be empty";
  if (!(num(c.tpPct) > 0)) errors.tpPct = "Must be greater than 0";
  if (!(num(c.slPct) > 0)) errors.slPct = "Must be greater than 0";
  const confidence = num(c.Confidence);
  if (!(confidence >= 0 && confidence <= 100)) errors.Confidence = "0 – 100";
  if (!(num(c.amount) > 0)) errors.amount = "Must be greater than 0";
  const lev = num(c.leverage);
  if (!(Number.isInteger(lev) && lev >= 1 && lev <= 125)) errors.leverage = "Whole number 1 – 125";

  return errors;
};

/* ───────────────────────── MAIN PAGE ───────────────────────── */

function VibeTradingUIContent() {
  const searchParams = useSearchParams();

  // Binance connect popup (demo only)
  const [showBinance, setShowBinance] = useState(false);
  const [bnKey, setBnKey] = useState("");
  const [bnSecret, setBnSecret] = useState("");
  const [bnLoading, setBnLoading] = useState(false);
  const [showBnTip, setShowBnTip] = useState(false);

  // pre-fill random placeholder keys (client only, avoids hydration mismatch)
  useEffect(() => {
    setBnKey(randomKey(64));
    setBnSecret(randomKey(64));
  }, []);

  // paper balance shown in the nav bar (editable)
  const [balanceInput, setBalanceInput] = useState("2571.38");

  const [prompt, setPrompt] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [showAgent, setShowAgent] = useState(false);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
  const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
  const [, setActiveTimeframe] = useState("15m");
  const [showPricing, setShowPricing] = useState(false);
  const [confirmedEntryPrice, setConfirmedEntryPrice] = useState<number | null>(null);
  const [, setLastResearch] = useState<any>(null);
  const [, setActiveTradeParams] = useState<any>(null);
  const [selectedModel, setSelectedModel] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [isWidgetActive, setIsWidgetActive] = useState(false);
  const [, setIsPositionClosed] = useState(false);
  const [isRejected, setIsRejected] = useState(false);
  const [tradeStatusText] = useState<string | null>(null);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [activeTradeWidgetIndex, setActiveTradeWidgetIndex] = useState<number | null>(null);
  const [isPhone, setIsPhone] = useState(false);

  // GAME MODE (remove this block, the effect below, the nav toggle and the badge to delete it)
  const [gameMode, setGameMode] = useState(true);
  const [simPrice, setSimPrice] = useState<number | null>(null);
  const linesRef = useRef<TradeLines | null>(null);

  // Edit-settings panel (only changes the setup that the "research" produces)
  const [config, setConfig] = useState<DemoConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<DemoConfig>(DEFAULT_CONFIG);
  const [showEdit, setShowEdit] = useState(false);
  const configRef = useRef(config);
  const cancelRef = useRef(false);
  configRef.current = config;

  const draftErrors = validateConfig(draft);
  const canSave = Object.keys(draftErrors).length === 0;
  const editLocked = loading || isSearching || isTrading || isClosing || isWidgetActive || isExecuted;

  const openEdit = () => {
    if (editLocked) return;
    setDraft(config);
    setShowEdit(true);
  };
  const handleSaveEdit = () => {
    if (!canSave) return;
    setConfig(draft);
    setShowEdit(false);
    toast("Settings saved");
  };

  const [stage, setStage] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Phone: force a 1280px-wide layout and keep a 16:9 stage that fits in both orientations
  useEffect(() => {
    const phone = Math.min(window.screen.width, window.screen.height) < 768;
    setIsPhone(phone);
    if (!phone) return;

    document.documentElement.style.overflow = "hidden";
    document.body.style.background = "#000";
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";

    const setViewport = () => {
      let meta = document.querySelector('meta[name="viewport"]');
      if (!meta) {
        meta = document.createElement("meta");
        meta.setAttribute("name", "viewport");
        document.head.appendChild(meta);
      }
      meta.setAttribute("content", "width=1280, user-scalable=no");
    };

    const fit = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const w = Math.min(vw, (vh * 16) / 9);
      setStage({ w: Math.floor(w), h: Math.floor((w * 9) / 16) });
    };

    const onChange = () => {
      setViewport();
      fit();
      // browsers report the new size late after rotation, so re-fit
      setTimeout(fit, 150);
      setTimeout(fit, 500);
    };

    setViewport();
    fit();
    window.addEventListener("resize", onChange);
    window.addEventListener("orientationchange", onChange);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("orientationchange", onChange);
    };
  }, []);

  // paper mode: no real user, always unlocked
  const isVerified = true;

  // refs so delayed steps always read the latest values
  const currentPriceRef = useRef<string | null>(null);
  currentPriceRef.current = currentPrice;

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
    setShowAgent(searchParams.get("agent") === "true");
  }, [searchParams]);

  // typewriter effect that types the starter prompt automatically
  useEffect(() => {
    let i = 0;
    let timer: ReturnType<typeof setInterval>;
    const start = setTimeout(() => {
      timer = setInterval(() => {
        i++;
        setPrompt(DEMO_PROMPT.slice(0, i));
        if (i >= DEMO_PROMPT.length) clearInterval(timer);
      }, 90);
    }, 1200);
    return () => {
      clearTimeout(start);
      clearInterval(timer);
    };
  }, []);

  /* ── REAL TP / SL AUTO CLOSE (uses the live Binance price) ── */
  const hasClosedRef = useRef(false);
  useEffect(() => {
    if (isExecuted) hasClosedRef.current = false;
  }, [isExecuted]);

  useEffect(() => {
    if (!isExecuted || !activeLines || !currentPrice) return;
    if (hasClosedRef.current) return;

    const price = parseFloat(currentPrice);
    const { tp, sl, side } = activeLines;
    const isBuy = side.toUpperCase() === "BUY";
    const tpHit = isBuy ? price >= tp : price <= tp;
    const slHit = isBuy ? price <= sl : price >= sl;

    if (tpHit || slHit) {
      hasClosedRef.current = true;
      handleCloseOrder(activeSymbol, tpHit ? tp : sl);
      if (tpHit) toast(`TAKE PROFIT HIT ${tp}`);
      else toast.error(`STOP LOSS HIT ${sl}`);
    }
  }, [currentPrice, isExecuted, activeLines, activeSymbol]);

  linesRef.current = activeLines;

  /* ── GAME MODE: simulated price that drifts toward TP but never touches it ── */
  useEffect(() => {
    if (!gameMode || !isExecuted || !linesRef.current) {
      setSimPrice(null);
      return;
    }
    const { entry, tp, sl } = linesRef.current;
    const target = 0.5 + Math.random() * 0.3; // ends 50%-80% of the way to TP
    const adverse = entry + (sl - entry) * 0.5; // never goes past half way to SL
    const favorable = entry + (tp - entry) * 0.88; // never touches TP
    const lo = Math.min(adverse, favorable);
    const hi = Math.max(adverse, favorable);
    const decimals = entry >= 100 ? 2 : entry >= 1 ? 4 : 6;

    const settleAt = SIM_TICKS_PER_CANDLE * SIM_MAX_CANDLES; // move is done after this
    let t = 0;
    let walk = 0;
    const id = setInterval(() => {
      t++;
      // the wobble fades out once the move is done so no extra range builds up
      const calm = t > settleAt ? 0.2 : 1;
      walk = walk * 0.92 + (Math.random() - 0.5) * SIM_NOISE * calm;
      const base = target * (1 - Math.exp(-t / 35));
      const wave = Math.sin(t / 14) * SIM_WAVE * Math.min(1, t / 30) * calm;
      const prog = base + wave + walk;
      const p = Math.min(hi, Math.max(lo, entry + (tp - entry) * prog));
      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);

    return () => {
      clearInterval(id);
      setSimPrice(null);
    };
  }, [gameMode, isExecuted]);

  /* ── PAPER TRADE: OPEN ── */
  const handleAccept = async (tradeParams: TradeParams) => {
    const amt = parseFloat(tradeParams.amount) || 0;
    const lev = parseFloat(tradeParams.leverage) || 1;
    const tpNum = parseFloat(tradeParams.tp);
    const slNum = parseFloat(tradeParams.sl);
    const entry = tradeParams.entry;
    const balance = parseFloat(balanceInput) || 0;
    const isBuy = tradeParams.side.toUpperCase() === "BUY";

    if (!entry || entry <= 0) {
      toast.error("Waiting for the live price");
      return false;
    }
    if (amt <= 0) {
      toast.error("Enter an amount");
      return false;
    }
    if (amt > balance) {
      toast.error("Not enough balance");
      return false;
    }
    if (!isFinite(tpNum) || !isFinite(slNum) || tpNum <= 0 || slNum <= 0) {
      toast.error("Set a take profit and a stop loss");
      return false;
    }
    if (isBuy && !(slNum < entry && entry < tpNum)) {
      toast.error("For BUY: stop loss < price < take profit");
      return false;
    }
    if (!isBuy && !(tpNum < entry && entry < slNum)) {
      toast.error("For SELL: take profit < price < stop loss");
      return false;
    }

    setActiveTradeParams(tradeParams);
    setIsTrading(true);
    await sleep(1000); // small "placing order" delay

    // lock the trade values at the moment the user clicked Trade
    setActiveLines({
      entry,
      tp: tpNum,
      sl: slNum,
      side: tradeParams.side,
      amount: amt,
      leverage: lev,
    });
    setConfirmedEntryPrice(entry);
    setIsExecuted(true);
    setIsPositionClosed(false);
    setMessages((prev) => [
      ...prev,
      {
        role: "ai",
        content: (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="p-2 flex flex-col gap-2">
            <div className="flex items-center">Order placed {tradeParams.symbol}</div>
          </motion.div>
        ),
      },
    ]);
    setIsTrading(false);
    return true;
  };

  const handleReject = () => {
    setIsWidgetActive(false);
    setActiveLines(null);
    setIsRejected(true);
  };

  const handleReset = () => {
    setMessages([]);
    setIsSearching(false);
    setPrompt("");
    setIsExecuted(false);
    setActiveLines(null);
    setIsWidgetActive(false);
    setIsRejected(false);
    setConfirmedEntryPrice(null);
  };

  /* ── PAPER TRADE: CLOSE (TP / SL hit, or manual ✕) ── */
  const handleCloseOrder = async (symbol: string, exitPriceOverride?: number) => {
    if (isClosing) return;
    setIsClosing(true);
    await sleep(800);

    const exitPrice = exitPriceOverride ?? parseFloat(currentPrice || "0");
    const { pnl } = calcTerminalPnl(exitPrice);

    // add the result to the balance shown in the nav bar
    setBalanceInput((prev) => Math.max(0, (parseFloat(prev) || 0) + pnl).toFixed(2));

    setMessages((prev) => [
      ...prev,
      {
        role: "ai",
        content: (
          <div className="text-left p-4">
            Position for {symbol} closed. PnL: {pnl >= 0 ? "+" : ""}
            {pnl.toFixed(2)} USD
          </div>
        ),
      },
    ]);

    setIsWidgetActive(false);
    setActiveLines(null);
    setIsExecuted(false);
    setConfirmedEntryPrice(null);
    hasClosedRef.current = false;
    setIsPositionClosed(false);
    setIsRejected(false);
    setIsClosing(false);
  };

  useEffect(() => {
    if (textareaRef.current) {
      const el = textareaRef.current;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [prompt]);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
  }, [messages, isSearching, isTrading, isClosing]);

  /* ── FAKE RESEARCH FLOW (builds the trade setup, no real AI or API) ── */
  const handleSend = async () => {
    const currentPrompt = (override ?? prompt).trim();
  if (!currentPrompt || !email) return;
  setLoading(true);

  const msgId = `ai-${Date.now()}`;
    const isAgent = AGENT_RE.test(currentPrompt);
    

    setLoading(true);
    setMessages((prev) => [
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
      setMessages((prev) => prev.map((m) => (m.id === msgId && m.stream ? { ...m, stream: fn(m.stream) } : m)));
    const addStep = (stg: string, label: string) =>
      patch((s) => ({
        ...s,
        steps: [...s.steps.map((x) => ({ ...x, done: true })), { stage: stg, label, done: false }],
      }));
    // sleep that aborts when the user starts a new chat
    const wait = async (ms: number) => {
      await sleep(ms);
      if (cancelRef.current) throw new Error("cancelled");
    };

    const cfg = configRef.current;
    const price = parseFloat(currentPriceRef.current || "") || 67000;
    const isBuy = cfg.side === "BUY";
    const tpPct = Number(cfg.tpPct) / 100;
    const slPct = Number(cfg.slPct) / 100;

    const tradeData = {
      symbol: activeSymbol,
      side: cfg.side,
      leverage: Number(cfg.leverage),
      amount: Number(cfg.amount),
      entry_price: price,
      take_profit: +(price * (isBuy ? 1 + tpPct : 1 - tpPct)).toFixed(2),
      stop_loss: +(price * (isBuy ? 1 - slPct : 1 + slPct)).toFixed(2),
      confidence: Number(cfg.Confidence),
    };
    const report = buildDemoReport(cfg, tradeData);

    try {
      if (isAgent) {
        addStep("scanning", "Scanning the market");
        await wait(1800);
      }

      addStep("searching", "Researching");
      for (const q of DEMO_SEARCHES) {
        await wait(700);
        patch((s) => ({ ...s, searches: [...s.searches, q] }));
      }
      for (const src of DEMO_SOURCES) {
        await wait(450);
        patch((s) => ({ ...s, sources: [...s.sources, src] }));
      }
      await wait(600);

      addStep("analysing", "Analysing");
      const tokens = report.split(/(\s+)/);
      for (let i = 0; i < tokens.length; i += 4) {
        await wait(40);
        const chunk = tokens.slice(i, i + 4).join("");
        patch((s) => ({ ...s, text: s.text + chunk }));
      }

      addStep("risk", "Building trade setup");
      await wait(1200);
      patch((s) => ({ ...s, streaming: false, steps: s.steps.map((x) => ({ ...x, done: true })) }));
      await wait(500);

      setLastResearch(tradeData);
      setIsRejected(false);
      setIsWidgetActive(true);
      setActiveSymbol(tradeData.symbol);
      setActiveLines({
        entry: tradeData.entry_price,
        tp: tradeData.take_profit,
        sl: tradeData.stop_loss,
        side: tradeData.side,
        amount: tradeData.amount,
        leverage: tradeData.leverage,
        startTime: Math.floor(Date.now() / 1000),
      });

      setMessages((prev) => {
        const next: Message[] = [
          ...prev,
          {
            role: "ai",
            content: (
              <div className="p-3.5 text-xl text-zinc-200 flex justify-between items-center w-full">
                <h1>Confidence {tradeData.confidence}%</h1>
                <h1 className="theseason">RICHACLE</h1>
              </div>
            ),
          },
          {
            role: "ai",
            content: (
              <TradeWidget
                initialData={tradeData}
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
    } catch (e) {
      if (!(e instanceof Error && e.message === "cancelled")) console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const handleClearMemory = () => {
    cancelRef.current = true;
    handleReset();
  };

  const splitMode = (text: string, baseClass: string) =>
    text.split(MODE_SPLIT).map((part, i) =>
      MODE_TEST.test(part) ? (
        <span key={i} className="font-bold pulse">
          {part}
        </span>
      ) : (
        <span key={i} className={baseClass}>
          {part}
        </span>
      )
    );

  return (
    <div className={isPhone ? "fixed inset-0 bg-black flex items-center justify-center overflow-hidden" : ""}>
      <div
        className="flex flex-col overflow-hidden"
        style={
          isPhone
            ? stage.w
              ? { width: stage.w, height: stage.h }
              : { width: "100vw", height: "56.25vw" }
            : { height: "100vh" }
        }
      >
        <nav className="h-14 shrink-0 bg-black flex items-center justify-between px-4 md:px-6 border-b border-white/5 relative z-50">
          <h1
            onClick={openEdit}
            className="md:text-3xl text-2xl text-white font-semibold theseason cursor-pointer flex items-center"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
             <img className="md:h-10 h-8" src="/logo.png" alt="logo"/>
          </h1>

          <div className="flex items-center gap-3">
            <div className="flex items-center text-sm font-semibold text-white tabular-nums">
              <span>$</span>
              <input
                type="text"
                value={balanceInput}
                onChange={(e) => setBalanceInput(e.target.value.replace(/[^0-9.]/g, ""))}
                onBlur={() => {
                  const n = parseFloat(balanceInput);
                  setBalanceInput(isNaN(n) ? "0.00" : n.toFixed(2));
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                style={{ width: `${Math.max(balanceInput.length, 4) + 1}ch` }}
                className="bg-transparent border-none outline-none focus:ring-0 p-0 text-white"
              />
            </div>

           

            <div className="relative">
              <button
                onClick={() => setShowBinance((v) => !v)}
                className="flex items-center justify-center h-9 px-4 rounded-full transition-colors cursor-pointer text-sm font-semibold text-white"
              >
                <p className="md:flex hidden">Binance</p>
                <p className="flex md:hidden">
                  <BinanceIcon className="h-5 w-5 text-white" />
                </p>
              </button>

              <AnimatePresence>
                {showBinance && (
                  <>
                    {/* invisible layer: click outside to close */}
                    <div className="fixed inset-0 z-40" onClick={() => setShowBinance(false)} />

                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.15 }}
                      className="absolute right-0 top-full z-50 mt-2 w-[calc(100vw-1.5rem)] max-w-[320px] space-y-3.5 rounded-2xl bg-[#0d0d0d] p-4 text-white shadow-2xl select-text"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <BinanceIcon className="h-4 w-4 text-white" />
                          <h2 className="text-sm font-semibold">Connect Binance Futures</h2>
                        </div>
                        <button
                          onClick={() => setShowBinance(false)}
                          aria-label="Close"
                          className="cursor-pointer text-white/40 transition-colors hover:text-white"
                        >
                          <X size={16} />
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        <label className={bnLabel}>API key</label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={bnKey}
                          onChange={(e) => setBnKey(e.target.value)}
                          placeholder="Paste your API key"
                          className={bnField}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className={bnLabel}>Secret key</label>
                        <input
                          type="password"
                          autoComplete="off"
                          value={bnSecret}
                          onChange={(e) => setBnSecret(e.target.value)}
                          placeholder="Paste your API secret"
                          className={bnField}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className={cn(bnLabel, "flex items-center gap-1.5")}>
                          Whitelist this IP
                          <Tooltip open={showBnTip || undefined}>
                            <TooltipTrigger asChild>
                              <button type="button" className="outline-none">
                                <Info
                                  onClick={() => window.innerWidth < 768 && setShowBnTip((v) => !v)}
                                  size={12}
                                  className="text-white/30 transition-colors hover:text-white/70"
                                />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent>
                              <p>Copy this IP to Binance&apos;s IP restriction setting.</p>
                            </TooltipContent>
                          </Tooltip>
                        </label>

                        <div
                          onClick={() => {
                            navigator.clipboard.writeText(SERVER_IP);
                            toast("IP copied");
                          }}
                          className="flex cursor-pointer items-center justify-between rounded-lg bg-white/5 px-3 py-2.5 text-sm transition-colors hover:bg-white/10"
                        >
                          <span className="text-white/90">{SERVER_IP}</span>
                          <Copy size={14} className="text-white/40" />
                        </div>
                      </div>

                      <button
                        disabled={bnLoading || !bnKey.trim() || !bnSecret.trim()}
                        onClick={async () => {
                          setBnLoading(true);
                          await sleep(900); // demo only: no request is made
                          toast("Binance Connected");
                          setShowBinance(false);
                          setBnLoading(false);
                        }}
                        className="flex w-full cursor-pointer items-center justify-center rounded-lg bg-white py-2.5 text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {bnLoading ? <Loader2 size={16} className="animate-spin" /> : "Connect"}
                      </button>

                      <p className="border-t border-white/5 pt-3 text-center text-xs text-white/40">
                        No Binance account?{" "}
                        <a
                          href={BINANCE_REF_LINK}
                          target="_blank"
                          rel="noopener noreferrer sponsored"
                          className="text-white underline decoration-white/30 underline-offset-2 hover:decoration-white"
                        >
                          Create one free
                        </a>
                      </p>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>
          </div>
        </nav>

        <div className="flex flex-1 min-h-0 bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans select-none">
          {showPricing && (
            <div className="fixed inset-0 w-full h-full z-[9999] bg-black/90 backdrop-blur-md overflow-y-auto">
              <button
                onClick={() => setShowPricing(false)}
                className="fixed top-5 right-10 z-[10000] text-white cursor-pointer"
              >
                ✕
              </button>
              <Pricing />
            </div>
          )}

          {showEdit && (
            <div
              className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 select-text"
              onClick={() => setShowEdit(false)}
            >
              <div
                className="w-full max-w-md bg-[#0d0d0d] rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-white font-semibold">Edit trade settings</h2>
                  <button onClick={() => setShowEdit(false)} className="text-white/40 hover:text-white cursor-pointer">
                    <X size={18} />
                  </button>
                </div>

                {/* Side */}
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">Direction</label>
                  <div className="grid grid-cols-2 rounded-xl overflow-hidden font-bold text-sm">
                    <button
                      onClick={() => setDraft({ ...draft, side: "SELL" })}
                      className={cn(
                        "p-3 transition-all cursor-pointer",
                        draft.side === "SELL"
                          ? "bg-[#FF1744]/20 text-[#FF1744]"
                          : "bg-[#2a2b2b] text-[#d1d1d1] opacity-50 hover:opacity-100"
                      )}
                    >
                      SELL
                    </button>
                    <button
                      onClick={() => setDraft({ ...draft, side: "BUY" })}
                      className={cn(
                        "p-3 transition-all cursor-pointer",
                        draft.side === "BUY"
                          ? "bg-blue-500/20 text-blue-500"
                          : "bg-[#2a2b2b] text-[#d1d1d1] opacity-50 hover:opacity-100"
                      )}
                    >
                      BUY
                    </button>
                  </div>
                </div>

                {/* Research message */}
                <div className="space-y-1.5">
                  <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">Research message</label>
                  <textarea
                    rows={5}
                    value={draft.research}
                    onChange={(e) => setDraft({ ...draft, research: e.target.value })}
                    className="w-full bg-[#191b1b] rounded-lg p-2.5 text-xs text-white outline-none resize-none"
                  />
                  {draftErrors.research && <p className="text-[10px] text-red-500 px-1">{draftErrors.research}</p>}
                </div>

                {/* Numeric fields */}
                <div className="grid grid-cols-2 gap-3">
                  {(
                    [
                      ["Confidence", "Confidence (%)"],
                      ["leverage", "Leverage (x)"],
                      ["amount", "Amount ($)"],
                      ["tpPct", "Take profit (% from entry)"],
                      ["slPct", "Stop loss (% from entry)"],
                    ] as [keyof DemoConfig, string][]
                  ).map(([key, label]) => (
                    <div key={key} className="space-y-1.5">
                      <label className="text-[10px] uppercase tracking-wider text-white/30 px-1">{label}</label>
                      <input
                        type="number"
                        value={draft[key]}
                        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                        className={cn(
                          "w-full bg-[#191b1b] rounded-lg p-2.5 text-xs text-white outline-none",
                          draftErrors[key] ? "border-red-500/60" : "border-white/10"
                        )}
                      />
                      {draftErrors[key] && <p className="text-[10px] text-red-500 px-1">{draftErrors[key]}</p>}
                    </div>
                  ))}
                </div>

                {/* Actions */}
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => setDraft(DEFAULT_CONFIG)}
                    className="px-3 py-2 text-xs rounded-lg text-white/50 hover:text-white cursor-pointer"
                  >
                    Reset defaults
                  </button>
                  <div className="flex-1" />
                  <button
                    onClick={() => setShowEdit(false)}
                    className="px-4 py-2 text-xs rounded-lg bg-white/5 text-white/70 hover:bg-white/10 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveEdit}
                    disabled={!canSave}
                    className="px-4 py-2 text-xs rounded-lg bg-green-700/30 text-green-200 hover:bg-green-700/40 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* LEFT SIDE: chart */}
          <div className="flex-[7] flex flex-col min-w-0 relative">
            {simPrice !== null && (
              <div className="absolute top-5 right-24 z-30 text-[10px] font-semibold text-white/50 pointer-events-none">
                SIMULATED
              </div>
            )}
            <AdvancedChart
              symbol={activeSymbol}
              tradeLines={activeLines}
              onPriceUpdate={setCurrentPrice}
              simPrice={simPrice}
              onIntervalChange={setActiveTimeframe}
              onClose={() => handleCloseOrder(activeSymbol)}
              canClose={isExecuted && !isClosing}
              onSymbolChange={(s) => {
                setCurrentPrice(null);
                setActiveSymbol(s);
              }}
              symbolLocked={isExecuted || isWidgetActive}
            />
          </div>

          {/* RIGHT SIDE: chat */}
          <div
            className={cn(
              "flex-[2] flex flex-col bg-black min-w-[320px] max-w-[400px] transition-all md:relative isolate",
              !showAgent ? "hidden md:flex" : "fixed inset-0 z-40 md:relative md:inset-auto"
            )}
          >
            <div className="bg-black flex justify-end items-center p-2 px-4 gap-2">
              <h1 onClick={handleClearMemory} className="cursor-pointer p-2 text-right">
                <Plus size={20} />
              </h1>
            </div>

            <div ref={chatScrollRef} className="relative flex-1 min-h-0 overflow-y-auto p-4 space-y-6 custom-scrollbar">
              {messages.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <img className=" h-10" src="/logo.png" alt="logo"/>
                </div>
              )}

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
                    ) : typeof msg.content === "string" ? (
                      <div
                        className={cn(
                          "max-w-[90%] p-3 text-[13px] leading-relaxed rounded-lg",
                          msg.role === "user" ? "bg-zinc-900 text-white" : "bg-transparent text-[#d1d1d1] pl-4"
                        )}
                      >
                        {splitMode(msg.content, "")}
                      </div>
                    ) : (
                      <div className="w-full">
                        {React.isValidElement(msg.content) && msg.content.type === TradeWidget
                          ? React.cloneElement(msg.content as React.ReactElement<TradeWidgetProps>, {
                              disabled:
                                i === activeTradeWidgetIndex
                                  ? isTrading || isExecuted || isRejected || !isWidgetActive
                                  : true,
                              onAccept: handleAccept,
                              price:
                                isExecuted && confirmedEntryPrice
                                  ? confirmedEntryPrice.toString()
                                  : currentPrice || "0.00",
                            })
                          : msg.content}
                      </div>
                    )}
                  </motion.div>
                ))}

                {isSearching && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
                    <span className="relative flex size-3">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75"></span>
                      <span className="relative inline-flex size-3 rounded-full bg-white"></span>
                    </span>
                    {tradeStatusText && <span className="text-white/40 pulse">{tradeStatusText}</span>}
                  </motion.div>
                )}

                {isTrading && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
                    <span className="relative flex size-3">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75"></span>
                      <span className="relative inline-flex size-3 rounded-full bg-white"></span>
                    </span>
                    <span className="text-white/40 pulse">Trading</span>
                  </motion.div>
                )}
                {isClosing && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
                    <span className="relative flex size-3">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75"></span>
                      <span className="relative inline-flex size-3 rounded-full bg-white"></span>
                    </span>
                    <span className="text-white/40 pulse">Closing</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AnimatePresence>
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="p-4"
              >
                 {!loading && (
     <button
  onClick={() => handleSend("Start Trading")}
  disabled={loading || isWidgetActive || isTrading || isClosing }
  className="mb-3 w-full h-10 flex items-center justify-start gap-2 rounded-xl
             text-white 
             active:scale-[0.97] transition-all duration-150
             cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
>
  Start Trading
</button>
  )}
                <div className="relative bg-zinc-950 backdrop-blur-xl rounded-2xl p-3 flex flex-col transition-all">
                  <div className="relative w-full">
                    {/* Highlighted text layer: purely visual, sits behind the textarea */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 w-full text-[14px] px-0 py-0 whitespace-pre-wrap break-words pointer-events-none"
                      style={{ fontFamily: "inherit", lineHeight: "inherit" }}
                    >
                      {splitMode(prompt, "text-white")}
                      {prompt.length === 0 && <span className="text-white/50">Ask Richacle</span>}
                    </div>

                    {/* Actual textarea: text is transparent, only the caret and selection show */}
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
                      className="relative w-full bg-transparent border-none outline-none focus:ring-0 text-[14px] px-0 py-0 resize-none text-transparent caret-white max-h-32 overflow-y-auto"
                    />
                  </div>
                  <div className="flex justify-between items-center mt-auto">
                    <div className="flex items-center gap-2">
                      <div className="relative">
                        <Plus
                          size={40}
                          onClick={() => setShowModeMenu((v) => !v)}
                          className="hover:bg-zinc-950 p-2 rounded-full cursor-pointer"
                        />
                        {showModeMenu && (
                          <div className="absolute bottom-12 left-0 bg-[#141414] rounded-lg p-1 overflow-hidden z-50 min-w-[150px] shadow-xl">
                            {[MODE_NAME].map((mode) => (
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
                          setShowPricing(true);
                        }}
                      />
                    </div>
                    <button
                      onClick={() => handleSend()}
                      disabled={!prompt.trim() || loading || isWidgetActive || isTrading || isClosing}
                      className={`p-1.5 bg-white cursor-pointer text-black rounded-full transition-all active:scale-90 shadow-xl ${
                        !prompt.trim() || loading || isWidgetActive || isTrading || isClosing
                          ? "opacity-50 hover:opacity-50"
                          : "hover:opacity-80"
                      }`}
                    >
                      {loading || isWidgetActive || isTrading || isClosing ? (
                        <LoaderCircle className="animate-spin" size={16} strokeWidth={2.5} />
                      ) : (
                        <ArrowUp size={16} strokeWidth={2.5} />
                      )}
                    </button>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          <style
            dangerouslySetInnerHTML={{
              __html: `
            .custom-scrollbar::-webkit-scrollbar { width: 4px; }
            .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
            .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.05); border-radius: 10px; }
            input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
          `,
            }}
          />
        </div>
      </div>
    </div>
  );
}

export default function VibeTradingUI() {
  return (
    <Suspense fallback={null}>
      <VibeTradingUIContent />
      <Menu />
    </Suspense>
  );
}