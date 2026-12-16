"use client";

import React, { useState, useEffect, useRef, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import QuickTradeDemo, { type QuickLines, type QuickSetup } from "@/components/QuickTradeDemo";
import DemoVideoModal, { DEMO_VIDEO_URL } from "@/components/DemoVideoModal";
import { ArrowUp, Info, Plus, LoaderCircle, X, ChevronDown, Search, Check, Copy, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import * as LightweightCharts from "lightweight-charts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import Link from "next/link";
import { useSearchParams, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import AssistantMessage from "@/components/AssistantMessage";
import {
  streamChat,
  ChatHttpError,
  type AgentStep,
  type ChatSource,
  type ChatEvent,
} from "@/lib/chatStream";

/* ───────────────────────── HELPERS ───────────────────────── */

const cn = (...classes: (string | boolean | undefined | null)[]) => classes.filter(Boolean).join(" ");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const priceDecimals = (p: number) => (p >= 100 ? 2 : p >= 1 ? 4 : 6);

const randomKey = (n = 64) => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
};

const SERVER_IP = "15.252.188.100";
const API_BASE = "https://api.richacle.com";
const BINANCE_REF_LINK = "https://www.binance.com/register?ref=YCOBTLY6";
const GMAIL_LINK = "mailto:richacle.ai@gmail.com";

const fieldClass =
  "w-full rounded-lg bg-white/5 px-3 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/25 focus:bg-white/10";
const labelClass = "px-1 text-[11px] uppercase tracking-wider text-white/40";
const navBtnClass =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white select-none";

const BinanceIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z" />
  </svg>
);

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

/* ───────────────────────── GAME MODE TUNING ───────────────────────── */

const SIM_TICK_MS = 700;
const SIM_TICKS_PER_CANDLE = 20;
const SIM_MAX_CANDLES = 9;
const SIM_NOISE = 0.1;
const SIM_WAVE = 0.08;
const SIM_LIMIT = 0.92; // natural path never goes past 92% of the way to TP or SL

// IDLE market (no trade open)
const IDLE_TICKS_PER_CANDLE = 120;
const IDLE_NOISE = 0.0004;
const IDLE_DRIFT = 0.00004;
const IDLE_PULL = 0.001;

// PUMP / DUMP
const NUDGE_MIN = 0.04; // each click moves the price 4% .. 9% of the TP–SL range
const NUDGE_MAX = 0.09;
const NUDGE_DECAY = 0.985; // per tick. 1 = permanent, lower = fades faster

type Waypoint = [number, number];

const buildSimPath = (): Waypoint[] => {
  const r = Math.random();
  if (r < 0.3) {
    return [
      [0, 0],
      [40, rand(0.2, 0.35)],
      [100, rand(0.55, 0.8)],
    ];
  }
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
  simPrice?: number | null;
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

type Candle = { time: number; open: number; high: number; low: number; close: number };

/* ───────────────────────── URL SIGNAL ───────────────────────── */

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
              className="select-text flex-1 bg-transparent outline-none text-white placeholder:text-white/30"
            />
            {query && <X size={12} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />}
          </div>

          <div className="max-h-60 overflow-y-auto custom-scrollbar p-1">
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
  canAdjustTpSl = false,
  onTpSlChange,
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
  const lastCandleRef = useRef<Candle | null>(null);
  const simPriceRef = useRef<number | null>(null);
  const simRef = useRef<{ baseTime: number; ticks: number; startIdx: number; candles: Candle[] } | null>(null);
  const simRunningRef = useRef(false);
  const lastTradeRunningRef = useRef(false);

  const container = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const draggingRef = useRef<"tp" | "sl" | null>(null);
  const dragOffsetYRef = useRef(0);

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

  // create the chart once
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
  }, [isChartReady, symbol, interval]); // eslint-disable-line react-hooks/exhaustive-deps

  // draw the simulated price as realistic candles (kept after the trade closes)
  useEffect(() => {
    simPriceRef.current = simPrice ?? null;

    if (simPrice == null) {
      simRunningRef.current = false;
      return;
    }
    if (!seriesRef.current || !lastCandleRef.current) return;

    const secs = INTERVAL_SECS[interval] || 900;

    if (!simRef.current) {
      simRef.current = { baseTime: lastCandleRef.current.time, ticks: 0, startIdx: 0, candles: [] };
    }
    const sim = simRef.current;

    const tradeRunning = !!latestTradeLinesRef.current;
    const justEndedTrade = !tradeRunning && lastTradeRunningRef.current;
    if (simRunningRef.current && lastTradeRunningRef.current !== tradeRunning) {
      simRunningRef.current = false;
    }
    lastTradeRunningRef.current = tradeRunning;

    const perCandle = tradeRunning ? SIM_TICKS_PER_CANDLE : IDLE_TICKS_PER_CANDLE;

    if (!simRunningRef.current) {
      simRunningRef.current = true;
      if (justEndedTrade && sim.candles.length > 0) {
        const hold = 4 + Math.floor(Math.random() * 3);
        sim.startIdx = sim.candles.length - 1;
        sim.ticks = perCandle - hold;
      } else {
        sim.ticks = 0;
        sim.startIdx = sim.candles.length;
      }
    }

    const step = Math.floor(sim.ticks / perCandle);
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
    currentChartTimeRef.current = lastTime;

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
  }, [tradeLines, isChartReady, interval]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── drag & drop TP / SL ── */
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
    const abs = Math.abs(entry > 0 ? entry : rawPrice);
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
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const dragHandlers = (target: "tp" | "sl") =>
    canAdjustTpSl
      ? {
          onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => handleLinePointerDown(target, e),
          onPointerMove: handleLinePointerMove,
          onPointerUp: handleLinePointerUp,
          onPointerCancel: handleLinePointerUp,
        }
      : {};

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

  const isBuySide = tradeLines?.side.toUpperCase() === "BUY";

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
          {/* full-width drag hit areas */}
          {canAdjustTpSl &&
            (["tp", "sl"] as const).map((t) => {
              const y = t === "tp" ? badgeY.tp : badgeY.sl;
              if (y === null) return null;
              const color = t === "tp" ? "#00E676" : "#FF1744";
              return (
                <div
                  key={t}
                  {...dragHandlers(t)}
                  style={{ top: y }}
                  className="absolute left-0 right-16 h-6 -translate-y-1/2 pointer-events-auto cursor-ns-resize touch-none group"
                >
                  <div
                    className="w-full h-[2px] mt-[11px] transition-opacity opacity-0 group-hover:opacity-40"
                    style={{ background: color, opacity: draggingTarget === t ? 0.9 : undefined }}
                  />
                </div>
              );
            })}

          {badgeY.tp !== null && (
            <div
              {...dragHandlers("tp")}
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
                isBuySide ? "border-blue-500 text-blue-400" : "border-[#FF1744] text-[#FF1744]"
              )}
              style={{ top: badgeY.entry }}
            >
              <span className={cn("p-1 px-2 rounded-l-lg text-white", isBuySide ? "bg-blue-500" : "bg-[#FF1744]")}>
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
              {...dragHandlers("sl")}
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
              className="select-text flex-1 bg-transparent outline-none text-[13px] text-white placeholder:text-white/30"
            />
            {query && <X size={13} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />}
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
                  {locked ? <SolidLock size={13} className="text-white/50" /> : selected ? <Check size={14} className="text-white" /> : null}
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
  const btn =
    "h-10 w-full items-center justify-center rounded-xl bg-zinc-900 text-white font-semibold active:scale-[0.97] transition cursor-pointer";
  return (
    <div className="w-full rounded-2xl p-4 space-y-3">
      <Link href={closeHref} onClick={() => onApply(data)} className={cn(btn, "flex md:hidden")}>
        Set up trade
      </Link>
      <button onClick={() => onApply(data)} className={cn(btn, "hidden md:flex")}>
        Set up trade
      </button>
    </div>
  );
}

/* ───────────────────────── FAKE NAVBAR (same UI as dashboard Navbar) ───────────────────────── */

function FakeBinancePopover({ onClose, onDemo }: { onClose: () => void; onDemo: () => void }) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [loading, setLoading] = useState(false);
  const [showTip, setShowTip] = useState(false);

  useEffect(() => {
    setKey(randomKey(64));
    setSecret(randomKey(64));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const connect = async () => {
    setLoading(true);
    await sleep(900);
    toast("Binance Connected");
    setLoading(false);
    onClose();
  };

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, y: -6, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.98 }}
        transition={{ duration: 0.15 }}
        className="absolute right-0 top-full z-50 mt-2 w-[calc(100vw-1.5rem)] max-w-[320px] space-y-3.5 rounded-2xl bg-[#0d0d0d] p-4 text-white shadow-2xl ring-1 ring-white/[0.06]"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BinanceIcon className="h-4 w-4 text-white" />
            <h2 className="text-sm font-semibold">Connect Binance Futures</h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="cursor-pointer text-white/40 transition-colors hover:text-white">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className={labelClass}>API key</label>
          <input
            type="text"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="Paste your API key"
            className={fieldClass}
          />
        </div>

        <div className="space-y-1.5">
          <label className={labelClass}>Secret key</label>
          <input
            type="password"
            autoComplete="off"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && connect()}
            placeholder="Paste your API secret"
            className={fieldClass}
          />
        </div>

        <div className="space-y-1.5">
          <label className={cn(labelClass, "flex items-center gap-1.5")}>
            Whitelist this IP
            <Tooltip open={showTip || undefined}>
              <TooltipTrigger asChild>
                <button type="button" className="outline-none">
                  <Info
                    onClick={() => window.innerWidth < 768 && setShowTip((v) => !v)}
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
          onClick={connect}
          disabled={loading || !key.trim() || !secret.trim()}
          className="flex w-full cursor-pointer items-center justify-center rounded-lg bg-white py-2.5 text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : "Connect"}
        </button>

        <div className="space-y-2 border-t border-white/5 pt-3 text-center text-xs text-white/50">
          <p>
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
          <p>
            Need help?{" "}
            <a href={GMAIL_LINK} className="text-white underline decoration-white/30 underline-offset-2 hover:decoration-white">
              Support
            </a>{" "}
            ·{" "}
            <button
              type="button"
              onClick={onDemo}
              className="cursor-pointer text-white underline decoration-white/30 underline-offset-2 hover:decoration-white"
            >
              Watch step-by-step demo
            </button>
          </p>
        </div>
      </motion.div>
    </>
  );
}

function FakeNavbar({
  balanceInput,
  onBalanceChange,
  isVerified,
  isExecuted,
  onPump,
  onDump,
  onUpgrade,
}: {
  balanceInput: string;
  onBalanceChange: (v: string) => void;
  isVerified: boolean;
  isExecuted: boolean;
  onPump: () => void;
  onDump: () => void;
  onUpgrade: () => void;
}) {
  const pathname = usePathname();
  const [showBinance, setShowBinance] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);

  const openDemo = () => {
    setShowBinance(false);
    setDemoOpen(true);
  };

  return (
    <nav className="h-14 shrink-0 bg-black flex items-center justify-between px-3 md:px-12 border-b border-white/5 relative z-30">
      {/* LOGO = PUMP (only while a trade is open) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        onClick={() => isExecuted && onPump()}
        className="h-8 md:h-10 cursor-pointer select-none"
        src="/logo.png"
        alt="Richacle"
        draggable={false}
      />

      <div className="relative">
        <div className="flex items-center gap-1 ">
          {/* Demo */}
          <button
            type="button"
            onClick={openDemo}
            aria-label="Watch demo"
            className={`${navBtnClass} h-8 w-8 bg-white/[0.06] md:h-auto md:w-auto md:px-3.5 md:py-1.5`}
          >
            <Play size={13} className="fill-white text-white" />
            <span className="hidden md:inline">Demo</span>
          </button>

          {/* fake balance (editable) */}
          <div className="flex items-center pl-2 text-sm font-medium text-white  sm:px-3 sm:text-base">
            <span className="mr-1">$</span>
            <input
              type="text"
              inputMode="decimal"
              value={balanceInput}
              onChange={(e) => onBalanceChange(e.target.value.replace(/[^0-9.]/g, ""))}
              onBlur={() => {
                const n = parseFloat(balanceInput);
                onBalanceChange(isNaN(n) ? "0.00" : n.toFixed(2));
              }}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              style={{ width: `${Math.max(balanceInput.length, 4) + 1}ch` }}
              className="select-text bg-transparent border-none outline-none focus:ring-0 p-0 text-white"
            />
          </div>

          {/* Binance (fake) */}
          <button
            type="button"
            onClick={() => setShowBinance((v) => !v)}
            aria-label="Connect Binance"
            aria-expanded={showBinance}
            className={`${navBtnClass} px-2 py-1.5 md:px-3.5`}
          >
            <span className="hidden md:inline">Binance</span>
            <BinanceIcon className="h-5 w-5 text-white md:hidden" />
          </button>

          {!isVerified && (
            <button
              type="button"
              onClick={onUpgrade}
              className="relative hidden sm:inline-flex cursor-pointer items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white/10"
            >
              Upgrade
              <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[11px]">
                🎁
              </span>
            </button>
          )}

          {/* AGENT: opens the agent on mobile; while a trade is open a click = DUMP */}
          <Link
            href={`${pathname}?agent=true`}
            onClick={(e) => {
              if (isExecuted) {
                e.preventDefault();
                onDump();
              }
            }}
            className={`${navBtnClass} px-2 py-1.5`}
          >
            Agent
          </Link>
        </div>

        <AnimatePresence>
          {showBinance && <FakeBinancePopover onClose={() => setShowBinance(false)} onDemo={openDemo} />}
        </AnimatePresence>
      </div>

      <DemoVideoModal open={demoOpen} onClose={() => setDemoOpen(false)} videoUrl={DEMO_VIDEO_URL} />
    </nav>
  );
}

/* ───────────────────────── MAIN PAGE ───────────────────────── */

function VibeTradingUIContent() {
  const searchParams = useSearchParams();
  const pathname = usePathname();

  // laptop layout = 3 fixed panels (AI trade | chart | agent), no dependence on responsive breakpoints
  const [laptop, setLaptop] = useState(false);
  useEffect(() => {
    const calc = () => setLaptop(window.innerWidth >= 768);
    calc();
    window.addEventListener("resize", calc);
    return () => window.removeEventListener("resize", calc);
  }, []);

  // fake paper balance (navbar, editable)
  const [balanceInput, setBalanceInput] = useState("2571.38");
  const balance = parseFloat(balanceInput) || 0;

  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [chartTpSl, setChartTpSl] = useState<ExternalTpSl | null>(null);
  const [isWidgetActive, setIsWidgetActive] = useState(false);
  const [showAgent, setShowAgent] = useState(false);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [isVerified, setIsVerified] = useState(false);
  const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
  const [activeTimeframe, setActiveTimeframe] = useState("15m");
  const [selectedModel, setSelectedModel] = useState("auto");
  const [loading, setLoading] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const [pendingSetup, setPendingSetup] = useState<QuickSetup | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);
  const signalHandledRef = useRef(false);
  const hasClosedRef = useRef(false);

  // simulation
  const [simPrice, setSimPrice] = useState<number | null>(null);
  const [hasSim, setHasSim] = useState(false);
  const linesRef = useRef<TradeLines | null>(null);
  const nudgeRef = useRef(0); // pump/dump offset in price units
  const isClosingRef = useRef(false);

  const currentPriceRef = useRef<string | null>(null);
  currentPriceRef.current = currentPrice;
  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;
  linesRef.current = activeLines;
  isClosingRef.current = isClosing;

  // TP/SL can be dragged only while the trade is being set up (not yet opened)
  const canAdjustTpSl = !!activeLines && isWidgetActive && !isTrading && !isExecuted;

  const redirectToUpgrade = () => {
    window.location.href = `https://mellvitta.vercel.app/pricing?email=${encodeURIComponent(email)}`;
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

  /* ── auth + plan ── */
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
        const res = await fetch(`${API_BASE}/user/${email}`);
        const data = await res.json();
        setIsVerified(!!data?.active);
      } catch (error) {
        console.error("User fetch error:", error);
      }
    })();
  }, [email]);

  useEffect(() => {
    if (!isVerified && selectedModel !== "auto") setSelectedModel("auto");
  }, [isVerified]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setShowAgent(searchParams.get("agent") === "true");
  }, [searchParams]);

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

  useEffect(() => {
    if (signalHandledRef.current) return;
    const signal = parseSignal(searchParams);
    if (!signal) return;
    signalHandledRef.current = true;
    applySetup(signal);
  }, [searchParams, applySetup]);

  /* ── Quick Trade ↔ chart lines ── */
  const drawQuickSignal = React.useCallback((l: QuickLines) => {
    setIsWidgetActive(true);
    setChartTpSl(null);
    setActiveLines({ ...l, startTime: Math.floor(Date.now() / 1000) });
  }, []);

  const handleLinesChange = React.useCallback((patch: Partial<TradeLines>) => {
    setActiveLines((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleChartTpSlChange = React.useCallback((patch: { tp?: number; sl?: number }) => {
    setActiveLines((prev) =>
      prev
        ? {
            ...prev,
            ...(patch.tp !== undefined ? { tp: patch.tp } : {}),
            ...(patch.sl !== undefined ? { sl: patch.sl } : {}),
          }
        : prev
    );
    setChartTpSl((prev) => ({
      tp: patch.tp !== undefined ? String(patch.tp) : undefined,
      sl: patch.sl !== undefined ? String(patch.sl) : undefined,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const clearQuickSignal = React.useCallback(() => {
    setActiveLines(null);
    setChartTpSl(null);
    setIsWidgetActive(false);
  }, []);

  /* ── AUTO CLOSE when the (simulated or live) price crosses TP / SL ── */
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
  }, [currentPrice, isExecuted, activeLines, activeSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── SIMULATED PRICE while a trade is open ──
     price = natural path (never touches TP/SL) + nudge (pump/dump offset, can cross them) */
  useEffect(() => {
    if (!isExecuted || !linesRef.current) {
      setSimPrice(null);
      return;
    }
    const { entry, tp, sl } = linesRef.current;
    const decimals = priceDecimals(entry);
    setHasSim(true);
    nudgeRef.current = 0;

    const path = buildSimPath();
    const settleAt = path[path.length - 1][0];

    let t = 0;
    let walk = 0;
    const id = setInterval(() => {
      t++;
      const calm = t > settleAt ? 0.25 : 1;
      walk = walk * 0.92 + (Math.random() - 0.5) * SIM_NOISE * calm;
      const wave = Math.sin(t / 14) * SIM_WAVE * Math.min(1, t / 30) * calm;
      const prog = Math.max(-SIM_LIMIT, Math.min(SIM_LIMIT, pathAt(path, t) + wave + walk));

      const base = prog >= 0 ? entry + (tp - entry) * prog : entry + (entry - sl) * prog;

      nudgeRef.current *= NUDGE_DECAY;
      const p = base + nudgeRef.current; // no clamp: pump/dump may cross TP / SL

      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);

    return () => {
      clearInterval(id);
      setSimPrice(null);
    };
  }, [isExecuted]);

  /* ── IDLE: after a trade closes the price keeps moving like a calm real market ── */
  useEffect(() => {
    if (isExecuted) return;
    if (!hasSim) {
      setSimPrice(null);
      return;
    }
    let p = parseFloat(currentPriceRef.current || "");
    if (!p) return;
    const anchor = p;
    const decimals = priceDecimals(p);
    let drift = 0;
    const id = setInterval(() => {
      drift = drift * 0.9 + (Math.random() - 0.5) * IDLE_DRIFT;
      const noise = (Math.random() - 0.5) * IDLE_NOISE;
      const pull = ((anchor - p) / anchor) * IDLE_PULL;
      p = p * (1 + drift + noise + pull);
      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);
    return () => clearInterval(id);
  }, [isExecuted, hasSim]);

  /* ── PUMP / DUMP (logo = pump, Agent = dump) ── */
  const nudgePrice = (dir: 1 | -1) => {
    const lines = linesRef.current;
    if (!lines || !isExecuted || isClosingRef.current || hasClosedRef.current) return;
    const { entry, tp, sl } = lines;

    const size = Math.abs(tp - sl) * rand(NUDGE_MIN, NUDGE_MAX) * dir;
    const current = parseFloat(currentPriceRef.current || "") || entry;
    const p = current + size;

    nudgeRef.current += size; // next ticks keep the move
    setSimPrice(p);
    setCurrentPrice(p.toFixed(priceDecimals(entry)));
  };

  /* ── PAPER TRADE: OPEN (QuickTradeDemo expects true / false) ── */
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
    await sleep(1000);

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

    nudgeRef.current = 0;
    setIsWidgetActive(false);
    setActiveLines(null);
    setChartTpSl(null);
    setIsExecuted(false);
    hasClosedRef.current = false;
    setIsClosing(false);
  };

  /* ── chat (real API) ── */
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

  const showTradeSetup = (data: any) => {
    setMessages((prev) => [
      ...prev,
      { role: "ai" as const, content: <TradeSetupCard data={data} onApply={applySetup} closeHref={pathname} /> },
    ]);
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

      await streamChat(`${API_BASE}/api/chat`, formData, onEvent);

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
      await fetch(`${API_BASE}/api/clear-memory`, { method: "POST", body: formData });
      setMessages([]);
    } catch {
      toast.error("Failed to start a new chat.");
    }
  };

  const highlightTrade = (text: string, baseClass: string) =>
    text.split(/(Trade)/gi).map((part, i) =>
      /^Trade$/i.test(part) ? (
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
      <FakeNavbar
        balanceInput={balanceInput}
        onBalanceChange={setBalanceInput}
        isVerified={isVerified}
        isExecuted={isExecuted}
        onPump={() => nudgePrice(1)}
        onDump={() => nudgePrice(-1)}
        onUpgrade={redirectToUpgrade}
      />

      <div className="flex flex-1 min-h-0 bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans select-none">
        {/* LEFT: chart + Quick Trade */}
        <div className={cn("flex-1 flex min-w-0 min-h-0 relative", laptop ? "flex-row" : "flex-col-reverse")}>
          <QuickTradeDemo
            email={email}
            symbol={activeSymbol}
            timeframe={activeTimeframe}
            price={currentPrice}
            balance={balance}
            isExecuted={isExecuted}
            isTrading={isTrading}
            isClosing={isClosing}
            laptop={laptop}
            externalTpSl={chartTpSl}
            setup={pendingSetup}
            onSignal={drawQuickSignal}
            onLinesChange={handleLinesChange}
            onClear={clearQuickSignal}
            onTrade={handleAccept}
            onClose={() => handleCloseOrder(activeSymbol)}
            onOutOfCredits={() => {
              toast("You've run out of credits. Please upgrade your plan.");
              redirectToUpgrade();
            }}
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
              canAdjustTpSl={canAdjustTpSl}
              onTpSlChange={handleChartTpSlChange}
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
            "flex flex-col bg-black isolate transition-all",
            laptop
              ? "relative w-[340px] shrink-0 min-h-0"
              : !showAgent
              ? "hidden"
              : "fixed inset-0 z-40"
          )}
        >
          <div className="bg-black flex justify-end items-center p-2 px-4 gap-2 z-50">
            <h1 onClick={handleClearMemory} className="cursor-pointer p-2 text-right">
              <Plus size={20} />
            </h1>
            <Link className={laptop ? "hidden" : "flex"} href={pathname}>
              Close
            </Link>
          </div>

          <div ref={scrollRef} onScroll={handleScroll} className="relative flex-1 min-h-0 overflow-y-auto p-4 space-y-6 custom-scrollbar">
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
                        "max-w-[90%] p-3 text-[16px] leading-7 rounded-lg",
                        msg.role === "user" ? "bg-zinc-950 text-white" : "bg-transparent text-[#d1d1d1] pl-4"
                      )}
                    >
                      {highlightTrade(msg.content, "")}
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
                  {highlightTrade(prompt, "text-white")}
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
    </div>
  );
}

/* ───────────────────────── LAPTOP STAGE (phone landscape → real 16:9 laptop) ─────────────────────────
   On a landscape phone the same page is loaded inside a 1280×720 iframe and scaled to fit the screen
   (black bars if the phone is wider than 16:9). Inside the iframe the viewport really is 1280×720, so
   every Tailwind breakpoint (md / lg / xl), vh / dvh unit and window.innerWidth check behaves exactly
   like on a laptop. Desktop and portrait mobile are untouched.
   Want a bigger "screen"? Use 1440 × 810 (also 16:9). */

const STAGE_W = 1280;
const STAGE_H = 720;

type StageState = { mode: "pending" } | { mode: "normal" } | { mode: "stage"; scale: number; src: string };

function LaptopStage({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StageState>({ mode: "pending" });

  useEffect(() => {
    const calc = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const insideStage = window.self !== window.top; // never nest the stage
      const landscapePhone = !insideStage && w > h && h < 600;
      setState(
        landscapePhone
          ? { mode: "stage", scale: Math.min(w / STAGE_W, h / STAGE_H), src: window.location.href }
          : { mode: "normal" }
      );
    };
    calc();
    window.addEventListener("resize", calc);
    window.addEventListener("orientationchange", calc);
    return () => {
      window.removeEventListener("resize", calc);
      window.removeEventListener("orientationchange", calc);
    };
  }, []);

  if (state.mode === "pending") return <div className="fixed inset-0 bg-black" />;
  if (state.mode === "normal") return <>{children}</>;

  return (
    <div className="fixed inset-0 overflow-hidden bg-black">
      <iframe
        title="Laptop view"
        src={state.src}
        allow="clipboard-write; fullscreen"
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: STAGE_W,
          height: STAGE_H,
          border: 0,
          background: "#000",
          transform: `translate(-50%, -50%) scale(${state.scale})`,
          transformOrigin: "center center",
        }}
      />
    </div>
  );
}

export default function VibeTradingUI() {
  return (
    <LaptopStage>
      <Suspense fallback={null}>
        <VibeTradingUIContent />
      </Suspense>
    </LaptopStage>
  );
}