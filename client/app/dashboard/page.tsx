"use client";

import React, { useState, useEffect, useRef, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import QuickTrade, { type QuickLines } from "@/components/QuickTrade";
import Navbar from "@/components/Navbar";
import { ArrowUp, ChevronDown, Check, Plus, LoaderCircle, X, Search } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import * as LightweightCharts from "lightweight-charts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSearchParams } from "next/navigation";
import AssistantMessage from "@/components/AssistantMessage";
import {
  streamChat,
  ChatHttpError,
  type AgentStep,
  type ChatSource,
  type ChatEvent,
} from "@/lib/chatStream";

const cn = (...classes: (string | boolean | undefined | null)[]) =>
  classes.filter(Boolean).join(" ");

/* ---------------- types ---------------- */

interface TradeLines {
  entry: number;
  tp: number;
  sl: number;
  side: string;
  amount?: number;
  leverage?: number;
  startTime?: number;
}

interface ExternalTpSl {
  tp?: string;
  sl?: string;
  seq: number;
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
  canAdjustTpSl?: boolean;
  onTpSlChange?: (patch: { tp?: number; sl?: number }) => void;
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

/* ---------------- coin logo + symbol picker ---------------- */

const CoinLogo = memo(function CoinLogo({ base, size = 28 }: { base: string; size?: number }) {
  const [failed, setFailed] = useState(false);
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
        <div className="absolute top-full left-0 mt-2 w-64 bg-[#0d0d0d] rounded-xl shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-4">
            <Search size={15} className="text-white/40" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search coin"
              className="flex-1 bg-transparent outline-none text-white placeholder:text-white/30"
            />
            {query && (
              <X size={12} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
            )}
          </div>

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

/* ---------------- chart ---------------- */

const DragGripIcon = () => (
  <svg width="10" height="12" viewBox="0 0 10 12" fill="none" className="opacity-70 shrink-0">
    <path
      d="M5 1L2.5 3.5M5 1L7.5 3.5M5 11L2.5 8.5M5 11L7.5 8.5"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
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

const AdvancedChart = memo(function AdvancedChart({
  tradeLines,
  onPriceUpdate,
  symbol = "BTC/USDT",
  onSymbolChange,
  symbolLocked,
  onIntervalChange,
  onClose,
  canClose,
  canAdjustTpSl = false,
  onTpSlChange,
}: AdvancedChartProps) {
  const chartInstance = useRef<LightweightCharts.IChartApi | null>(null);
  const seriesRef = useRef<LightweightCharts.ISeriesApi<"Candlestick"> | null>(null);
  const tpFillRef = useRef<LightweightCharts.ISeriesApi<"Baseline"> | null>(null);
  const slFillRef = useRef<LightweightCharts.ISeriesApi<"Baseline"> | null>(null);
  const eLineRef = useRef<LightweightCharts.IPriceLine | null>(null);
  const tLineRef = useRef<LightweightCharts.IPriceLine | null>(null);
  const sLineRef = useRef<LightweightCharts.IPriceLine | null>(null);
  const visualSideRef = useRef<string | null>(null);

  const candlesRef = useRef<
    { time: LightweightCharts.UTCTimestamp; open: number; high: number; low: number; close: number }[]
  >([]);
  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);
  const latestTradeLinesRef = useRef<TradeLines | null>(tradeLines);
  latestTradeLinesRef.current = tradeLines;

  const container = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeLinesRef = useRef<LightweightCharts.IPriceLine[]>([]);
  const draggingRef = useRef<"tp" | "sl" | null>(null);
  const dragOffsetYRef = useRef<number>(0);

  const [draggingTarget, setDraggingTarget] = useState<"tp" | "sl" | null>(null);
  const [badgeY, setBadgeY] = useState<{ entry: number | null; tp: number | null; sl: number | null }>({
    entry: null,
    tp: null,
    sl: null,
  });
  const [interval, setInterval] = useState("15m");
  const [isChartReady, setIsChartReady] = useState(false);
  const [futureCandlesBox] = useState(44);
  const [livePrice, setLivePrice] = useState<number | null>(null);

  const timeframes = ["1m", "5m", "15m", "1h", "4h", "1d"];

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!canAdjustTpSl && draggingRef.current) {
      draggingRef.current = null;
      setDraggingTarget(null);
    }
  }, [canAdjustTpSl]);

  const clearVisuals = () => {
    activeLinesRef.current.forEach((line) => seriesRef.current?.removePriceLine(line));
    activeLinesRef.current = [];
    eLineRef.current = null;
    tLineRef.current = null;
    sLineRef.current = null;
    visualSideRef.current = null;
    if (tpFillRef.current && chartInstance.current) {
      chartInstance.current.removeSeries(tpFillRef.current);
      tpFillRef.current = null;
    }
    if (slFillRef.current && chartInstance.current) {
      chartInstance.current.removeSeries(slFillRef.current);
      slFillRef.current = null;
    }
  };

  const updateVisuals = (lines: TradeLines | null) => {
    if (!seriesRef.current || !chartInstance.current) return;

    if (!lines) {
      clearVisuals();
      return;
    }

    const { entry, tp, sl, side } = lines;
    const upperSide = side.toUpperCase();
    const isBuy = upperSide === "BUY";
    const validEntry = Number.isFinite(entry) && entry > 0;
    const validTp = Number.isFinite(tp) && tp > 0;
    const validSl = Number.isFinite(sl) && sl > 0;

    if (!validEntry) {
      clearVisuals();
      return;
    }

    const intervalSecs = INTERVAL_SECS[interval] || 900;
    const startTime = (tradeOpenTimeRef.current ?? currentChartTimeRef.current) as LightweightCharts.UTCTimestamp;
    const endTime = (startTime + intervalSecs * futureCandlesBox) as LightweightCharts.UTCTimestamp;

    const canReuse =
      tpFillRef.current &&
      slFillRef.current &&
      eLineRef.current &&
      tLineRef.current &&
      sLineRef.current &&
      visualSideRef.current === upperSide;

    if (canReuse) {
      tpFillRef.current!.applyOptions({ baseValue: { type: "price", price: entry } });
      slFillRef.current!.applyOptions({ baseValue: { type: "price", price: entry } });
      tpFillRef.current!.setData(validTp ? [{ time: startTime, value: tp }, { time: endTime, value: tp }] : []);
      slFillRef.current!.setData(validSl ? [{ time: startTime, value: sl }, { time: endTime, value: sl }] : []);
      eLineRef.current!.applyOptions({ price: entry });
      if (validTp) tLineRef.current!.applyOptions({ price: tp });
      if (validSl) sLineRef.current!.applyOptions({ price: sl });
      return;
    }

    clearVisuals();
    visualSideRef.current = upperSide;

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

    tpFillRef.current.setData(validTp ? [{ time: startTime, value: tp }, { time: endTime, value: tp }] : []);
    slFillRef.current.setData(validSl ? [{ time: startTime, value: sl }, { time: endTime, value: sl }] : []);

    const eLine = seriesRef.current.createPriceLine({
      price: entry,
      color: isBuy ? "#1e3a8a" : "#FF1744",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Solid,
    });
    const tLine = seriesRef.current.createPriceLine({
      price: validTp ? tp : entry,
      color: "#00E676",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Solid,
    });
    const sLine = seriesRef.current.createPriceLine({
      price: validSl ? sl : entry,
      color: "#FF1744",
      lineWidth: 2,
      lineStyle: LightweightCharts.LineStyle.Solid,
    });

    eLineRef.current = eLine;
    tLineRef.current = tLine;
    sLineRef.current = sLine;
    activeLinesRef.current = [eLine, tLine, sLine];
  };

  // create the chart once; ResizeObserver keeps it correct when the layout changes
  useEffect(() => {
    if (!container.current) return;

    const chart = LightweightCharts.createChart(container.current, {
      layout: { background: { color: "#000" }, textColor: "#DDD" },
      grid: { vertLines: { color: "rgba(255,255,255,0.05)" }, horzLines: { color: "rgba(255,255,255,0.05)" } },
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
      chartInstance.current?.remove();
      chartInstance.current = null;
    };
  }, []);

  // badge Y positions
  useEffect(() => {
    if (!tradeLines || !seriesRef.current) {
      setBadgeY({ entry: null, tp: null, sl: null });
      return;
    }

    let rafId: number;
    const update = () => {
      if (seriesRef.current) {
        const nextEntry =
          Number.isFinite(tradeLines.entry) && tradeLines.entry > 0
            ? seriesRef.current.priceToCoordinate(tradeLines.entry)
            : null;
        const nextTp =
          Number.isFinite(tradeLines.tp) && tradeLines.tp > 0
            ? seriesRef.current.priceToCoordinate(tradeLines.tp)
            : null;
        const nextSl =
          Number.isFinite(tradeLines.sl) && tradeLines.sl > 0
            ? seriesRef.current.priceToCoordinate(tradeLines.sl)
            : null;

        setBadgeY((prev) =>
          prev.entry === nextEntry && prev.tp === nextTp && prev.sl === nextSl
            ? prev
            : { entry: nextEntry, tp: nextTp, sl: nextSl }
        );
      }
      rafId = requestAnimationFrame(update);
    };
    update();

    return () => cancelAnimationFrame(rafId);
  }, [tradeLines, isChartReady]);

  // load candles + websocket
  useEffect(() => {
    if (!isChartReady || !seriesRef.current) return;

    let isCurrent = true;
    seriesRef.current.setData([]);

    const binanceSymbol = symbol.replace("/", "").toUpperCase();

    if (wsRef.current) {
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    const restBase = "https://fapi.binance.com/fapi/v1";
    const wsBase = "fstream.binance.com/market";
    const secs = INTERVAL_SECS[interval] || 900;

    type BinanceKline = [number, string, string, string, string, string, number, string, number, string, string, string];

    const withFuture = (
      arr: { time: LightweightCharts.UTCTimestamp; open: number; high: number; low: number; close: number }[]
    ) => {
      const last = arr[arr.length - 1];
      const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
        time: (last.time + secs * (i + 1)) as LightweightCharts.UTCTimestamp,
        open: last.close,
        high: last.close,
        low: last.close,
        close: last.close,
      }));
      return [...arr, ...future];
    };

    fetch(`${restBase}/klines?symbol=${binanceSymbol}&interval=${interval}&limit=300`)
      .then((res) => res.json())
      .then((raw: BinanceKline[]) => {
        if (!isCurrent || !Array.isArray(raw) || raw.length === 0) return;

        const data = raw.map((c) => ({
          time: (c[0] / 1000) as LightweightCharts.UTCTimestamp,
          open: parseFloat(c[1]),
          high: parseFloat(c[2]),
          low: parseFloat(c[3]),
          close: parseFloat(c[4]),
        }));

        if (seriesRef.current) {
          candlesRef.current = data;
          seriesRef.current.setData(withFuture(data));
          chartInstance.current?.timeScale().fitContent();
        }

        if (latestTradeLinesRef.current) updateVisuals(latestTradeLinesRef.current);

        const socket = new WebSocket(`wss://${wsBase}/ws/${binanceSymbol.toLowerCase()}@kline_${interval}`);
        wsRef.current = socket;

        socket.onmessage = (event) => {
          if (!isCurrent) return;

          const k = JSON.parse(event.data).k;
          currentChartTimeRef.current = k.t / 1000;
          onPriceUpdate(parseFloat(k.c).toFixed(2));
          setLivePrice(parseFloat(k.c));

          if (seriesRef.current) {
            const candleTime = (k.t / 1000) as LightweightCharts.UTCTimestamp;
            const candle = {
              time: candleTime,
              open: parseFloat(k.o),
              high: parseFloat(k.h),
              low: parseFloat(k.l),
              close: parseFloat(k.c),
            };

            const arr = candlesRef.current;
            const last = arr[arr.length - 1];
            if (last && last.time === candleTime) arr[arr.length - 1] = candle;
            else arr.push(candle);

            seriesRef.current.setData(withFuture(arr));
          }
        };
      })
      .catch(() => {});

    return () => {
      isCurrent = false;
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isChartReady, symbol, interval]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tradeLines && !hadTradeLinesRef.current) {
      tradeOpenTimeRef.current = currentChartTimeRef.current;
    }
    if (!tradeLines) tradeOpenTimeRef.current = null;
    hadTradeLinesRef.current = !!tradeLines;
  }, [tradeLines]);

  useEffect(() => {
    if (isChartReady) updateVisuals(tradeLines);
  }, [tradeLines, isChartReady, interval]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLinePointerDown = (target: "tp" | "sl", e: React.PointerEvent<HTMLDivElement>) => {
    if (!canAdjustTpSl || !seriesRef.current || !overlayRef.current || !latestTradeLinesRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const rect = overlayRef.current.getBoundingClientRect();
    const pointerY = e.clientY - rect.top;
    const currentVal = target === "tp" ? latestTradeLinesRef.current.tp : latestTradeLinesRef.current.sl;
    const lineY = Number.isFinite(currentVal) ? seriesRef.current.priceToCoordinate(currentVal) : null;
    dragOffsetYRef.current = lineY !== null ? pointerY - lineY : 0;
    draggingRef.current = target;
    setDraggingTarget(target);
  };

  const handleLinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = draggingRef.current;
    const lines = latestTradeLinesRef.current;
    if (!target || !canAdjustTpSl || !seriesRef.current || !overlayRef.current || !lines) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = overlayRef.current.getBoundingClientRect();
    const rawY = Math.min(Math.max(e.clientY - rect.top - dragOffsetYRef.current, 4), Math.max(4, rect.height - 4));
    const rawPriceBranded = seriesRef.current.coordinateToPrice(rawY);
    if (rawPriceBranded === null || !Number.isFinite(rawPriceBranded)) return;
    const rawPrice = rawPriceBranded as number;

    const entry = lines.entry;
    const isBuy = lines.side.toUpperCase() === "BUY";
    const refPrice = entry > 0 ? entry : rawPrice;
    const abs = Math.abs(refPrice);
    const decimals =
      abs >= 100 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.1 ? 4 : abs >= 0.01 ? 5 : abs >= 0.001 ? 6 : abs >= 0.0001 ? 7 : 8;
    const minStep = Math.pow(10, -decimals);

    let nextPrice = rawPrice;
    if (entry > 0) {
      if (target === "tp") {
        nextPrice = isBuy ? Math.max(entry + minStep, rawPrice) : Math.min(entry - minStep, rawPrice);
      } else {
        nextPrice = isBuy ? Math.min(entry - minStep, rawPrice) : Math.max(entry + minStep, rawPrice);
      }
    }
    nextPrice = Math.max(minStep, Number(nextPrice.toFixed(decimals)));

    onTpSlChange?.(target === "tp" ? { tp: nextPrice } : { sl: nextPrice });
  };

  const handleLinePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = null;
    setDraggingTarget(null);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
  };

  const calcPnl = (target: number) => {
    if (!tradeLines || !Number.isFinite(target)) return 0;
    const { entry, side, amount = 0, leverage = 1 } = tradeLines;
    if (!entry) return 0;
    const isBuy = side.toUpperCase() === "BUY";
    const move = isBuy ? (target - entry) / entry : (entry - target) / entry;
    return amount * leverage * move;
  };

  const calcQty = () => {
    if (!tradeLines || !tradeLines.entry) return "0";
    const { entry, amount = 0, leverage = 1 } = tradeLines;
    return ((amount * leverage) / entry).toFixed(4);
  };

  return (
    <div className="flex-1 min-h-0 w-full bg-black relative overflow-hidden flex flex-col">
      <div className="absolute top-4 left-4 z-20 flex items-center gap-1 pointer-events-none bg-black p-2 rounded-xl">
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
        <div
          ref={overlayRef}
          className={cn(
            "absolute inset-0 z-10",
            draggingTarget ? "pointer-events-auto cursor-ns-resize touch-none" : "pointer-events-none"
          )}
        >
          {canAdjustTpSl && badgeY.tp !== null && (
            <div
              onPointerDown={(e) => handleLinePointerDown("tp", e)}
              onPointerMove={handleLinePointerMove}
              onPointerUp={handleLinePointerUp}
              onPointerCancel={handleLinePointerUp}
              style={{ top: badgeY.tp }}
              className="absolute left-0 right-16 h-6 -translate-y-1/2 pointer-events-auto cursor-ns-resize touch-none group"
            >
              <div
                className={cn(
                  "w-full h-[2px] mt-[11px] transition-opacity",
                  draggingTarget === "tp" ? "bg-[#00E676] opacity-90" : "bg-[#00E676]/0 group-hover:bg-[#00E676]/40"
                )}
              />
            </div>
          )}

          {canAdjustTpSl && badgeY.sl !== null && (
            <div
              onPointerDown={(e) => handleLinePointerDown("sl", e)}
              onPointerMove={handleLinePointerMove}
              onPointerUp={handleLinePointerUp}
              onPointerCancel={handleLinePointerUp}
              style={{ top: badgeY.sl }}
              className="absolute left-0 right-16 h-6 -translate-y-1/2 pointer-events-auto cursor-ns-resize touch-none group"
            >
              <div
                className={cn(
                  "w-full h-[2px] mt-[11px] transition-opacity",
                  draggingTarget === "sl" ? "bg-[#FF1744] opacity-90" : "bg-[#FF1744]/0 group-hover:bg-[#FF1744]/40"
                )}
              />
            </div>
          )}

          {badgeY.tp !== null && (
            <div
              onPointerDown={canAdjustTpSl ? (e) => handleLinePointerDown("tp", e) : undefined}
              onPointerMove={canAdjustTpSl ? handleLinePointerMove : undefined}
              onPointerUp={canAdjustTpSl ? handleLinePointerUp : undefined}
              onPointerCancel={canAdjustTpSl ? handleLinePointerUp : undefined}
              className={cn(
                "absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#00E676] text-[#00E676] text-xs font-semibold px-3 py-1.5 md:py-1 rounded-lg select-none transition-shadow",
                canAdjustTpSl && "pointer-events-auto cursor-ns-resize touch-none",
                draggingTarget === "tp" && "ring-2 ring-[#00E676]/50"
              )}
              style={{ top: badgeY.tp }}
            >
              {canAdjustTpSl && <DragGripIcon />}
              <span>{calcQty()}</span>|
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
                  ? "border-blue-500 text-blue-400"
                  : "border-[#FF1744] text-[#FF1744]"
              )}
              style={{ top: badgeY.entry }}
            >
              <span
                className={`${
                  tradeLines.side.toUpperCase() === "BUY" ? "bg-blue-500" : "bg-[#FF1744]"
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
              onPointerDown={canAdjustTpSl ? (e) => handleLinePointerDown("sl", e) : undefined}
              onPointerMove={canAdjustTpSl ? handleLinePointerMove : undefined}
              onPointerUp={canAdjustTpSl ? handleLinePointerUp : undefined}
              onPointerCancel={canAdjustTpSl ? handleLinePointerUp : undefined}
              className={cn(
                "absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#FF1744] text-[#FF1744] text-xs font-semibold px-3 py-1.5 md:py-1 rounded-lg select-none transition-shadow",
                canAdjustTpSl && "pointer-events-auto cursor-ns-resize touch-none",
                draggingTarget === "sl" && "ring-2 ring-[#FF1744]/50"
              )}
              style={{ top: badgeY.sl }}
            >
              {canAdjustTpSl && <DragGripIcon />}
              <span>{calcQty()}</span>|
              <span>{calcPnl(tradeLines.sl).toFixed(2)} USD</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

/* ---------------- URL signal ---------------- */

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
  };
}

/* ---------------- model picker ---------------- */

interface ModelItem {
  id: string;
  name: string;
  provider: string;
  tag?: string;
}

const MODELS: ModelItem[] = [
  { id: "auto", name: "Auto", provider: "Richacle", tag: "Suggested" },
  { id: "claude-fable-5.2", name: "Claude Fable 5.2", provider: "Anthropic" },
  { id: "claude-opus-5.5", name: "Claude Opus 5.5", provider: "Anthropic" },
  { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5", provider: "Anthropic" },
  { id: "claude-haiku-5.5", name: "Claude Haiku 5.5", provider: "Anthropic" },
  { id: "gpt-6.2-astra-pro", name: "GPT-6.2 Astra Pro", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-sol-pro", name: "GPT-6.2 Sol Pro", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "OpenAI", tag: "New" },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", provider: "Google", tag: "New" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", provider: "Google" },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", provider: "Google" },
  { id: "gemini-4-argon", name: "Gemini 4 Argon", provider: "Google" },
  { id: "grok-4.7", name: "Grok 4.7", provider: "xAI" },
  { id: "grok-4.6", name: "Grok 4.6", provider: "xAI" },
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
    if (open && window.matchMedia("(min-width: 768px)").matches) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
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
          <div className="flex items-center gap-2 px-3 py-2 m-1.5 rounded-xl bg-white/5">
            <Search size={13} className="text-white/40" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models"
              className="flex-1 bg-transparent outline-none text-white placeholder:text-white/30"
            />
            {query && (
              <X size={13} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
            )}
          </div>

          <div className="max-h-64 overflow-y-auto custom-scrollbar px-1.5 pb-1.5">
            {filtered.length === 0 && <div className="p-4 text-center text-xs text-white/40">No model found</div>}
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

/* ---------------- AI trade setup card (button only) ---------------- */

function TradeSetupCard({ data, onApply }: { data: any; onApply: (d: any) => void }) {
  const isBuy = String(data.side).toUpperCase() === "BUY";
  const btn =
    "h-10 w-full items-center justify-center rounded-xl text-white bg-zinc-900 text-neutral-900 font-semibold active:scale-[0.97] transition cursor-pointer";
  return (
    <div className="w-full rounded-2xl  p-4 space-y-3">  

      {/* mobile: apply + go to dashboard (closes the agent overlay) */}
      <Link href="/dashboard" onClick={() => onApply(data)} className={cn(btn, "flex md:hidden")}>
        Set up trade
      </Link>
      {/* desktop: just apply, chat stays open */}
      <button onClick={() => onApply(data)} className={cn(btn, "hidden md:flex")}>
        Set up trade
      </button>
    </div>
  );
}

/* ---------------- page ---------------- */

function VibeTradingUIContent() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const hasClosedRef = useRef(false);
  const signalHandledRef = useRef(false);

  const searchParams = useSearchParams();

  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [chartTpSl, setChartTpSl] = useState<ExternalTpSl | null>(null);
  const [showAgent, setShowAgent] = useState(false);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
  const [activeTimeframe, setActiveTimeframe] = useState("15m");
  const [selectedModel, setSelectedModel] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [isWidgetActive, setIsWidgetActive] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [pendingSetup, setPendingSetup] = useState<any>(null);

  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;

  const canAdjustTpSl = !!activeLines && isWidgetActive && !isTrading && !isExecuted;

  /* AI "Set up trade" -> QuickTrade */
  const applySetup = React.useCallback((d: any) => {
    if (d.symbol && d.symbol !== activeSymbolRef.current) {
      setCurrentPrice(null);
      setActiveSymbol(d.symbol);
    }
    setPendingSetup({
      symbol: d.symbol,
      side: d.side,
      tp: Number(d.take_profit ?? d.tp),
      sl: Number(d.stop_loss ?? d.sl),
      leverage: Number(d.leverage) || 10,
      entry: Number(d.entry_price) || 0,
      seq: Date.now(),
    });
  }, []);

  const showTradeSetup = (data: any) => {
    setMessages((prev) => [
      ...prev,
      { role: "ai" as const, content: <TradeSetupCard data={data} onApply={applySetup} /> },
    ]);
  };

  /* chart lines <-> QuickTrade */
  const handleLinesChange = React.useCallback((patch: Partial<TradeLines>) => {
    setActiveLines((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleChartTpSlChange = React.useCallback((patch: { tp?: number; sl?: number }) => {
    setActiveLines((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        ...(patch.tp !== undefined ? { tp: patch.tp } : {}),
        ...(patch.sl !== undefined ? { sl: patch.sl } : {}),
      };
    });
    setChartTpSl((prev) => ({
      tp: patch.tp !== undefined ? String(patch.tp) : undefined,
      sl: patch.sl !== undefined ? String(patch.sl) : undefined,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const drawQuickSignal = React.useCallback((l: QuickLines) => {
    setIsWidgetActive(true);
    setChartTpSl(null);
    setActiveLines({ ...l, startTime: Math.floor(Date.now() / 1000) });
  }, []);

  const clearQuickSignal = React.useCallback(() => {
    setActiveLines(null);
    setChartTpSl(null);
    setIsWidgetActive(false);
  }, []);

  /* effects */
  useEffect(() => {
    setShowAgent(searchParams.get("agent") === "true");
  }, [searchParams]);

  useEffect(() => {
    if (signalHandledRef.current) return;
    const signal = parseSignal(searchParams);
    if (!signal) return;
    signalHandledRef.current = true;
    applySetup(signal);
  }, [searchParams, applySetup]);

  useEffect(() => {
    if (!isVerified && selectedModel !== "auto") setSelectedModel("auto");
  }, [isVerified]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (isExecuted) hasClosedRef.current = false;
  }, [isExecuted]);

  // auto close on TP / SL hit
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
      handleCloseOrder(activeSymbol);
      if (tpHit) toast(`TAKE PROFIT HIT ${tp}`);
      else toast.error(`STOP LOSS HIT ${sl}`);
    }
  }, [currentPrice, isExecuted, activeLines, activeSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setEmail(session?.user?.email || "");
    })();
  }, []);

  useEffect(() => {
    if (!email) return;
    (async () => {
      try {
        const userRes = await fetch(`https://api.richacle.com/user/${email}`);
        const userData = await userRes.json();
        setIsVerified(!!userData?.active);
      } catch (error) {
        console.error("User fetch error:", error);
      }
    })();
  }, [email]);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [prompt]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const isNewMessage = messages.length !== prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;

    const last = messages[messages.length - 1];
    const isStreaming = !!last?.stream?.streaming;

    if (isNewMessage && last?.role === "user") stickToBottomRef.current = true;
    if (!stickToBottomRef.current) return;

    if (isStreaming && !isNewMessage) el.scrollTop = el.scrollHeight;
    else el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  };

  /* actions */
  const redirectToUpgrade = () => {
    window.location.href = `https://mellvitta.vercel.app/pricing?email=${encodeURIComponent(email)}`;
  };

  const handleAccept = async (tradeParams: TradeParams) => {
    if (!isVerified) {
      toast("Upgrade your plan to trade on binance.");
      redirectToUpgrade();
      return false;
    }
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
      if (!response.ok) throw new Error(result.detail || "Trade execution failed");

      const realEntry = Number(result.entryPrice);
      setIsExecuted(true);
      setActiveLines((prev) => (prev ? { ...prev, entry: realEntry } : prev));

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

      return realEntry;
    } catch (error) {
      console.error("Trade Error:", error);
      toast.error(error instanceof Error ? error.message : "An unexpected error occurred");
      setIsExecuted(false);
      return false;
    } finally {
      setIsTrading(false);
    }
  };

  const handleCloseOrder = async (symbol: string) => {
    if (isClosing) return;
    setIsClosing(true);

    try {
      const formData = new FormData();
      formData.append("email", email);
      formData.append("symbol", symbol);

      const response = await fetch("https://api.richacle.com/api/close-position", {
        method: "POST",
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Failed to close position");

      setMessages((prev) => [
        ...prev,
        { role: "ai", content: <div className="text-left p-4">Position for {symbol} has been closed.</div> },
      ]);

      setIsWidgetActive(false);
      setActiveLines(null);
      setChartTpSl(null);
      setIsExecuted(false);
      hasClosedRef.current = false;
    } catch (error) {
      console.error("Close Error:", error);
      hasClosedRef.current = false;
      toast.error(error instanceof Error ? error.message : "Failed to close position");
    } finally {
      setIsClosing(false);
    }
  };

  const handleSend = async (override?: string) => {
    const currentPrompt = (override ?? prompt).trim();
    if (!currentPrompt || !email) return;
    setLoading(true);

    const msgId = `ai-${Date.now()}`;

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

    let pending = "";
    let raf = 0;
    const flushTokens = () => {
      raf = 0;
      if (!pending) return;
      const chunk = pending;
      pending = "";
      patch((s) => ({ ...s, text: s.text + chunk }));
    };

    let tradeData: any = null;

    const onEvent = (ev: ChatEvent) => {
      switch (ev.type) {
        case "token":
          pending += ev.text;
          if (!raf) raf = requestAnimationFrame(flushTokens);
          break;
        case "status":
          patch((s) => {
            const last = s.steps[s.steps.length - 1];
            if (last && last.stage === ev.stage) return s;
            const done = s.steps.map((x) => ({ ...x, done: true }));
            return { ...s, steps: [...done, { stage: ev.stage, label: ev.label, done: false }] };
          });
          break;
        case "search":
          patch((s) => (s.searches.includes(ev.query) ? s : { ...s, searches: [...s.searches, ev.query] }));
          break;
        case "source":
          patch((s) =>
            s.sources.some((x) => x.url === ev.url)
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
      patch((s) => ({ ...s, streaming: false, steps: s.steps.map((x) => ({ ...x, done: true })) }));

      if (tradeData) showTradeSetup(tradeData);
    } catch (error) {
      if (raf) cancelAnimationFrame(raf);
      setMessages((prev) => prev.filter((m) => m.id !== msgId));

      if (error instanceof ChatHttpError && error.status === 403) {
        setMessages((prev) => [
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
      setMessages([]);
    } catch {
      toast.error("Failed to start a new chat.");
    }
  };

  const sendDisabled = !prompt.trim() || loading || isTrading || isClosing;

  return (
    <>
      <Navbar isVerified={isVerified} />  
      <div className="flex h-[94vh] bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans">
        {/* LEFT: chart + QuickTrade. Mobile = stacked, laptop = side by side */}
        <div className="flex-[7] flex flex-col-reverse md:flex-row min-w-0 min-h-0 relative">

          <QuickTrade
            email={email}
            symbol={activeSymbol}
            timeframe={activeTimeframe}
            price={currentPrice}
            isExecuted={isExecuted}
            isTrading={isTrading}
            isClosing={isClosing}
            externalTpSl={chartTpSl}
            onSignal={drawQuickSignal}
            onLinesChange={handleLinesChange}
            onClear={clearQuickSignal}
            onTrade={handleAccept}
            onClose={() => handleCloseOrder(activeSymbol)}
            onOutOfCredits={() => {
              toast("You've run out of credits. Please upgrade your plan.");
              redirectToUpgrade();
            }}
            setup={pendingSetup}
          />

          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
            <AdvancedChart
              symbol={activeSymbol}
              tradeLines={activeLines}
              onPriceUpdate={setCurrentPrice}
              onIntervalChange={setActiveTimeframe}
              onClose={() => handleCloseOrder(activeSymbol)}
              canClose={isExecuted && !isClosing}
              canAdjustTpSl={canAdjustTpSl}
              onTpSlChange={handleChartTpSlChange}
              onSymbolChange={(s) => {
                setCurrentPrice(null);
                setActiveSymbol(s);
              }}
              symbolLocked={isExecuted}
            />
          </div>
        </div>

        {/* RIGHT: AI chat */}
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
            <Link className="md:hidden flex" href="/dashboard">
              Close
            </Link>
          </div>

          {messages.length === 0 && (
            <div className="w-full justify-center items-center flex h-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="h-10" src="/logo.png" alt="logo" />
            </div>
          )}

          <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto p-4 space-y-6 custom-scrollbar">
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
                        "max-w-[90%] p-3 text-[16px] leading-7 rounded-lg",
                        msg.role === "user" ? "bg-zinc-950 text-white" : "bg-transparent text-[#d1d1d1] pl-4"
                      )}
                    >
                      {msg.content.split(/(Trade)/gi).map((part, j) =>
                        /^Trade$/i.test(part) ? (
                          <span key={j} className="font-bold">
                            {part}
                          </span>
                        ) : (
                          <span key={j}>{part}</span>
                        )
                      )}
                    </div>
                  ) : (
                    <div className="w-full">{msg.content}</div>
                  )}
                </motion.div>
              ))}

              {isTrading && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
                  <span className="text-white/40 pulse">Trading</span>
                </motion.div>
              )}
              {isClosing && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 pl-1 pt-1">
                  <span className="text-white/40 pulse">Closing</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="p-4">
            
            <div className="relative bg-zinc-950 backdrop-blur-xl rounded-2xl p-3 flex flex-col transition-all">
              <div className="relative w-full">
                <div
                  aria-hidden="true"
                  className="absolute inset-0 w-full text-[16px] px-0 py-0 whitespace-pre-wrap break-words pointer-events-none"
                  style={{ fontFamily: "inherit", lineHeight: "inherit" }}
                >
                  {prompt.split(/(Trade)/gi).map((part, i) =>
                    /^Trade$/i.test(part) ? (
                      <span key={i} className="font-bold">
                        {part}
                      </span>
                    ) : (
                      <span key={i} className="text-white">
                        {part}
                      </span>
                    )
                  )}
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
                      onClick={() => setShowModeMenu((v) => !v)}
                      className="hover:bg-zinc-950 p-2 rounded-full cursor-pointer"
                    />
                    {showModeMenu && (
                      <div className="absolute bottom-12 left-0 bg-[#141414] rounded-lg p-1 overflow-hidden z-50 min-w-[150px] shadow-xl">
                        <button
                          onClick={() => {
                            setPrompt("Trade ");
                            setShowModeMenu(false);
                            textareaRef.current?.focus();
                          }}
                          className="block w-full text-left px-3 rounded-lg py-2 text-xs hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          Trade
                        </button>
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
                  onClick={() => handleSend()}
                  disabled={sendDisabled}
                  className={cn(
                    "p-1.5 bg-white cursor-pointer text-black rounded-full transition-all active:scale-90 shadow-xl",
                    sendDisabled ? "opacity-50 hover:opacity-50" : "hover:opacity-80"
                  )}
                >
                  {loading || isTrading || isClosing ? (
                    <LoaderCircle className="animate-spin" size={16} strokeWidth={2.5} />
                  ) : (
                    <ArrowUp size={16} strokeWidth={2.5} />
                  )}
                </button>
              </div>
            </div>
          </div>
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