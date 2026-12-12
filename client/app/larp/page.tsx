"use client";

import React, { useState, useEffect, useRef, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import QuickTradeDemo, { type QuickLines, type QuickSetup } from "@/components/QuickTradeDemo";
import { ArrowUp, Info, Plus, LoaderCircle, X, ChevronDown, Search, Check, Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import Pricing from "@/components/Pricing";
import * as LightweightCharts from "lightweight-charts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import Link from "next/link";
import { useSearchParams, usePathname } from "next/navigation";
import AssistantMessage from "@/components/AssistantMessage";
import type { AgentStep, ChatSource } from "@/lib/chatStream";

/* ───────────────────────── HELPERS ───────────────────────── */

const cn = (...classes: (string | boolean | undefined | null)[]) => classes.filter(Boolean).join(" ");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);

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
const SIM_MAX_CANDLES = 9; // max candles drawn per trade (longer paths need more)
const SIM_NOISE = 0.1; // bigger = bigger candles and wicks
const SIM_WAVE = 0.08; // bigger = bigger pullbacks
const SIM_LIMIT = 0.92; // price never goes past 92% of the way to TP or SL (so it never touches them)

// A path is a list of [tick, progress] waypoints.
// progress:  0 = entry,  +1 = take profit,  -1 = stop loss
type Waypoint = [number, number];

const buildSimPath = (): Waypoint[] => {
  const r = Math.random();

  // 30%: straight toward TP
  if (r < 0.3) {
    return [
      [0, 0],
      [40, rand(0.2, 0.35)],
      [100, rand(0.55, 0.8)],
    ];
  }

  // 40%: goes against you, close to SL (never hits), then recovers close to TP
  if (r < 0.7) {
    const dip = rand(0.55, 0.85);
    return [
      [0, 0],
      [12, rand(0.03, 0.1)],
      [45, -dip],
      [62, -dip * rand(0.7, 1)],
      [130, rand(0.65, 0.86)],
    ];
  }

  // 30%: pumps first, drops close to SL (never hits), then climbs close to TP
  const pump = rand(0.3, 0.5);
  const dip = rand(0.55, 0.85);
  return [
    [0, 0],
    [28, pump],
    [62, -dip],
    [78, -dip * rand(0.8, 1)],
    [145, rand(0.7, 0.87)],
  ];
};

// smooth (cosine) interpolation between waypoints
const pathAt = (wp: Waypoint[], t: number) => {
  if (t <= wp[0][0]) return wp[0][1];
  for (let i = 1; i < wp.length; i++) {
    if (t <= wp[i][0]) {
      const [t0, v0] = wp[i - 1];
      const [t1, v1] = wp[i];
      const u = (t - t0) / (t1 - t0);
      const s = (1 - Math.cos(Math.PI * u)) / 2;
      return v0 + (v1 - v0) * s;
    }
  }
  return wp[wp.length - 1][1];
};

const MODE_NAME = "Trade";
const MODE_SPLIT = /(Trade)/gi;
const MODE_TEST = /^Trade$/i;
const AGENT_RE = /Trade/i;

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
  simPrice?: number | null; // GAME MODE: simulated price (null = trade not running)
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
        <div className="absolute top-full left-0 mt-3 w-65 bg-[#0d0d0d] rounded-2xl shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-3">
            <Search size={14} className="text-white/40" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search coin (BTC, ETH, SOL…)"
              className="select-text flex-1 bg-transparent outline-none text-sm text-white placeholder:text-white/30"
            />
            {query && <X size={14} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />}
          </div>

          <div className="max-h-80 overflow-y-auto custom-scrollbar p-1">
            {loading && coins.length === 0 && <div className="p-4 text-center text-xs text-white/40">Loading…</div>}
            {!loading && filtered.length === 0 && <div className="p-4 text-center text-xs text-white/40">No coin found</div>}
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
  const eLineRef = useRef<LightweightCharts.IPriceLine | null>(null);
  const tLineRef = useRef<LightweightCharts.IPriceLine | null>(null);
  const sLineRef = useRef<LightweightCharts.IPriceLine | null>(null);
  const visualSideRef = useRef<string | null>(null);
  const activeLinesRef = useRef<LightweightCharts.IPriceLine[]>([]);
  const latestTradeLinesRef = useRef<TradeLines | null>(tradeLines);
  latestTradeLinesRef.current = tradeLines;

  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);
  const lastCandleRef = useRef<{ time: number; open: number; high: number; low: number; close: number } | null>(null);
  const simPriceRef = useRef<number | null>(null);
  const simRef = useRef<{
    baseTime: number;
    ticks: number;
    startIdx: number;
    candles: { time: number; open: number; high: number; low: number; close: number }[];
  } | null>(null);
  const simRunningRef = useRef(false);
  const lastTradeRunningRef = useRef(false);

  const container = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const [badgeY, setBadgeY] = useState<{ entry: number | null; tp: number | null; sl: number | null }>({
    entry: null,
    tp: null,
    sl: null,
  });
  const [interval, setInterval] = useState("15m");
  const [isChartReady, setIsChartReady] = useState(false);
  const [futureCandlesBox] = useState(44);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  const [reloadKey] = useState(0);

  const timeframes = ["1m", "5m", "15m", "1h", "4h", "1d"];

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (!lines) return clearVisuals();

    const { entry, tp, sl, side } = lines;
    const upperSide = side.toUpperCase();
    const isBuy = upperSide === "BUY";
    const validEntry = Number.isFinite(entry) && entry > 0;
    const validTp = Number.isFinite(tp) && tp > 0;
    const validSl = Number.isFinite(sl) && sl > 0;
    if (!validEntry) return clearVisuals();

    const intervalSecs = INTERVAL_SECS[interval] || 900;
    const startTime = (tradeOpenTimeRef.current ?? currentChartTimeRef.current) as LightweightCharts.UTCTimestamp;
    const endTime = (startTime + intervalSecs * futureCandlesBox) as LightweightCharts.UTCTimestamp;

    // same side: just move the existing lines (no flicker while the price ticks)
    if (
      tpFillRef.current &&
      slFillRef.current &&
      eLineRef.current &&
      tLineRef.current &&
      sLineRef.current &&
      visualSideRef.current === upperSide
    ) {
      tpFillRef.current.applyOptions({ baseValue: { type: "price", price: entry } });
      slFillRef.current.applyOptions({ baseValue: { type: "price", price: entry } });
      tpFillRef.current.setData(validTp ? [{ time: startTime, value: tp }, { time: endTime, value: tp }] : []);
      slFillRef.current.setData(validSl ? [{ time: startTime, value: sl }, { time: endTime, value: sl }] : []);
      eLineRef.current.applyOptions({ price: entry });
      if (validTp) tLineRef.current.applyOptions({ price: tp });
      if (validSl) sLineRef.current.applyOptions({ price: sl });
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

  // create the chart once; ResizeObserver keeps it right when the layout changes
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
        const at = (p: number) => (Number.isFinite(p) && p > 0 ? seriesRef.current!.priceToCoordinate(p) : null);
        const next = { entry: at(tradeLines.entry), tp: at(tradeLines.tp), sl: at(tradeLines.sl) };
        setBadgeY((prev) =>
          prev.entry === next.entry && prev.tp === next.tp && prev.sl === next.sl ? prev : next
        );
      }
      rafId = requestAnimationFrame(update);
    };
    update();

    return () => cancelAnimationFrame(rafId);
  }, [tradeLines, isChartReady]);

  // history + real Binance live feed (reloads only when symbol / timeframe changes)
  useEffect(() => {
    if (!isChartReady || !seriesRef.current) return;

    let isCurrent = true;
    const intervalSecs = INTERVAL_SECS[interval] || 900;
    const binanceSymbol = symbol.replace("/", "").toUpperCase();

    // new symbol / timeframe: forget the simulated chart and go back to real data
    simRef.current = null;
    simRunningRef.current = false;

    if (wsRef.current) {
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    const restBase = "https://fapi.binance.com/fapi/v1";
    const wsBase = "fstream.binance.com/market";

    type BinanceKline = [number, string, string, string, string, string, number, string, number, string, string, string];

    seriesRef.current.setData([]);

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

        if (latestTradeLinesRef.current) updateVisuals(latestTradeLinesRef.current);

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
          // game mode: once a simulation exists, stay on the simulated chart
          if (simPriceRef.current != null || simRef.current) return;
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
              const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
                time: (candleTime + intervalSecs * (i + 1)) as LightweightCharts.UTCTimestamp,
                open: close,
                high: close,
                low: close,
                close,
              }));
              seriesRef.current.setData([...realData, liveCandle, ...future]);
            } catch {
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
  }, [isChartReady, symbol, interval, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // GAME MODE: draw the simulated price as realistic candles (kept after the trade closes)
  useEffect(() => {
    simPriceRef.current = simPrice ?? null;

    if (simPrice == null) {
      simRunningRef.current = false; // trade ended: keep the candles, don't reload
      return;
    }
    if (!seriesRef.current || !lastCandleRef.current) return;

    const secs = INTERVAL_SECS[interval] || 900;

    if (!simRef.current) {
      simRef.current = { baseTime: lastCandleRef.current.time, ticks: 0, startIdx: 0, candles: [] };
    }
    const sim = simRef.current;

    // trade running = capped candles, idle market = candles keep coming forever
    const tradeRunning = !!latestTradeLinesRef.current;
    const justEndedTrade = !tradeRunning && lastTradeRunningRef.current;
    if (simRunningRef.current && lastTradeRunningRef.current !== tradeRunning) {
      simRunningRef.current = false; // trade started or ended: begin a fresh run of candles
    }
    lastTradeRunningRef.current = tradeRunning;

    // new run: continue after the candles already drawn
    if (!simRunningRef.current) {
      simRunningRef.current = true;
      if (justEndedTrade && sim.candles.length > 0) {
        // trade just closed (TP / SL / manual): keep forming the same candle for a few
        // seconds (HOLD ticks x SIM_TICK_MS), then the next candle starts
        const hold = 4 + Math.floor(Math.random() * 3); // 4-6 ticks = about 3-5 seconds
        sim.startIdx = sim.candles.length - 1;
        sim.ticks = SIM_TICKS_PER_CANDLE - hold;
      } else {
        sim.ticks = 0;
        sim.startIdx = sim.candles.length;
      }
    }

    const step = Math.floor(sim.ticks / SIM_TICKS_PER_CANDLE);
    const idx = sim.startIdx + (tradeRunning ? Math.min(SIM_MAX_CANDLES - 1, step) : step);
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
    currentChartTimeRef.current = lastTime; // the next trade's TP/SL zone starts here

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
  }, [simPrice]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (tradeLines && !hadTradeLinesRef.current) {
      tradeOpenTimeRef.current = currentChartTimeRef.current;
    }
    if (!tradeLines) tradeOpenTimeRef.current = null;
    hadTradeLinesRef.current = !!tradeLines;
  }, [tradeLines]);

  useEffect(() => {
    if (isChartReady) updateVisuals(tradeLines);
  }, [tradeLines, isChartReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const calcPnl = (target: number) => {
    if (!tradeLines || !Number.isFinite(target) || !tradeLines.entry) return 0;
    const { entry, side, amount = 0, leverage = 1 } = tradeLines;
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
        <div className="absolute inset-0 pointer-events-none z-10">
          {badgeY.tp !== null && (
            <div
              className="absolute right-28 -translate-y-1/2 flex items-center gap-2 bg-black border border-[#00E676] text-[#00E676] text-xs font-semibold px-3 py-1 rounded-lg"
              style={{ top: badgeY.tp }}
            >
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
                tradeLines.side.toUpperCase() === "BUY" ? "border-blue-500 text-blue-400" : "border-[#FF1744] text-[#FF1744]"
              )}
              style={{ top: badgeY.entry }}
            >
              <span
                className={`${tradeLines.side.toUpperCase() === "BUY" ? "bg-blue-500" : "bg-[#FF1744]"} p-1 px-2 rounded-l-lg text-white`}
              >
                {calcQty()}
              </span>
              <span>
                {livePrice !== null
                  ? `${calcPnl(livePrice) >= 0 ? "+" : ""}${calcPnl(livePrice).toFixed(2)} USD`
                  : "0.00 USD"}
              </span>
              {canClose && (
                <button onClick={onClose} className="pointer-events-auto cursor-pointer px-1.5 text-white/60 hover:text-white">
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
              <span>{calcQty()}</span>|
              <span>{calcPnl(tradeLines.sl).toFixed(2)} USD</span>
            </div>
          )}
        </div>
      )}
    </div>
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
            {query && <X size={13} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />}
          </div>

          <div className="max-h-72 overflow-y-auto custom-scrollbar px-1.5 pb-1.5">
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
                  {locked ? <SolidLock size={13} className="text-white/50" /> : selected ? <Check size={15} className="text-white" /> : null}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

/* ───────────────────────── TRADE SETUP CARD (chat → Quick Trade) ───────────────────────── */

function TradeSetupCard({ data, onApply, closeHref }: { data: any; onApply: (d: any) => void; closeHref: string }) {
  const isBuy = String(data.side).toUpperCase() === "BUY";
  return (
    <div className="w-full rounded-2xl bg-[#191b1b]/40 p-4 space-y-3">
      <div className="flex justify-between items-center">
        <span className="font-semibold text-white">{data.symbol}</span>
        <span className={cn("font-bold", isBuy ? "text-blue-400" : "text-[#FF1744]")}>
          {isBuy ? "BUY" : "SELL"} · {data.leverage ?? 10}x
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg bg-zinc-900 p-2">
          <span className="text-white/40">TP </span>
          <span className="text-[#00E676]">{data.take_profit}</span>
        </div>
        <div className="rounded-lg bg-zinc-900 p-2">
          <span className="text-white/40">SL </span>
          <span className="text-[#FF1744]">{data.stop_loss}</span>
        </div>
      </div>
      {/* mobile: apply + close the chat overlay (back to chart + Quick Trade) */}
      <Link
        href={closeHref}
        onClick={() => onApply(data)}
        className="h-10 w-full flex md:hidden items-center justify-center rounded-xl bg-white text-neutral-900 font-semibold active:scale-[0.97] transition"
      >
        Set up trade
      </Link>
      {/* laptop: just apply, chat stays open */}
      <button
        onClick={() => onApply(data)}
        className="h-10 w-full hidden md:flex items-center justify-center rounded-xl bg-white text-neutral-900 font-semibold active:scale-[0.97] transition cursor-pointer"
      >
        Set up trade
      </button>
    </div>
  );
}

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
  const pathname = usePathname();

  // Binance connect popup (demo only)
  const [showBinance, setShowBinance] = useState(false);
  const [bnKey, setBnKey] = useState("");
  const [bnSecret, setBnSecret] = useState("");
  const [bnLoading, setBnLoading] = useState(false);
  const [showBnTip, setShowBnTip] = useState(false);

  useEffect(() => {
    setBnKey(randomKey(64));
    setBnSecret(randomKey(64));
  }, []);

  // paper balance shown in the nav bar (editable)
  const [balanceInput, setBalanceInput] = useState("2571.38");
  const balance = parseFloat(balanceInput) || 0;

  const [prompt, setPrompt] = useState("");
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
  const [activeTimeframe, setActiveTimeframe] = useState("15m");
  const [showPricing, setShowPricing] = useState(false);
  const [selectedModel, setSelectedModel] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [pendingSetup, setPendingSetup] = useState<QuickSetup | null>(null);

  // GAME MODE (remove this block, the effect below and the SIMULATED badge to delete it)
  const [gameMode] = useState(true);
  const [simPrice, setSimPrice] = useState<number | null>(null);
  const linesRef = useRef<TradeLines | null>(null);
  const [hasSim, setHasSim] = useState(false); // true after the first simulated trade (price keeps moving after close)
  const forcingRef = useRef(false); // logo click: forcing the price to TP
  const forceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Edit-settings panel
  const [config, setConfig] = useState<DemoConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<DemoConfig>(DEFAULT_CONFIG);
  const [showEdit, setShowEdit] = useState(false);
  const configRef = useRef(config);
  const cancelRef = useRef(false);
  configRef.current = config;

  const draftErrors = validateConfig(draft);
  const canSave = Object.keys(draftErrors).length === 0;
  const editLocked = loading || isTrading || isClosing || isExecuted;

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

  // paper mode: no real user, always unlocked
  const isVerified = true;

  const currentPriceRef = useRef<string | null>(null);
  currentPriceRef.current = currentPrice;
  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;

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

  /* ── chat "Set up trade" → Quick Trade ── */
  const applySetup = React.useCallback((d: any) => {
    if (d.symbol && d.symbol !== activeSymbolRef.current) {
      setCurrentPrice(null);
      setHasSim(false);
      setActiveSymbol(d.symbol);
    }
    setPendingSetup({
      symbol: d.symbol,
      side: d.side,
      tp: Number(d.take_profit ?? d.tp),
      sl: Number(d.stop_loss ?? d.sl),
      leverage: Number(d.leverage) || 10,
      amount: Number(d.amount) || undefined,
      entry: Number(d.entry_price) || 0,
      seq: Date.now(),
    });
  }, []);

  /* ── Quick Trade ↔ chart lines ── */
  const drawQuickSignal = React.useCallback((l: QuickLines) => {
    setActiveLines({ ...l, startTime: Math.floor(Date.now() / 1000) });
  }, []);

  const handleLinesChange = React.useCallback((patch: Partial<TradeLines>) => {
    setActiveLines((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const clearQuickSignal = React.useCallback(() => setActiveLines(null), []);

  /* ── REAL TP / SL AUTO CLOSE (uses the live or simulated price) ── */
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
      
    }
  }, [currentPrice, isExecuted, activeLines, activeSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  linesRef.current = activeLines;

  /* ── GAME MODE: simulated price (never touches TP or SL) ──
     Each trade picks a random path (see buildSimPath):
       - straight toward TP
       - dips close to SL, then recovers close to TP
       - pumps, dips close to SL, then climbs close to TP
     progress: 0 = entry, +1 = TP, -1 = SL, clamped at ±SIM_LIMIT */
  useEffect(() => {
    if (!gameMode || !isExecuted || !linesRef.current) {
      setSimPrice(null);
      return;
    }
    const { entry, tp, sl } = linesRef.current;
    const decimals = entry >= 100 ? 2 : entry >= 1 ? 4 : 6;
    setHasSim(true);
    forcingRef.current = false;

    const path = buildSimPath();
    const settleAt = path[path.length - 1][0];

    let t = 0;
    let walk = 0;
    const id = setInterval(() => {
      if (forcingRef.current) return; // logo click took over the price
      t++;
      const calm = t > settleAt ? 0.25 : 1;
      walk = walk * 0.92 + (Math.random() - 0.5) * SIM_NOISE * calm;
      const wave = Math.sin(t / 14) * SIM_WAVE * Math.min(1, t / 30) * calm;
      const prog = Math.max(-SIM_LIMIT, Math.min(SIM_LIMIT, pathAt(path, t) + wave + walk));

      // prog > 0 moves toward TP, prog < 0 moves toward SL (works for BUY and SELL)
      const p = prog >= 0 ? entry + (tp - entry) * prog : entry + (entry - sl) * prog;

      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);

    return () => {
      clearInterval(id);
      setSimPrice(null);
    };
  }, [gameMode, isExecuted]);

  /* ── IDLE: after a trade closes the price keeps moving like a real market ── */
  useEffect(() => {
    if (!gameMode || isExecuted) return;
    if (!hasSim) {
      setSimPrice(null); // back to the real feed
      return;
    }
    let p = parseFloat(currentPriceRef.current || "");
    if (!p) return;
    const decimals = p >= 100 ? 2 : p >= 1 ? 4 : 6;
    let drift = 0;
    const id = setInterval(() => {
      drift = drift * 0.95 + (Math.random() - 0.5) * 0.00012; // slow trend that changes direction
      p = p * (1 + drift + (Math.random() - 0.5) * 0.0008); // small random noise
      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);
    return () => clearInterval(id);
  }, [gameMode, isExecuted, hasSim]);

  /* ── LOGO CLICK during a trade: price runs to TP, then the normal auto close happens ── */
  useEffect(
    () => () => {
      if (forceTimerRef.current) clearInterval(forceTimerRef.current);
    },
    []
  );

  const handleHitTp = () => {
    const lines = linesRef.current;
    if (!lines || forcingRef.current || isClosing) return;
    forcingRef.current = true;

    const { entry, tp } = lines;
    const start = parseFloat(currentPriceRef.current || "") || entry;
    const decimals = entry >= 100 ? 2 : entry >= 1 ? 4 : 6;
    const steps = 14;
    let i = 0;

    const id = setInterval(() => {
      if (!linesRef.current) {
        clearInterval(id); // position was closed meanwhile
        return;
      }
      i++;
      let p: number;
      if (i >= steps) {
        p = tp + (tp - entry) * 0.02; // tiny overshoot so TP is guaranteed to trigger
        clearInterval(id);
      } else {
        const u = i / steps;
        const ease = 1 - Math.pow(1 - u, 2);
        const noise = (Math.random() - 0.5) * Math.abs(tp - entry) * 0.06 * (1 - u);
        p = start + (tp - start) * ease * 0.97 + noise;
      }
      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, 180);
    forceTimerRef.current = id;
  };

  /* ── PAPER TRADE: OPEN ── */
  const handleAccept = async (tradeParams: TradeParams) => {
    const amt = parseFloat(tradeParams.amount) || 0;
    const lev = parseFloat(tradeParams.leverage) || 1;
    const tpNum = parseFloat(tradeParams.tp);
    const slNum = parseFloat(tradeParams.sl);
    const entry = tradeParams.entry;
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

    setIsTrading(true);
    await sleep(1000); // small "placing order" delay

    setActiveLines({ entry, tp: tpNum, sl: slNum, side: tradeParams.side, amount: amt, leverage: lev });
    setIsExecuted(true);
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

  /* ── PAPER TRADE: CLOSE (TP / SL hit, or manual ✕) ── */
  const handleCloseOrder = async (symbol: string, exitPriceOverride?: number) => {
    if (isClosing) return;
    setIsClosing(true);
    await sleep(800);

    const exitPrice = exitPriceOverride ?? parseFloat(currentPrice || "0");
    const { pnl } = calcTerminalPnl(exitPrice);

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

    setActiveLines(null);
    setIsExecuted(false);
    hasClosedRef.current = false;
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
  }, [messages, isTrading, isClosing]);

  /* ── FAKE RESEARCH FLOW (no real AI or API) ── */
  const handleSend = async (override?: string) => {
    const currentPrompt = (override ?? prompt).trim();
    if (!currentPrompt) return;

    cancelRef.current = false;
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
      symbol: activeSymbolRef.current,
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

      // research done: confidence + a single "Set up trade" button (no trade UI in the chat)
      setMessages((prev) => [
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
        { role: "ai", content: <TradeSetupCard data={tradeData} onApply={applySetup} closeHref={pathname} /> },
      ]);
    } catch (e) {
      if (!(e instanceof Error && e.message === "cancelled")) console.error(e);
    } finally {
      setLoading(false);
    }
  };

  // new chat: clears the chat only, an open position is never touched
  const handleClearMemory = () => {
    cancelRef.current = true;
    setMessages([]);
    setPrompt("");
    setLoading(false);
  };

  const splitMode = (text: string, baseClass: string) =>
    text.split(MODE_SPLIT).map((part, i) =>
      MODE_TEST.test(part) ? (
        <span key={i} className="font-bold">
          {part}
        </span>
      ) : (
        <span key={i} className={baseClass}>
          {part}
        </span>
      )
    );

  const sendDisabled = !prompt.trim() || loading || isTrading || isClosing;

  return (
    <div className="flex flex-col overflow-hidden h-[100dvh]">
        <nav className="h-14 shrink-0 bg-black flex items-center justify-between px-4 md:px-6 border-b border-white/5 relative z-50">
          <h1 onClick={() => (isExecuted ? handleHitTp() : openEdit())} className="md:text-3xl text-2xl text-white font-semibold theseason cursor-pointer flex items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="md:h-10 h-8" src="/logo.png" alt="logo" />
          </h1>

          <div className="flex items-center">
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
                    <div className="fixed inset-0 z-40" onClick={() => setShowBinance(false)} />

                    <motion.div
                      initial={{ opacity: 0, y: -6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -6, scale: 0.98 }}
                      transition={{ duration: 0.15 }}
                      className="absolute -right-12 top-full z-50 mt-2 w-[calc(100vw-1.5rem)] max-w-[300px] space-y-3.5 rounded-2xl bg-[#0d0d0d] p-4 text-white shadow-2xl"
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

            <h1 className="">Agent</h1>
          </div>
        </nav>

        <div className="flex flex-1 min-h-0 bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans select-none">
          {showPricing && (
            <div className="fixed inset-0 w-full h-full z-[9999] bg-black/90 backdrop-blur-md overflow-y-auto">
              <button onClick={() => setShowPricing(false)} className="fixed top-5 right-10 z-[10000] text-white cursor-pointer">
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

          {/* LEFT: chart + Quick Trade. Phone/narrow = stacked, laptop = side by side */}
          <div className="flex-[7] flex flex-col-reverse md:flex-row min-w-0 min-h-0 relative">
            <QuickTradeDemo
              symbol={activeSymbol}
              timeframe={activeTimeframe}
              price={currentPrice}
              balance={balance}
              isExecuted={isExecuted}
              isTrading={isTrading}
              isClosing={isClosing}
              aiConfig={{
                side: config.side === "SELL" ? "SELL" : "BUY",
                tpPct: Number(config.tpPct) / 100,
                slPct: Number(config.slPct) / 100,
                confidence: Number(config.Confidence),
                reason: config.research,
              }}
              setup={pendingSetup}
              onSignal={drawQuickSignal}
              onLinesChange={handleLinesChange}
              onClear={clearQuickSignal}
              onTrade={handleAccept}
              onClose={() => handleCloseOrder(activeSymbol)}
            />
            <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
              <AdvancedChart
                symbol={activeSymbol}
                tradeLines={activeLines}
                onPriceUpdate={setCurrentPrice}
                simPrice={simPrice}
                onIntervalChange={(tf) => {
                  setActiveTimeframe(tf);
                  setHasSim(false);
                }}
                onClose={() => handleCloseOrder(activeSymbol)}
                canClose={isExecuted && !isClosing}
                onSymbolChange={(s) => {
                  setCurrentPrice(null);
                  setHasSim(false);
                  setActiveSymbol(s);
                }}
                symbolLocked={isExecuted}
              />
            </div>
          </div>

          {/* RIGHT: chat */}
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
              <Link className="md:hidden flex" href={pathname}>
                Close
              </Link>
            </div>

            <div ref={chatScrollRef} className="relative flex-1 min-h-0 overflow-y-auto p-4 space-y-6 custom-scrollbar">
              {messages.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className="h-10" src="/logo.png" alt="logo" />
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
                      <div className="w-full">{msg.content}</div>
                    )}
                  </motion.div>
                ))}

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

            <div className="p-4">
              
              <div className="relative bg-zinc-950 backdrop-blur-xl rounded-2xl p-3 flex flex-col transition-all">
                <div className="relative w-full">
                  {/* highlighted text layer (visual only) */}
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 w-full text-[14px] px-0 py-0 whitespace-pre-wrap break-words pointer-events-none"
                    style={{ fontFamily: "inherit", lineHeight: "inherit" }}
                  >
                    {splitMode(prompt, "text-white")}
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
                          <button
                            onClick={() => insertMode(MODE_NAME)}
                            className="block w-full text-left px-3 rounded-lg py-2 text-xs hover:bg-zinc-800 transition-colors cursor-pointer"
                          >
                            {MODE_NAME}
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
                        setShowPricing(true);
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
      </div>
  );
}

export default function VibeTradingUI() {
  return (
    <Suspense fallback={null}>
      <VibeTradingUIContent />
    </Suspense>
  );
}