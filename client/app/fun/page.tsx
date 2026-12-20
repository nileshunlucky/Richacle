
"use client";

import React, { useState, useEffect, useRef, useCallback, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import QuickTradeDemo, { type QuickLines, type QuickSetup } from "@/components/QuickTradeDemo";
import DemoVideoModal, { DEMO_VIDEO_URL } from "@/components/DemoVideoModal";
import { Info, X, Search, Copy, Loader2, Play, Trash2, Flame, TrendingUp, TrendingDown } from "lucide-react";
import { toast } from "sonner";
import * as LightweightCharts from "lightweight-charts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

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
  "w-full rounded-lg bg-white/[0.04] border border-white/[0.08] px-3 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/25 focus:border-white/20 focus:bg-white/[0.07]";
const labelClass = "px-1 text-[11px] uppercase tracking-wider text-white/40";
const navBtnClass =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white select-none";

const BinanceIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z" />
  </svg>
);

const INTERVAL_SECS: Record<string, number> = {
  "30s": 30,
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
const NUDGE_MIN = 0.04;
const NUDGE_MAX = 0.09;
const NUDGE_DECAY = 0.985;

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

interface GameEvent {
  id: number;
  kind: "opportunity" | "open" | "milestone";
  price: number;
  side: string;
  symbol: string;
  leverage?: number;
  progress?: number;
}

interface WinEvent {
  id: number;
  pnl: number;
  roi: number;
  tp: boolean;
  symbol: string;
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

interface CoinItem {
  symbol: string;
  base: string;
  price: number;
  change: number;
  volume: number;
}

interface Candle {
  time: LightweightCharts.UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface AdvancedChartProps {
  tradeLines: TradeLines | null;
  onPriceUpdate: (price: string) => void;
  symbol?: string;
  onSymbolChange?: (s: string) => void;
  symbolLocked?: boolean;
  onIntervalChange?: (interval: string) => void;
  simPrice?: number | null;
  onClose?: () => void;
  onRemoveTrade?: () => void;
  canClose?: boolean;
  isExecuted?: boolean;
  canAdjustTpSl?: boolean;
  onTpSlChange?: (patch: { tp?: number; sl?: number }) => void;
  popEvent?: GameEvent | null;
}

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

/* ---------------- coin logo + symbol picker ---------------- */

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
        className={cn(
          "flex h-8 items-center gap-2 rounded-lg border border-white/10 px-2.5 text-[13px] font-semibold text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
          open ? "bg-[#151518]" : "bg-[#0a0a0c]/90 backdrop-blur-md hover:bg-[#141418]"
        )}
      >
        <CoinLogo key={symbol} base={symbol.split("/")[0]} size={18} />
        <span>{symbol}</span>
      </button>

      {open && (
        <div className="absolute top-full left-0 mt-1.5 w-64 bg-[#08080a] border border-white/10 rounded-xl shadow-[0_18px_50px_rgba(0,0,0,0.95)] overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-3 border-b border-white/[0.06]">
            <Search size={14} className="text-white/40 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search coin"
              className="select-text flex-1 bg-transparent text-sm outline-none text-white placeholder:text-white/30"
            />
            {query && (
              <X size={13} onClick={() => setQuery("")} className="text-white/40 hover:text-white cursor-pointer" />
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
                  "w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.05] transition-colors cursor-pointer",
                  c.symbol === symbol && "bg-white/[0.07]"
                )}
              >
                <div className="flex items-center gap-2.5">
                  <CoinLogo key={c.base} base={c.base} size={24} />
                  <div className="flex flex-col">
                    <span className="text-xs font-semibold text-white">{c.base}</span>
                    <span className="text-[10px] text-white/35">USDT Perp</span>
                  </div>
                </div>
                <div className="flex flex-col items-end tabular-nums">
                  <span className="text-xs font-medium text-white">{fmtPrice(c.price)}</span>
                  <span className={cn("text-[10px] font-semibold", c.change >= 0 ? "text-[#00e701]" : "text-[#ff3b5c]")}>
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

/* =====================================================================
   TRADE BOX  (long / short position drawn on a canvas, draggable TP / SL)
   ===================================================================== */

interface Pt {
  t: number; // unix seconds (can be in the future)
  p: number; // price
}

type XY = { x: number; y: number };

interface TradeBoxModel {
  long: boolean;
  pts: Pt[]; // [entry, take profit, stop loss]
  editable: boolean;
  qty: string;
  tpPnl: number;
  slPnl: number;
  pnl: number | null;
  executed: boolean;
  canClose: boolean;
}

interface TradeBoxInput {
  side: string;
  entry: number;
  tp: number;
  sl: number;
  t0: number;
  t1: number;
  editable: boolean;
  qty: string;
  tpPnl: number;
  slPnl: number;
  pnl: number | null;
  executed: boolean;
  canClose: boolean;
}

const BOX_FONT = '600 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

const fmtP = (p: number) => {
  const a = Math.abs(p);
  const d = a >= 100 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.1 ? 5 : a >= 0.01 ? 6 : 7;
  return p.toFixed(d);
};

interface TradeBoxDeps {
  chartRef: React.MutableRefObject<LightweightCharts.IChartApi | null>;
  seriesRef: React.MutableRefObject<LightweightCharts.ISeriesApi<"Candlestick"> | null>;
  candlesRef: React.MutableRefObject<Candle[]>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  secsRef: React.MutableRefObject<number>;
  ready: boolean;
  onEdit?: (patch: { tp?: number; sl?: number }) => void;
  onRemove?: () => void;
  onClose?: () => void;
}

function useTradeBox({
  chartRef,
  seriesRef,
  candlesRef,
  containerRef,
  canvasRef,
  secsRef,
  ready,
  onEdit,
  onRemove,
  onClose,
}: TradeBoxDeps) {
  const [, force] = useState(0);
  const boxRef = useRef<TradeBoxModel | null>(null);
  const selectedRef = useRef(false);
  const dirtyRef = useRef(true);
  const cbRef = useRef({ onEdit, onRemove, onClose });
  cbRef.current = { onEdit, onRemove, onClose };

  const bump = useCallback(() => {
    dirtyRef.current = true;
    force((n) => n + 1);
  }, []);

  const setTrade = useCallback(
    (inp: TradeBoxInput | null) => {
      const prev = boxRef.current;
      if (!inp) {
        if (prev) {
          boxRef.current = null;
          selectedRef.current = false;
          bump();
        }
        return;
      }
      const next: TradeBoxModel = {
        long: inp.side.toUpperCase() === "BUY",
        pts: [
          { t: inp.t0, p: inp.entry },
          { t: inp.t1, p: inp.tp },
          { t: inp.t1, p: inp.sl },
        ],
        editable: inp.editable,
        qty: inp.qty,
        tpPnl: inp.tpPnl,
        slPnl: inp.slPnl,
        pnl: inp.pnl,
        executed: inp.executed,
        canClose: inp.canClose,
      };
      boxRef.current = next;
      const structural =
        !prev ||
        prev.long !== next.long ||
        prev.editable !== next.editable ||
        prev.executed !== next.executed ||
        prev.canClose !== next.canClose;
      if (structural) bump();
      else dirtyRef.current = true;
    },
    [bump]
  );

  const removeTrade = useCallback(() => {
    const b = boxRef.current;
    if (!b || b.executed) return; // an open position is closed, not removed
    boxRef.current = null;
    selectedRef.current = false;
    cbRef.current.onRemove?.();
    bump();
  }, [bump]);

  const closeTrade = useCallback(() => cbRef.current.onClose?.(), []);

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!ready || !chart || !series || !container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    container.style.touchAction = "none";

    let drag: { handle: number; moved: boolean; sx: number; sy: number } | null = null;
    let swallow = false;

    const rel = (e: { clientX: number; clientY: number }) => {
      const r = container.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const dims = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      const psw: number = (chart.priceScale("right") as any).width?.() ?? 56;
      const th: number = (chart.timeScale() as any).height?.() ?? 26;
      return { w, h, plotW: w - psw, plotH: h - th };
    };

    const toScreen = (pt: Pt): XY | null => {
      const c = candlesRef.current;
      if (!c.length) return null;
      const lg = (pt.t - c[0].time) / secsRef.current;
      const x = chart.timeScale().logicalToCoordinate(lg as LightweightCharts.Logical);
      const y = series.priceToCoordinate(pt.p);
      if (x == null || y == null) return null;
      return { x: x as number, y: y as number };
    };

    const screenPts = (b: TradeBoxModel): XY[] | null => {
      const S: XY[] = [];
      for (const p of b.pts) {
        const s = toScreen(p);
        if (!s) return null;
        S.push(s);
      }
      return S;
    };

    // only TP / SL move (price only); the entry is the market price
    const moveHandle = (b: TradeBoxModel, idx: number, raw: number) => {
      const entry = b.pts[0].p;
      const abs = Math.abs(entry);
      const decimals =
        abs >= 100 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.1 ? 4 : abs >= 0.01 ? 5 : abs >= 0.001 ? 6 : abs >= 0.0001 ? 7 : 8;
      const minStep = Math.pow(10, -decimals);
      let next = raw;
      if (idx === 1) next = b.long ? Math.max(entry + minStep, raw) : Math.min(entry - minStep, raw);
      else next = b.long ? Math.min(entry - minStep, raw) : Math.max(entry + minStep, raw);
      next = Math.max(minStep, Number(next.toFixed(decimals)));
      b.pts[idx] = { ...b.pts[idx], p: next };
      cbRef.current.onEdit?.(idx === 1 ? { tp: next } : { sl: next });
    };

    /* hit test: 1 / 2 = TP / SL handle, 0 = box body */
    const hitTest = (x: number, y: number): number | null => {
      const b = boxRef.current;
      if (!b) return null;
      const S = screenPts(b);
      if (!S) return null;
      if (selectedRef.current && b.editable) {
        for (const idx of [1, 2]) {
          if (Math.hypot(x - S[idx].x, y - S[idx].y) <= 10) return idx;
        }
      }
      const ys = [S[0].y, S[1].y, S[2].y];
      const inside =
        x >= Math.min(S[0].x, S[1].x) &&
        x <= Math.max(S[0].x, S[1].x) &&
        y >= Math.min(...ys) &&
        y <= Math.max(...ys);
      return inside ? 0 : null;
    };

    /* ---- rendering ---- */

    const rr = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };

    const pill = (text: string, x: number, y: number, bg: string, fg = "#fff", align: "left" | "center" | "right" = "left") => {
      ctx.font = BOX_FONT;
      const pad = 7;
      const bw = ctx.measureText(text).width + pad * 2;
      const bh = 20;
      const bx = align === "left" ? x : align === "center" ? x - bw / 2 : x - bw;
      ctx.fillStyle = bg;
      rr(bx, y - bh / 2, bw, bh, 6);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(text, bx + pad, y + 0.5);
    };

    const line = (a: XY, b: XY) => {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };

    const draw = () => {
      const { w, h, plotW, plotH } = dims();
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const b = boxRef.current;
      if (!b) return;
      const S = screenPts(b);
      if (!S) return;

      const [e, t, s] = S;
      const xl = Math.min(e.x, t.x);
      const wd = Math.abs(t.x - e.x);
      const en = b.pts[0].p;
      const tpP = b.pts[1].p;
      const slP = b.pts[2].p;
      const reward = Math.abs(tpP - en);
      const risk = Math.abs(en - slP);
      const ratio = risk > 0 ? reward / risk : 0;
      const pct = (p: number) => `${p >= en ? "+" : ""}${(((p - en) / en) * 100).toFixed(2)}%`;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      ctx.setLineDash([]);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // gradient TP / SL zones
      const tpGrad = ctx.createLinearGradient(0, t.y, 0, e.y);
      tpGrad.addColorStop(0, "rgba(0, 231, 1, 0.22)");
      tpGrad.addColorStop(1, "rgba(0, 231, 1, 0.04)");
      ctx.fillStyle = tpGrad;
      ctx.fillRect(xl, Math.min(e.y, t.y), wd, Math.abs(t.y - e.y));

      const slGrad = ctx.createLinearGradient(0, e.y, 0, s.y);
      slGrad.addColorStop(0, "rgba(255, 42, 85, 0.04)");
      slGrad.addColorStop(1, "rgba(255, 42, 85, 0.24)");
      ctx.fillStyle = slGrad;
      ctx.fillRect(xl, Math.min(e.y, s.y), wd, Math.abs(s.y - e.y));

      ctx.lineWidth = 1.5;
      ctx.shadowBlur = 8;
      ctx.shadowColor = "rgba(0, 231, 1, 0.7)";
      ctx.strokeStyle = "#00e701";
      line({ x: xl, y: t.y }, { x: xl + wd, y: t.y });

      ctx.shadowColor = "rgba(255, 42, 85, 0.7)";
      ctx.strokeStyle = "#ff3b5c";
      line({ x: xl, y: s.y }, { x: xl + wd, y: s.y });

      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      line({ x: xl, y: e.y }, { x: xl + wd, y: e.y });

      if (selectedRef.current && !(drag && drag.moved)) {
        const mx = xl + wd / 2;
        const usd = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} USD`;
        const sideName = b.long ? "Long" : "Short";
        pill(`Target ${fmtP(tpP)} (${pct(tpP)})  ${usd(b.tpPnl)}`, mx, t.y + (t.y < e.y ? 14 : -14), "rgba(0,231,1,0.92)", "#000", "center");
        pill(`Stop ${fmtP(slP)} (${pct(slP)})  ${usd(b.slPnl)}`, mx, s.y + (s.y < e.y ? 14 : -14), "rgba(255,42,85,0.92)", "#fff", "center");
        pill(
          `${sideName}  ${b.qty}  R:R ${ratio.toFixed(2)}${b.executed && b.pnl != null ? `  ${usd(b.pnl)}` : ""}`,
          mx,
          e.y,
          "#141418",
          "#fff",
          "center"
        );
      }
      ctx.restore();

      // drag handles (TP / SL)
      if (selectedRef.current && b.editable) {
        for (const idx of [1, 2]) {
          ctx.beginPath();
          ctx.arc(S[idx].x, S[idx].y, 5, 0, Math.PI * 2);
          ctx.fillStyle = "#0a0a0c";
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = idx === 1 ? "#00e701" : "#ff3b5c";
          ctx.setLineDash([]);
          ctx.stroke();
        }
      }
    };

    /* ---- pointer / keyboard ---- */

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const { x, y } = rel(e);
      const { plotW, plotH } = dims();
      if (x > plotW || y > plotH) return; // axes belong to the chart

      const hit = hitTest(x, y);
      if (hit == null) {
        if (selectedRef.current) {
          selectedRef.current = false;
          bump();
        }
        return;
      }
      swallow = true;
      e.preventDefault();
      e.stopPropagation();
      if (!selectedRef.current) {
        selectedRef.current = true;
        bump();
      }
      const b = boxRef.current;
      if (b && b.editable && hit > 0) drag = { handle: hit, moved: false, sx: x, sy: y };
      dirtyRef.current = true;
    };

    const swallowLegacy = (e: Event) => {
      if (swallow) e.stopPropagation();
    };

    const onMove = (e: PointerEvent) => {
      const { x, y } = rel(e);
      if (drag) {
        const b = boxRef.current;
        if (!b) return;
        if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < 3) return;
        const price = series.coordinateToPrice(y) as number | null;
        if (price == null) return;
        drag.moved = true;
        moveHandle(b, drag.handle, price);
        dirtyRef.current = true;
        return;
      }
      const inside = container.contains(e.target as Node);
      container.classList.toggle("dt-hover", inside && hitTest(x, y) != null);
    };

    const onUp = () => {
      swallow = false;
      drag = null;
      dirtyRef.current = true;
    };

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.tagName === "INPUT" || el?.tagName === "TEXTAREA" || el?.isContentEditable) return;
      if (e.key === "Escape" && selectedRef.current) {
        selectedRef.current = false;
        bump();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedRef.current) {
        e.preventDefault();
        removeTrade();
      }
    };

    container.addEventListener("pointerdown", onDown, true);
    container.addEventListener("mousedown", swallowLegacy, true);
    container.addEventListener("touchstart", swallowLegacy, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);

    /* ---- render loop (redraws only when something changed) ---- */

    let raf = 0;
    let lastSig = "";
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const w = container.clientWidth;
      const h = container.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        dirtyRef.current = true;
      }
      const lr = chart.timeScale().getVisibleLogicalRange();
      const c = candlesRef.current;
      const sig = [
        lr?.from,
        lr?.to,
        series.coordinateToPrice(0),
        series.coordinateToPrice(h),
        w,
        h,
        secsRef.current,
        c[0]?.time,
        c.length,
      ].join("|");
      if (sig !== lastSig || dirtyRef.current) {
        lastSig = sig;
        dirtyRef.current = false;
        draw();
      }
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      container.removeEventListener("pointerdown", onDown, true);
      container.removeEventListener("mousedown", swallowLegacy, true);
      container.removeEventListener("touchstart", swallowLegacy, { capture: true });
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  return {
    selected: selectedRef.current ? boxRef.current : null,
    setTrade,
    removeTrade,
    closeTrade,
  };
}

const boxDock =
  "absolute z-20 inset-x-0 mx-auto w-fit bottom-10 md:inset-x-auto md:mx-0 md:right-16 md:top-3 md:bottom-auto max-w-[calc(100%-1rem)] rounded-xl bg-[#0a0a0c]/95 backdrop-blur-md border border-white/10 shadow-2xl";

const TradeBoxBar = memo(function TradeBoxBar({
  box,
  onClose,
  onRemove,
}: {
  box: TradeBoxModel | null;
  onClose: () => void;
  onRemove: () => void;
}) {
  if (!box) return null;
  return (
    <div className={cn(boxDock, "flex items-center gap-1 p-1.5 overflow-x-auto")}>
      <span className="px-2 shrink-0 text-[11px] font-semibold text-white/50 whitespace-nowrap">
        Bet Position ·{" "}
        <span className={box.long ? "text-[#00e701]" : "text-[#ff3b5c]"}>{box.long ? "Long" : "Short"}</span>
      </span>
      <div className="shrink-0 w-px h-5 bg-white/10 mx-1" />
      {box.executed ? (
        <button
          onClick={onClose}
          disabled={!box.canClose}
          className="px-3 h-8 shrink-0 rounded-lg text-[12px] font-bold text-white bg-[#ff3b5c]/15 border border-[#ff3b5c]/30 hover:bg-[#ff3b5c] hover:text-white transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Cash Out
        </button>
      ) : (
        <>
          {box.editable && (
            <span className="px-2 shrink-0 text-[11px] text-white/40 whitespace-nowrap hidden sm:inline">
              Drag target or stop to adjust
            </span>
          )}
          <button
            title="Remove (Del)"
            aria-label="Remove trade box"
            onClick={onRemove}
            className="flex items-center justify-center w-8 h-8 shrink-0 rounded-lg text-white/60 hover:text-[#ff3b5c] hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Trash2 size={15} />
          </button>
        </>
      )}
    </div>
  );
});

/* ───────────────────────── GAME FX (lux lifestyle · Stake-style palette) ───────────────────────── */

const LUX = {
  lambo: "/lamborgini.jpg",
  rolex: "/rolex.png",
  champagne: "/champagne.png",
  girls: ["/girl-1.png", "/girl-2.png"],
};

const GOLD_FILL = "bg-gradient-to-b from-[#ffe58f] via-[#f5c542] to-[#d99a1c] text-[#281900]";

const LuxImg = memo(function LuxImg({
  src,
  emoji,
  className,
  emojiClass,
}: {
  src: string;
  emoji?: string;
  className?: string;
  emojiClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return emoji ? <span className={cn("select-none leading-none", emojiClass)}>{emoji}</span> : null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      draggable={false}
      onError={() => setFailed(true)}
      className={cn("select-none object-contain", className)}
    />
  );
});

/* ---- particles: champagne fountain + confetti burst ---- */

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  drag: number;
  age: number;
  max: number;
  size: number;
  color: string;
  shape: 0 | 1 | 2; // 0 confetti, 1 bubble, 2 sparkle
  rot: number;
  vr: number;
};

const FX_COLORS = ["#FFF3B0", "#FFE08A", "#F5C542", "#E0A526", "#FFFFFF", "#00E701"];

const ParticleCanvas = memo(function ParticleCanvas({
  mode,
  seq,
  origins = [[0.5, 0.5]],
  stagger = 200,
}: {
  mode: "burst" | "fountain";
  seq: number;
  origins?: [number, number][];
  stagger?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!seq) return;
    const canvas = ref.current;
    const parent = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !parent || !ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = parent.clientWidth;
    const H = parent.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const sc = Math.max(0.55, Math.min(1.2, Math.min(W, H) / 640));

    const ps: Particle[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const pick = () => FX_COLORS[Math.floor(Math.random() * FX_COLORS.length)];
    const startedAt = performance.now();
    const endAt = startedAt + stagger * origins.length + 3400;
    let emitUntil = 0;
    let raf = 0;
    let last = startedAt;

    const burst = (ox: number, oy: number) => {
      for (let i = 0; i < 110; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.6;
        const sp = rand(4, 13) * sc;
        const r = Math.random();
        ps.push({
          x: ox,
          y: oy,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          g: 0.22 * sc,
          drag: 0.985,
          age: 0,
          max: rand(75, 145),
          size: rand(2.5, 6) * sc,
          color: pick(),
          shape: r < 0.5 ? 0 : r < 0.8 ? 1 : 2,
          rot: rand(0, 6.28),
          vr: rand(-0.28, 0.28),
        });
      }
    };

    const spray = (ox: number, oy: number) => {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 0.55;
      const sp = rand(8, 14) * sc;
      ps.push({
        x: ox,
        y: oy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        g: 0.3 * sc,
        drag: 0.988,
        age: 0,
        max: rand(50, 100),
        size: rand(1.6, 4) * sc,
        color: pick(),
        shape: Math.random() < 0.6 ? 1 : 2,
        rot: rand(0, 6.28),
        vr: rand(-0.2, 0.2),
      });
    };

    origins.forEach(([ox, oy], i) => {
      timers.push(
        setTimeout(() => {
          if (mode === "burst") burst(ox * W, oy * H);
          else emitUntil = performance.now() + 1400;
        }, i * stagger)
      );
    });

    const loop = (now: number) => {
      const dt = Math.min(2.5, (now - last) / 16.667);
      last = now;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      if (mode === "fountain" && now < emitUntil) {
        const [ox, oy] = origins[0];
        for (let i = 0; i < 3; i++) spray(ox * W, oy * H);
      }

      for (let i = ps.length - 1; i >= 0; i--) {
        const q = ps[i];
        q.age += dt;
        if (q.age >= q.max) {
          ps.splice(i, 1);
          continue;
        }
        const d = Math.pow(q.drag, dt);
        q.vx *= d;
        q.vy = q.vy * d + q.g * dt;
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        q.rot += q.vr * dt;

        ctx.globalAlpha = Math.min(1, (1 - q.age / q.max) * 1.6);
        ctx.fillStyle = q.color;
        if (q.shape === 0) {
          ctx.save();
          ctx.translate(q.x, q.y);
          ctx.rotate(q.rot);
          ctx.fillRect(-q.size, -q.size / 2, q.size * 2, q.size);
          ctx.restore();
        } else if (q.shape === 1) {
          ctx.beginPath();
          ctx.arc(q.x, q.y, q.size * 0.7, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const z = q.size * 1.8;
          ctx.save();
          ctx.translate(q.x, q.y);
          ctx.rotate(q.rot);
          ctx.beginPath();
          ctx.moveTo(0, -z);
          ctx.quadraticCurveTo(0, 0, z, 0);
          ctx.quadraticCurveTo(0, 0, 0, z);
          ctx.quadraticCurveTo(0, 0, -z, 0);
          ctx.quadraticCurveTo(0, 0, 0, -z);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;

      if (now < endAt) raf = requestAnimationFrame(loop);
      else ctx.clearRect(0, 0, W, H);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      ctx.clearRect(0, 0, W, H);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);

  return <canvas ref={ref} className="pointer-events-none absolute inset-0 h-full w-full" />;
});

/* ---- simple black timeframe dropdown ---- */

const TimeframeSelect = memo(function TimeframeSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("touchstart", outside, { passive: true });
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("touchstart", outside);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative pointer-events-auto">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          "flex h-8 min-w-[44px] items-center justify-center rounded-lg border border-white/10 px-2.5 text-[12px] font-bold text-white transition-colors cursor-pointer",
          open ? "bg-[#151518]" : "bg-[#0a0a0c]/90 backdrop-blur-md hover:bg-[#141418]"
        )}
      >
        {value}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="absolute left-0 top-full z-50 mt-1.5 w-24 overflow-hidden rounded-xl bg-[#08080a] border border-white/10 p-1 shadow-[0_18px_50px_rgba(0,0,0,0.95)]"
          >
            {options.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  onChange(tf);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[12px] font-semibold transition-colors cursor-pointer",
                  tf === value ? "bg-white/[0.08] text-[#00e701]" : "text-white/60 hover:bg-white/[0.05] hover:text-white"
                )}
              >
                {tf}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

/* ---- chart-anchored pops (follow the current candle) ---- */

const POP_SIZE: Record<GameEvent["kind"], { w: number; h: number }> = {
  opportunity: { w: 220, h: 128 },
  open: { w: 200, h: 124 },
  milestone: { w: 230, h: 120 },
};

function ChartAnchor({
  chartRef,
  seriesRef,
  candlesRef,
  priceRef,
  width,
  height,
  children,
}: {
  chartRef: React.MutableRefObject<LightweightCharts.IChartApi | null>;
  seriesRef: React.MutableRefObject<LightweightCharts.ISeriesApi<"Candlestick"> | null>;
  candlesRef: React.MutableRefObject<Candle[]>;
  priceRef: React.MutableRefObject<number>;
  width: number;
  height: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = ref.current;
      const chart = chartRef.current;
      const series = seriesRef.current;
      const c = candlesRef.current;
      if (!el || !chart || !series || !c.length || !priceRef.current) return;
      const x = chart.timeScale().logicalToCoordinate((c.length - 1) as LightweightCharts.Logical);
      const y = series.priceToCoordinate(priceRef.current);
      if (x == null || y == null) return;
      const pw = (el.parentElement?.clientWidth ?? 0) - 64;
      const left = Math.max(8, Math.min(x - width / 2, pw - width - 8));
      const top = Math.max(8, (y as number) - height - 20);
      el.style.transform = `translate(${left}px, ${top}px)`;
      el.style.opacity = "1";
    };
    tick();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={ref} className="pointer-events-none absolute left-0 top-0 z-[15] opacity-0" style={{ width, height }}>
      {children}
    </div>
  );
}

function GoldPill({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden whitespace-nowrap rounded-full px-3.5 py-1 text-[10px] font-black uppercase tracking-wider shadow-[0_0_20px_rgba(245,197,66,0.35)]",
        GOLD_FILL
      )}
    >
      {children}
      <motion.span
        aria-hidden
        className="absolute inset-y-0 w-6 -skew-x-12 bg-white/60 blur-[2px]"
        initial={{ left: "-30%" }}
        animate={{ left: "130%" }}
        transition={{ repeat: Infinity, duration: 1.8, ease: "easeInOut", repeatDelay: 0.6 }}
      />
    </div>
  );
}

function PopCard({ ev }: { ev: GameEvent }) {
  const long = ev.side.toUpperCase() === "BUY";
  const sub = (
    <div className="mt-1 rounded-full bg-black/85 border border-white/10 px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white/80">
      <span className={long ? "text-[#00e701]" : "text-[#ff3b5c]"}>{long ? "LONG" : "SHORT"}</span> · {ev.symbol}
      {ev.leverage ? ` · ${ev.leverage}x` : ""}
    </div>
  );

  if (ev.kind === "opportunity") {
    return (
      <div className="relative flex h-full w-full flex-col items-center justify-end">
        <div className="absolute bottom-[34px] h-5 w-40 rounded-full bg-[radial-gradient(closest-side,rgba(245,197,66,0.45),transparent)]" />
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="absolute h-[2px] rounded-full bg-gradient-to-r from-transparent to-[#f5c542]/70"
            style={{ left: 6 + i * 4, bottom: 52 + i * 9, width: 60 - i * 12 }}
            initial={{ opacity: 0, scaleX: 0.2 }}
            animate={{ opacity: [0, 1, 0], scaleX: [0.2, 1, 0.6] }}
            transition={{ duration: 0.9, delay: 0.1 + i * 0.05 }}
          />
        ))}
        <motion.div
          initial={{ x: -220, opacity: 0 }}
          animate={{ x: 0, opacity: 1, y: [0, -3, 0] }}
          exit={{ x: 220, opacity: 0, transition: { duration: 0.35, ease: "easeIn" } }}
          transition={{
            x: { type: "spring", stiffness: 90, damping: 16 },
            opacity: { duration: 0.3 },
            y: { repeat: Infinity, duration: 1.6, ease: "easeInOut", delay: 0.7 },
          }}
        >
          <LuxImg src={LUX.lambo} emoji="🏎️" className="h-12 w-auto rounded-lg" emojiClass="text-5xl" />
        </motion.div>
        <motion.div
          className="mt-1.5 flex flex-col items-center"
          initial={{ opacity: 0, y: 8, scale: 0.85 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6 }}
          transition={{ delay: 0.3, type: "spring", stiffness: 300, damping: 18 }}
        >
          <GoldPill>NEW OPPORTUNITY</GoldPill>
          {sub}
        </motion.div>
      </div>
    );
  }

  if (ev.kind === "open") {
    return (
      <div className="relative flex h-full w-full flex-col items-center justify-end">
        <motion.div
          initial={{ scale: 0.2, rotate: -24, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1, y: [0, -4, 0] }}
          exit={{ scale: 0.6, opacity: 0, transition: { duration: 0.25 } }}
          transition={{
            scale: { type: "spring", stiffness: 260, damping: 14 },
            rotate: { type: "spring", stiffness: 200, damping: 14 },
            y: { repeat: Infinity, duration: 1.8, ease: "easeInOut", delay: 0.6 },
          }}
        >
          <LuxImg src={LUX.rolex} emoji="⌚" className="h-[68px] w-auto drop-shadow-[0_6px_16px_rgba(0,0,0,0.85)]" emojiClass="text-5xl" />
        </motion.div>
        <motion.div
          className="mt-1 flex flex-col items-center"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ delay: 0.2 }}
        >
          <GoldPill>POSITION OPEN</GoldPill>
          {sub}
        </motion.div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-end">
      <div className="pointer-events-none absolute left-1/2 top-1/2 h-[260px] w-[260px] -translate-x-1/2 -translate-y-[68%]">
        <ParticleCanvas mode="fountain" seq={ev.id} origins={[[0.5, 0.6]]} />
      </div>
      <motion.div
        initial={{ y: 24, scale: 0.4, rotate: 16, opacity: 0 }}
        animate={{ y: 0, scale: 1, rotate: -10, opacity: 1 }}
        exit={{ y: 10, opacity: 0, transition: { duration: 0.25 } }}
        transition={{ type: "spring", stiffness: 240, damping: 13 }}
      >
        <LuxImg src={LUX.champagne} emoji="🍾" className="h-14 w-auto drop-shadow-[0_6px_16px_rgba(0,0,0,0.85)]" emojiClass="text-5xl" />
      </motion.div>
      <motion.div
        className="mt-1 flex flex-col items-center"
        initial={{ opacity: 0, y: 8, scale: 0.85 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0 }}
        transition={{ delay: 0.2, type: "spring", stiffness: 300, damping: 18 }}
      >
        <GoldPill>TARGET {ev.progress ?? 75}% REACHED</GoldPill>
        <div className="mt-1.5 h-1.5 w-32 overflow-hidden rounded-full bg-white/15">
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-[#f5c542] to-[#00e701]"
            initial={{ width: "40%" }}
            animate={{ width: `${ev.progress ?? 75}%` }}
            transition={{ duration: 0.8, delay: 0.3 }}
          />
        </div>
      </motion.div>
    </div>
  );
}

/* ---- centered Stake-style luxury win screen ---- */

function CountUp({ to, ms = 1200 }: { to: number; ms?: number }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    setV(0);
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 4);
      setV(to * eased);
      if (k < 1) raf = requestAnimationFrame(tick);
      else setV(to);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms]);
  return <>{v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>;
}

function WinOverlay({ win, onClose }: { win: WinEvent | null; onClose: () => void }) {
  useEffect(() => {
    if (!win) return;
    const id = setTimeout(onClose, 8000);
    return () => clearTimeout(id);
  }, [win, onClose]);

  return (
    <AnimatePresence>
      {win && (
        <motion.div
          key={win.id}
          className="fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-black/85 px-4 backdrop-blur-md"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.25 } }}
          onClick={onClose}
        >
          {/* focused central radial spotlight */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(0,231,1,0.14),rgba(190,14,48,0.12)_34%,transparent_66%)]" />

          {/* centered confetti burst */}
          <ParticleCanvas
            mode="burst"
            seq={win.id}
            origins={[
              [0.5, 0.48],
              [0.36, 0.55],
              [0.64, 0.55],
            ]}
          />

          {/* tight centered luxury showcase */}
          <div
            className="relative z-10 flex w-full max-w-[400px] items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {/* flanking lifestyle girls tightly tucked around the center card */}
            <motion.div
              className="pointer-events-none absolute -left-12 bottom-0 hidden sm:block opacity-85"
              initial={{ x: -30, opacity: 0 }}
              animate={{ x: 0, opacity: 0.85 }}
              transition={{ type: "spring", stiffness: 110, damping: 18, delay: 0.2 }}
            >
              <LuxImg
                src={LUX.girls[0]}
                className="h-[260px] w-auto [mask-image:linear-gradient(to_top,transparent_0%,black_25%)]"
              />
            </motion.div>
            <motion.div
              className="pointer-events-none absolute -right-12 bottom-0 hidden sm:block opacity-85"
              initial={{ x: 30, opacity: 0 }}
              animate={{ x: 0, opacity: 0.85 }}
              transition={{ type: "spring", stiffness: 110, damping: 18, delay: 0.25 }}
            >
              <LuxImg
                src={LUX.girls[1]}
                className="h-[260px] w-auto [mask-image:linear-gradient(to_top,transparent_0%,black_25%)]"
              />
            </motion.div>

            {/* Stake-style dark obsidian VIP Win Card */}
            <motion.div
              initial={{ scale: 0.9, y: 16, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0, transition: { duration: 0.2 } }}
              transition={{ type: "spring", stiffness: 260, damping: 22 }}
              className="relative w-full overflow-hidden rounded-2xl bg-[#09090b] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.95),0_0_50px_rgba(0,231,1,0.14)]"
            >
              {/* top hairline accent */}
              <div className="h-[2px] w-full bg-gradient-to-r from-transparent via-[#00e701] to-transparent" />

              {/* tightly centered luxury banner strip */}
              <div className="relative flex h-24 items-center justify-center overflow-hidden bg-gradient-to-b from-[#141418] to-[#09090b] px-5 pt-3">
                <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_70%,rgba(245,197,66,0.18),transparent_70%)]" />

                {/* champagne left */}
                <motion.div
                  className="pointer-events-none z-10 -mr-2"
                  initial={{ scale: 0.5, rotate: 20, opacity: 0 }}
                  animate={{ scale: 1, rotate: -10, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 220, damping: 14, delay: 0.25 }}
                >
                  <LuxImg src={LUX.champagne} emoji="🍾" className="h-14 w-auto drop-shadow-[0_6px_14px_rgba(0,0,0,0.85)]" emojiClass="text-4xl" />
                </motion.div>

                {/* lambo center */}
                <motion.div
                  className="pointer-events-none z-20"
                  initial={{ x: -50, scale: 0.9, opacity: 0 }}
                  animate={{ x: 0, scale: 1, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 120, damping: 16, delay: 0.15 }}
                >
                  <LuxImg
                    src={LUX.lambo}
                    emoji="🏎️"
                    className="h-16 w-auto rounded-lg object-cover [mask-image:radial-gradient(ellipse_at_center,black_55%,transparent_100%)]"
                    emojiClass="text-5xl"
                  />
                </motion.div>

                {/* rolex right */}
                <motion.div
                  className="pointer-events-none z-10 -ml-2"
                  initial={{ scale: 0.5, rotate: -20, opacity: 0 }}
                  animate={{ scale: 1, rotate: 6, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 220, damping: 14, delay: 0.3 }}
                >
                  <LuxImg src={LUX.rolex} emoji="⌚" className="h-14 w-auto drop-shadow-[0_6px_14px_rgba(0,0,0,0.85)]" emojiClass="text-4xl" />
                </motion.div>
              </div>

              {/* central payout core */}
              <div className="flex flex-col items-center px-6 pb-6 pt-2 text-center">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[#f5c542]/30 bg-[#f5c542]/10 px-3 py-1 text-[10px] font-extrabold uppercase tracking-[0.22em] text-[#f5c542]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701]" />
                  {win.tp ? "TAKE PROFIT HIT" : "BIG WIN"}
                </div>

                {/* bold clean count-up from 0 to TP / PnL amount */}
                <div className="mt-3 flex items-baseline justify-center gap-1 tabular-nums">
                  <span className="text-3xl font-black text-[#00e701] sm:text-4xl">+$</span>
                  <span className="text-5xl font-black tracking-tight text-white sm:text-[56px] leading-none drop-shadow-[0_0_24px_rgba(0,231,1,0.22)]">
                    <CountUp to={win.pnl} />
                  </span>
                </div>

                <div className="mt-1 text-[11px] font-medium uppercase tracking-widest text-white/40">
                  Realized PnL · USD
                </div>

                {/* clean single-row Stake-style stats */}
                <div className="mt-5 grid w-full grid-cols-2 gap-2 rounded-xl bg-black/70 border border-white/[0.06] p-2.5">
                  <div className="flex flex-col items-center rounded-lg bg-white/[0.02] py-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Multiplier ROI</span>
                    <span className="mt-0.5 text-sm font-extrabold tabular-nums text-[#00e701]">
                      +{win.roi.toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex flex-col items-center rounded-lg bg-white/[0.02] py-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/40">Market</span>
                    <span className="mt-0.5 text-sm font-extrabold text-white">{win.symbol}</span>
                  </div>
                </div>

                <motion.button
                  type="button"
                  onClick={onClose}
                  whileHover={{ scale: 1.015 }}
                  whileTap={{ scale: 0.98 }}
                  className="mt-4 w-full cursor-pointer rounded-xl bg-[#00e701] py-3 text-sm font-extrabold uppercase tracking-wider text-black shadow-[0_0_24px_rgba(0,231,1,0.3)] transition-colors hover:bg-[#1aff1c]"
                >
                  Collect Payout
                </motion.button>
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ───────────────────────── CHART ───────────────────────── */

const AdvancedChart = memo(function AdvancedChart({
  tradeLines,
  onPriceUpdate,
  symbol = "BTC/USDT",
  onSymbolChange,
  symbolLocked,
  onIntervalChange,
  simPrice,
  onClose,
  onRemoveTrade,
  canClose,
  isExecuted = false,
  canAdjustTpSl = false,
  onTpSlChange,
  popEvent = null,
}: AdvancedChartProps) {
  const chartInstance = useRef<LightweightCharts.IChartApi | null>(null);
  const seriesRef = useRef<LightweightCharts.ISeriesApi<"Candlestick"> | null>(null);
  const latestTradeLinesRef = useRef<TradeLines | null>(tradeLines);
  latestTradeLinesRef.current = tradeLines;

  // candles currently on screen (real history + live candle + simulated candles), without the empty future bars
  const candlesRef = useRef<Candle[]>([]);
  const lastCandleRef = useRef<Candle | null>(null);
  const simPriceRef = useRef<number | null>(null);
  const simRef = useRef<{
    baseTime: number;
    ticks: number;
    startIdx: number;
    candles: Candle[];
    avgVol: number;
  } | null>(null);
  const simRunningRef = useRef(false);
  const lastTradeRunningRef = useRef(false);
  const candleCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);

  const container = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [interval, setInterval] = useState("30s");
  const [isChartReady, setIsChartReady] = useState(false);
  const [futureCandlesBox] = useState(30);
  const [livePrice, setLivePrice] = useState<number | null>(null);

  const timeframes = ["30s", "1m", "5m", "15m", "1h", "4h", "1d"];

  const secsRef = useRef(INTERVAL_SECS[interval] || 900);
  secsRef.current = INTERVAL_SECS[interval] || 900;

  const box = useTradeBox({
    chartRef: chartInstance,
    seriesRef,
    candlesRef,
    containerRef: container,
    canvasRef,
    secsRef,
    ready: isChartReady,
    onEdit: onTpSlChange,
    onRemove: onRemoveTrade,
    onClose,
  });
  const { setTrade } = box;

  // game pops (new opportunity / position open / target reached) anchored to the current candle
  const [pop, setPop] = useState<GameEvent | null>(null);
  const popPriceRef = useRef(0);
  popPriceRef.current = livePrice ?? pop?.price ?? 0;
  useEffect(() => {
    if (!popEvent) {
      setPop(null);
      return;
    }
    setPop(popEvent);
    const ms = popEvent.kind === "opportunity" ? 4800 : popEvent.kind === "open" ? 3400 : 4200;
    const id = setTimeout(() => setPop(null), ms);
    return () => clearTimeout(id);
  }, [popEvent]);

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]); // eslint-disable-line react-hooks/exhaustive-deps

  // zoom on the most recent candles, and keep the newest candle in view as the chart moves
  const showRecent = (n: number) => {
    chartInstance.current?.timeScale().setVisibleLogicalRange({ from: n - 80, to: n + 16 });
  };
  const keepInView = (lastIdx: number) => {
    const ts = chartInstance.current?.timeScale();
    const r = ts?.getVisibleLogicalRange();
    if (!ts || !r) return;
    const gap = r.to - lastIdx;
    if (gap < 4) {
      const shift = 16 - gap;
      ts.setVisibleLogicalRange({ from: r.from + shift, to: r.to + shift });
    }
  };

  // create the chart once (transparent background so the U-shaped dark red gradient shines behind the glowing candles)
  useEffect(() => {
    if (!container.current) return;

    const chart = LightweightCharts.createChart(container.current, {
      layout: { background: { color: "transparent" }, textColor: "#8E8E98" },
      grid: { vertLines: { color: "rgba(255,255,255,0.025)" }, horzLines: { color: "rgba(255,255,255,0.025)" } },
      width: container.current.clientWidth,
      height: container.current.clientHeight,
      timeScale: { timeVisible: true, secondsVisible: true, borderVisible: false, rightOffset: 6 },
      rightPriceScale: { borderVisible: false },
    });

    // Native candles kept invisible while auto-scale, price coordinates, crosshair, and pan/zoom stay 100% native
    const candleSeries = chart.addCandlestickSeries({
      upColor: "rgba(0,0,0,0)",
      downColor: "rgba(0,0,0,0)",
      borderVisible: false,
      wickUpColor: "rgba(0,0,0,0)",
      wickDownColor: "rgba(0,0,0,0)",
      lastValueVisible: false,
      priceLineVisible: false,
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
      seriesRef.current = null;
    };
  }, []);

  // Custom 60fps green & red glow dark-gradient candles + live price line/pill
  useEffect(() => {
    const chart = chartInstance.current;
    const series = seriesRef.current;
    const cont = container.current;
    const cCanvas = candleCanvasRef.current;
    if (!isChartReady || !chart || !series || !cont || !cCanvas) return;
    const ctx = cCanvas.getContext("2d");
    if (!ctx) return;

    const roundBox = (x: number, y: number, w: number, h: number, r: number) => {
      if (r <= 0.5 || w < 4 || h < 4) {
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        return;
      }
      const cr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + cr, y);
      ctx.arcTo(x + w, y, x + w, y + h, cr);
      ctx.arcTo(x + w, y + h, x, y + h, cr);
      ctx.arcTo(x, y + h, x, y, cr);
      ctx.arcTo(x, y, x + w, y, cr);
      ctx.closePath();
    };

    const drawCandles = () => {
      const w = cont.clientWidth;
      const h = cont.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const c = candlesRef.current;
      if (!c.length) return;

      const psw: number = (chart.priceScale("right") as any).width?.() ?? 56;
      const th: number = (chart.timeScale() as any).height?.() ?? 26;
      const plotW = Math.max(0, w - psw);
      const plotH = Math.max(0, h - th);
      const lr = chart.timeScale().getVisibleLogicalRange();
      if (!lr) return;

      const fromIdx = Math.max(0, Math.floor(lr.from) - 1);
      const toIdx = Math.min(c.length - 1, Math.ceil(lr.to) + 1);
      if (toIdx < fromIdx) return;

      // Determine bar spacing dynamically from adjacent logical coordinates
      let dx = 8;
      for (let i = fromIdx; i < toIdx; i++) {
        const xa = chart.timeScale().logicalToCoordinate(i as LightweightCharts.Logical);
        const xb = chart.timeScale().logicalToCoordinate((i + 1) as LightweightCharts.Logical);
        if (xa != null && xb != null) {
          dx = Math.max(2, Math.abs((xb as number) - (xa as number)));
          break;
        }
      }
      const bw = Math.max(1.5, Math.min(24, dx * 0.68));
      const wickW = Math.max(1, Math.min(2, bw * 0.16));

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();

      for (let i = fromIdx; i <= toIdx; i++) {
        const bar = c[i];
        const x = chart.timeScale().logicalToCoordinate(i as LightweightCharts.Logical);
        const yO = series.priceToCoordinate(bar.open);
        const yH = series.priceToCoordinate(bar.high);
        const yL = series.priceToCoordinate(bar.low);
        const yC = series.priceToCoordinate(bar.close);
        if (x == null || yO == null || yH == null || yL == null || yC == null) continue;

        const cx = x as number;
        const topY = Math.min(yO as number, yC as number);
        const botY = Math.max(yO as number, yC as number);
        const bodyH = Math.max(1.5, botY - topY);
        const isUp = bar.close >= bar.open;
        const isLast = i === c.length - 1;

        // Ambient halo behind the live candle
        if (isLast) {
          const halo = ctx.createRadialGradient(cx, yC as number, 2, cx, yC as number, Math.max(36, bw * 4));
          halo.addColorStop(0, isUp ? "rgba(0, 231, 1, 0.28)" : "rgba(255, 42, 85, 0.30)");
          halo.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(cx, yC as number, Math.max(36, bw * 4), 0, Math.PI * 2);
          ctx.fill();
        }

        // Glowing Wick
        ctx.save();
        ctx.lineWidth = wickW;
        ctx.strokeStyle = isUp ? "rgba(0, 255, 85, 0.72)" : "rgba(255, 48, 92, 0.72)";
        ctx.shadowColor = isUp ? "rgba(0, 231, 1, 0.75)" : "rgba(255, 42, 85, 0.75)";
        ctx.shadowBlur = isLast ? 10 : 5;
        ctx.beginPath();
        ctx.moveTo(cx, yH as number);
        ctx.lineTo(cx, yL as number);
        ctx.stroke();
        ctx.restore();

        // Dark-core vertical gradient body + neon outer glow
        const bx = cx - bw / 2;
        const grad = ctx.createLinearGradient(0, topY, 0, topY + bodyH);
        if (isUp) {
          grad.addColorStop(0, "rgba(0, 255, 92, 0.94)");
          grad.addColorStop(0.35, "rgba(0, 155, 42, 0.42)");
          grad.addColorStop(1, "rgba(4, 22, 10, 0.94)");
        } else {
          grad.addColorStop(0, "rgba(26, 4, 10, 0.94)");
          grad.addColorStop(0.65, "rgba(205, 18, 56, 0.44)");
          grad.addColorStop(1, "rgba(255, 42, 85, 0.95)");
        }

        ctx.save();
        ctx.shadowColor = isUp ? "rgba(0, 231, 1, 0.55)" : "rgba(255, 42, 85, 0.58)";
        ctx.shadowBlur = isLast ? 14 : 7;
        roundBox(bx, topY, bw, bodyH, 2.2);
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp luminous rim
        ctx.shadowBlur = 0;
        ctx.lineWidth = 1;
        ctx.strokeStyle = isUp ? "rgba(0, 255, 95, 0.85)" : "rgba(255, 62, 104, 0.85)";
        ctx.stroke();
        ctx.restore();
      }

      // Live dashed price guide across the chart
      const lastBar = c[c.length - 1];
      const liveY = series.priceToCoordinate(lastBar.close);
      if (liveY != null && liveY >= 0 && liveY <= plotH) {
        const isLiveUp = lastBar.close >= lastBar.open;
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = isLiveUp ? "rgba(0, 231, 1, 0.45)" : "rgba(255, 59, 92, 0.45)";
        ctx.beginPath();
        ctx.moveTo(0, liveY as number);
        ctx.lineTo(plotW, liveY as number);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // Glowing live price badge on the right price axis
      if (liveY != null && liveY >= 0 && liveY <= plotH) {
        const isLiveUp = lastBar.close >= lastBar.open;
        const label = fmtP(lastBar.close);
        const py = Math.max(11, Math.min(plotH - 11, liveY as number));
        const badgeW = Math.max(48, psw - 4);
        const badgeH = 20;

        ctx.save();
        ctx.shadowColor = isLiveUp ? "rgba(0, 231, 1, 0.55)" : "rgba(255, 42, 85, 0.55)";
        ctx.shadowBlur = 10;
        roundBox(plotW + 2, py - badgeH / 2, badgeW, badgeH, 5);
        ctx.fillStyle = isLiveUp ? "#00e701" : "#ff2a55";
        ctx.fill();
        ctx.restore();

        ctx.fillStyle = isLiveUp ? "#000000" : "#ffffff";
        ctx.font = '700 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, plotW + 2 + badgeW / 2, py + 0.5);
      }
    };

    let raf = 0;
    let lastSig = "";
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const w = cont.clientWidth;
      const h = cont.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (cCanvas.width !== Math.round(w * dpr) || cCanvas.height !== Math.round(h * dpr)) {
        cCanvas.width = Math.round(w * dpr);
        cCanvas.height = Math.round(h * dpr);
        lastSig = "";
      }
      const lr = chart.timeScale().getVisibleLogicalRange();
      const c = candlesRef.current;
      const last = c[c.length - 1];
      const sig = [
        lr?.from,
        lr?.to,
        series.coordinateToPrice(0),
        series.coordinateToPrice(h),
        w,
        h,
        c.length,
        last?.time,
        last?.open,
        last?.high,
        last?.low,
        last?.close,
      ].join("|");
      if (sig !== lastSig) {
        lastSig = sig;
        drawCandles();
      }
    };
    loop();

    return () => cancelAnimationFrame(raf);
  }, [isChartReady]);

  // history + real Binance live feed (reloads only when symbol / timeframe changes)
  useEffect(() => {
    if (!isChartReady || !seriesRef.current) return;

    let isCurrent = true;
    const intervalSecs = INTERVAL_SECS[interval] || 900;
    const binanceSymbol = symbol.replace("/", "").toUpperCase();
    const is30 = interval === "30s"; // Binance futures has no 30s feed: built from 1m history + live ticks
    const apiInterval = is30 ? "1m" : interval;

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

    const withFuture = (arr: Candle[]) => {
      const last = arr[arr.length - 1];
      // empty (whitespace) bars keep room on the right without drawing flat candles
      const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
        time: (last.time + intervalSecs * (i + 1)) as LightweightCharts.UTCTimestamp,
      }));
      return [...arr, ...future];
    };

    // 30s: split every finished 1m candle into two 30s halves (the open minute stays whole)
    const splitMinutes = (mins: Candle[]): Candle[] => {
      const out: Candle[] = [];
      mins.forEach((c, i) => {
        if (i === mins.length - 1) {
          out.push(c);
          return;
        }
        const m = (c.open + c.close) / 2;
        const up = c.close >= c.open;
        out.push({
          time: c.time,
          open: c.open,
          close: m,
          high: up ? Math.max(c.open, m) : c.high,
          low: up ? c.low : Math.min(c.open, m),
          volume: c.volume / 2,
        });
        out.push({
          time: (c.time + 30) as LightweightCharts.UTCTimestamp,
          open: m,
          close: c.close,
          high: up ? c.high : Math.max(m, c.close),
          low: up ? Math.min(m, c.close) : c.low,
          volume: c.volume / 2,
        });
      });
      return out;
    };

    seriesRef.current.setData([]);
    candlesRef.current = [];

    fetch(`${restBase}/klines?symbol=${binanceSymbol}&interval=${apiInterval}&limit=${is30 ? 240 : 300}`)
      .then((res) => res.json())
      .then((raw: BinanceKline[]) => {
        if (!isCurrent || !Array.isArray(raw) || raw.length === 0) return;

        const base: Candle[] = raw.map((c) => ({
          time: (c[0] / 1000) as LightweightCharts.UTCTimestamp,
          open: parseFloat(c[1]),
          high: parseFloat(c[2]),
          low: parseFloat(c[3]),
          close: parseFloat(c[4]),
          volume: parseFloat(c[5]),
        }));
        const data = is30 ? splitMinutes(base) : base;

        if (seriesRef.current) {
          candlesRef.current = data;
          lastCandleRef.current = data[data.length - 1];
          seriesRef.current.setData(withFuture(data));
          showRecent(data.length);
        }

        const socket = new WebSocket(`wss://${wsBase}/ws/${binanceSymbol.toLowerCase()}@kline_${apiInterval}`);
        wsRef.current = socket;

        socket.onmessage = (event) => {
          if (!isCurrent) return;

          const msg = JSON.parse(event.data);
          const k = msg.k;
          const close = parseFloat(k.c);
          let candle: Candle;
          if (is30) {
            const bucket = (Math.floor((msg.E ?? Date.now()) / 1000 / 30) * 30) as LightweightCharts.UTCTimestamp;
            const prev = candlesRef.current[candlesRef.current.length - 1];
            if (prev && prev.time === bucket) {
              candle = { ...prev, high: Math.max(prev.high, close), low: Math.min(prev.low, close), close };
            } else {
              const open = prev ? prev.close : close;
              candle = { time: bucket, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 0 };
            }
          } else {
            candle = {
              time: (k.t / 1000) as LightweightCharts.UTCTimestamp,
              open: parseFloat(k.o),
              high: parseFloat(k.h),
              low: parseFloat(k.l),
              close,
              volume: parseFloat(k.v),
            };
          }
          lastCandleRef.current = candle;

          // once the simulation has taken over, the real feed only keeps lastCandleRef fresh
          if (simPriceRef.current != null || simRef.current) return;

          onPriceUpdate(close.toFixed(2));
          currentChartTimeRef.current = candle.time;
          setLivePrice(close);

          if (seriesRef.current) {
            try {
              const arr = candlesRef.current;
              const last = arr[arr.length - 1];
              if (last && last.time === candle.time) arr[arr.length - 1] = candle;
              else arr.push(candle);
              seriesRef.current.setData(withFuture(arr));
              keepInView(arr.length - 1);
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
      const vols = candlesRef.current.slice(-20).map((c) => c.volume);
      const avgVol = vols.length ? vols.reduce((a, b) => a + b, 0) / vols.length : 0;
      simRef.current = { baseTime: lastCandleRef.current.time, ticks: 0, startIdx: 0, candles: [], avgVol };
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
        candle = {
          time: (sim.baseTime + secs * idx) as LightweightCharts.UTCTimestamp,
          open,
          high: open,
          low: open,
          close: open,
          volume: 0,
        };
      }
      sim.candles[idx] = candle;
    }
    candle.high = Math.max(candle.high, simPrice);
    candle.low = Math.min(candle.low, simPrice);
    candle.close = simPrice;
    candle.volume += (sim.avgVol / perCandle) * rand(0.4, 1.6);

    const real = candlesRef.current.filter((x) => x.time < sim.baseTime);
    const lastTime = sim.baseTime + secs * idx;
    currentChartTimeRef.current = lastTime;
    setLivePrice(simPrice);

    const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
      time: (lastTime + secs * (i + 1)) as LightweightCharts.UTCTimestamp,
    }));

    try {
      const shown = [...real, ...sim.candles.filter(Boolean)];
      candlesRef.current = shown;
      seriesRef.current.setData([...shown, ...future]);
      keepInView(shown.length - 1);
    } catch {}
  }, [simPrice]); // eslint-disable-line react-hooks/exhaustive-deps

  // remember when the trade box was first opened (its left edge)
  useEffect(() => {
    if (tradeLines && !hadTradeLinesRef.current) {
      tradeOpenTimeRef.current = currentChartTimeRef.current;
    }
    if (!tradeLines) tradeOpenTimeRef.current = null;
    hadTradeLinesRef.current = !!tradeLines;
  }, [tradeLines]);

  // trade (Quick Trade) -> long / short box with entry, take profit and stop loss
  useEffect(() => {
    if (!tradeLines || !Number.isFinite(tradeLines.entry) || tradeLines.entry <= 0) {
      setTrade(null);
      return;
    }

    const { entry, side, amount = 0, leverage = 1 } = tradeLines;
    const isBuy = side.toUpperCase() === "BUY";
    const valid = (v: number) => Number.isFinite(v) && v > 0;
    const tp = valid(tradeLines.tp) ? tradeLines.tp : entry;
    const sl = valid(tradeLines.sl) ? tradeLines.sl : entry;
    const pnlAt = (target: number) => amount * leverage * (isBuy ? (target - entry) / entry : (entry - target) / entry);

    const secs = INTERVAL_SECS[interval] || 900;
    const t0 = tradeOpenTimeRef.current ?? currentChartTimeRef.current;

    setTrade({
      side,
      entry,
      tp,
      sl,
      t0,
      t1: t0 + secs * 12,
      editable: canAdjustTpSl,
      executed: isExecuted,
      canClose: !!canClose,
      qty: ((amount * leverage) / entry).toFixed(4),
      tpPnl: pnlAt(tp),
      slPnl: pnlAt(sl),
      pnl: livePrice !== null ? pnlAt(livePrice) : null,
    });
  }, [tradeLines, livePrice, interval, canAdjustTpSl, isExecuted, canClose, setTrade]);

  // Live Gamified Betting HUD computation
  const liveBetStats = React.useMemo(() => {
    if (!isExecuted || !tradeLines || livePrice == null) return null;
    const { entry, side, amount = 0, leverage = 1 } = tradeLines;
    const isBuy = side.toUpperCase() === "BUY";
    const move = isBuy ? (livePrice - entry) / entry : (entry - livePrice) / entry;
    const roi = move * leverage * 100;
    const pnl = amount * move * leverage;
    return { pnl, roi, isBuy, leverage };
  }, [isExecuted, tradeLines, livePrice]);

  return (
    <div className="flex-1 min-h-0 w-full bg-black relative overflow-hidden flex flex-col">
      {/* Aesthetic dark red U-style bottom ambient gradient */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            "radial-gradient(118% 72% at 50% 106%, rgba(195, 14, 46, 0.30) 0%, rgba(115, 6, 26, 0.17) 36%, rgba(30, 2, 10, 0.08) 62%, rgba(0, 0, 0, 0) 86%), radial-gradient(48% 62% at 0% 92%, rgba(165, 10, 38, 0.16) 0%, transparent 72%), radial-gradient(48% 62% at 100% 92%, rgba(165, 10, 38, 0.16) 0%, transparent 72%)",
        }}
      />

      {/* Top HUD controls */}
      <div className="absolute top-0 left-0 z-20 flex flex-wrap items-center gap-1.5 pointer-events-none px-3 py-2.5">
        <SymbolPicker symbol={symbol} onSelect={(s) => onSymbolChange?.(s)} disabled={symbolLocked} />

        <TimeframeSelect value={interval} options={timeframes} onChange={setInterval} />

        {/* Gamified Live Market / Active Bet HUD Pill */}
        {livePrice !== null && (
          <div className="pointer-events-auto flex h-8 items-center gap-2 rounded-lg border border-white/10 bg-[#0a0a0c]/90 px-2.5 backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-[#00e701] shadow-[0_0_8px_#00e701] animate-pulse" />
            <span className="text-[12px] font-bold tabular-nums text-white">${fmtP(livePrice)}</span>
            {liveBetStats && (
              <>
                <span className="h-3.5 w-px bg-white/10" />
                <span
                  className={cn(
                    "inline-flex items-center gap-1 text-[11px] font-extrabold tabular-nums",
                    liveBetStats.pnl >= 0 ? "text-[#00e701]" : "text-[#ff3b5c]"
                  )}
                >
                  {liveBetStats.pnl >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                  {liveBetStats.pnl >= 0 ? "+" : ""}
                  ${liveBetStats.pnl.toFixed(2)} ({liveBetStats.roi >= 0 ? "+" : ""}
                  {liveBetStats.roi.toFixed(1)}%)
                </span>
              </>
            )}
          </div>
        )}
      </div>

      <style>{`.dt-hover, .dt-hover * { cursor: pointer !important; }`}</style>

      {/* Lightweight Charts interaction + axis layer */}
      <div className="absolute inset-0 z-[1] h-full w-full" ref={container} />

      {/* Green & red glow dark gradient candles layer */}
      <canvas ref={candleCanvasRef} className="absolute inset-0 z-[2] h-full w-full pointer-events-none" />

      {/* Trade box layer */}
      <canvas ref={canvasRef} className="absolute inset-0 z-[5] h-full w-full pointer-events-none" />

      <TradeBoxBar box={box.selected} onClose={box.closeTrade} onRemove={box.removeTrade} />

      <AnimatePresence>
        {pop && (
          <ChartAnchor
            key={pop.id}
            chartRef={chartInstance}
            seriesRef={seriesRef}
            candlesRef={candlesRef}
            priceRef={popPriceRef}
            width={POP_SIZE[pop.kind].w}
            height={POP_SIZE[pop.kind].h}
          >
            <PopCard ev={pop} />
          </ChartAnchor>
        )}
      </AnimatePresence>
    </div>
  );
});

/* ───────────────────────── FAKE NAVBAR ───────────────────────── */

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
        className="absolute right-0 top-full z-50 mt-2 w-[calc(100vw-1.5rem)] max-w-[320px] space-y-3.5 rounded-2xl bg-[#08080a] p-4 text-white shadow-2xl border border-white/10"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BinanceIcon className="h-4 w-4 text-[#f5c542]" />
            <h2 className="text-sm font-semibold">Connect Binance</h2>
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
            className="flex cursor-pointer items-center justify-between rounded-lg bg-white/[0.04] border border-white/[0.08] px-3 py-2.5 text-sm transition-colors hover:bg-white/[0.08]"
          >
            <span className="text-white/90">{SERVER_IP}</span>
            <Copy size={14} className="text-white/40" />
          </div>
        </div>

        <button
          onClick={connect}
          disabled={loading || !key.trim() || !secret.trim()}
          className="flex w-full cursor-pointer items-center justify-center rounded-lg bg-[#00e701] py-2.5 text-sm font-bold text-black transition-all hover:bg-[#1aff1c] active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : "Connect"}
        </button>

        <div className="space-y-2 border-t border-white/[0.06] pt-3 text-center text-xs text-white/50">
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
  const [showBinance, setShowBinance] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);

  const openDemo = () => {
    setShowBinance(false);
    setDemoOpen(true);
  };

  return (
    <nav className="h-14 shrink-0 bg-black flex items-center justify-between px-3 md:px-12 border-b border-white/[0.07] relative z-30">
      {/* LOGO = PUMP (only while a trade is open) */}
      <div className="flex items-center gap-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          onClick={() => isExecuted && onPump()}
          className="h-8 md:h-10 cursor-pointer select-none"
          src="/logo.png"
          alt="Richacle"
          draggable={false}
        />
        {isExecuted && (
          <button
            type="button"
            onClick={onPump}
            className="hidden sm:inline-flex items-center gap-1 rounded-full border border-[#00e701]/35 bg-[#00e701]/10 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#00e701] hover:bg-[#00e701]/20 cursor-pointer transition-colors"
          >
            <Flame size={11} /> Pump
          </button>
        )}
      </div>

      <div className="relative">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={openDemo}
            aria-label="Watch demo"
            className={`${navBtnClass} h-8 w-8 border border-white/10 bg-[#0a0a0c] md:h-auto md:w-auto md:px-3.5 md:py-1.5`}
          >
            <Play size={12} className="fill-white text-white" />
          </button>

          {/* Gamified Stake-style Wallet Balance Pill (editable) */}
          <div className="flex items-center rounded-full border border-white/10 bg-[#0a0a0c] px-3 py-1 text-sm font-bold text-white tabular-nums shadow-[0_0_20px_rgba(0,231,1,0.08)] sm:text-base">
            <span className="mr-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#00e701]/15 text-[11px] font-black text-[#00e701]">
              $
            </span>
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
              className="select-text bg-transparent border-none outline-none focus:ring-0 p-0 text-white font-extrabold"
            />
          </div>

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
              className="relative hidden sm:inline-flex cursor-pointer items-center justify-center rounded-full border border-[#f5c542]/30 bg-[#f5c542]/10 px-4 py-1.5 text-sm font-semibold text-[#f5c542] transition-colors hover:bg-[#f5c542]/20"
            >
              VIP
              <span className="ml-1.5 text-xs">🎁</span>
            </button>
          )}

          {/* DUMP (only while a trade is open) */}
          {isExecuted && (
            <button
              type="button"
              onClick={onDump}
              className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-full border border-[#ff2a55]/40 bg-[#ff2a55]/15 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#ff3b5c] transition-colors hover:bg-[#ff2a55] hover:text-white select-none"
            >
              Dump
            </button>
          )}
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

  // fake paper balance (navbar, editable)
  const [balanceInput, setBalanceInput] = useState("2571.38");
  const balance = parseFloat(balanceInput) || 0;

  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [isVerified, setIsVerified] = useState(false);
  const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
  const [activeTimeframe, setActiveTimeframe] = useState("30s");
  const [pendingSetup, setPendingSetup] = useState<QuickSetup | null>(null);
  const [chartTpSl, setChartTpSl] = useState<ExternalTpSl | null>(null);
  const [isWidgetActive, setIsWidgetActive] = useState(false);
  const [popEvent, setPopEvent] = useState<GameEvent | null>(null);
  const [win, setWin] = useState<WinEvent | null>(null);
  const closeWin = React.useCallback(() => setWin(null), []);

  const signalHandledRef = useRef(false);
  const hasClosedRef = useRef(false);
  const milestoneFiredRef = useRef(false);

  // simulation
  const [simPrice, setSimPrice] = useState<number | null>(null);
  const [hasSim, setHasSim] = useState(false);
  const linesRef = useRef<TradeLines | null>(null);
  const nudgeRef = useRef(0);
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

  /* ── URL signal → Quick Trade ── */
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
    // AI found a setup: Lamborghini shows up next to the current candle
    setPopEvent({ id: Date.now(), kind: "opportunity", price: l.entry, side: l.side, symbol: activeSymbolRef.current });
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
      handleCloseOrder(activeSymbol, tpHit ? tp : sl, tpHit ? "tp" : "sl");
      if (!tpHit) toast.error(`STOP LOSS HIT ${sl}`);
    }
  }, [currentPrice, isExecuted, activeLines, activeSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── MILESTONE: champagne + "Target 75% reached" ── */
  useEffect(() => {
    if (!isExecuted || !activeLines || !currentPrice) return;
    if (milestoneFiredRef.current || hasClosedRef.current) return;
    const price = parseFloat(currentPrice);
    const { entry, tp, side } = activeLines;
    const span = tp - entry;
    if (!span || !price) return;
    const prog = (price - entry) / span;
    if (prog >= 0.75 && prog < 1) {
      milestoneFiredRef.current = true;
      setPopEvent({ id: Date.now(), kind: "milestone", price, side, symbol: activeSymbol, progress: 75 });
    }
  }, [currentPrice, isExecuted, activeLines, activeSymbol]);

  /* ── SIMULATED PRICE while a trade is open ── */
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

  /* ── PUMP / DUMP (logo = pump, Dump button = dump) ── */
  const nudgePrice = (dir: 1 | -1) => {
    const lines = linesRef.current;
    if (!lines || !isExecuted || isClosingRef.current || hasClosedRef.current) return;
    const { entry, tp, sl } = lines;

    const size = Math.abs(tp - sl) * rand(NUDGE_MIN, NUDGE_MAX) * dir;
    const current = parseFloat(currentPriceRef.current || "") || entry;
    const p = current + size;

    nudgeRef.current += size;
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
    milestoneFiredRef.current = false;
    setPopEvent({ id: Date.now(), kind: "open", price: entry, side: tradeParams.side, symbol: tradeParams.symbol, leverage: lev });
    setIsTrading(false);
    return true;
  };

  /* ── PAPER TRADE: CLOSE (TP / SL hit, or manual close) ── */
  const handleCloseOrder = async (symbol: string, exitPriceOverride?: number, kind: "tp" | "sl" | "manual" = "manual") => {
    if (isClosing) return;
    setIsClosing(true);
    await sleep(800);

    const exitPrice = exitPriceOverride ?? parseFloat(currentPrice || "0");
    const { pnl, roi } = calcTerminalPnl(exitPrice);

    setBalanceInput((prev) => Math.max(0, (parseFloat(prev) || 0) + pnl).toFixed(2));
    setPopEvent(null);
    if (pnl > 0.005) setWin({ id: Date.now(), pnl, roi, tp: kind === "tp", symbol });
    else toast(`${symbol} closed. PnL: ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} USD`);

    nudgeRef.current = 0;
    setIsWidgetActive(false);
    setActiveLines(null);
    setChartTpSl(null);
    setIsExecuted(false);
    hasClosedRef.current = false;
    setIsClosing(false);
  };

  return (
    <div className="flex flex-col overflow-hidden h-[100dvh] bg-black">
      <FakeNavbar
        balanceInput={balanceInput}
        onBalanceChange={setBalanceInput}
        isVerified={isVerified}
        isExecuted={isExecuted}
        onPump={() => nudgePrice(1)}
        onDump={() => nudgePrice(-1)}
        onUpgrade={redirectToUpgrade}
      />

      <WinOverlay win={win} onClose={closeWin} />

      <div className="flex flex-1 min-h-0 bg-black text-[#d1d1d1] overflow-hidden font-sans select-none">
        <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
            <AdvancedChart
              symbol={activeSymbol}
              tradeLines={activeLines}
              onPriceUpdate={setCurrentPrice}
              simPrice={simPrice}
              popEvent={popEvent}
              onClose={() => handleCloseOrder(activeSymbol)}
              onRemoveTrade={clearQuickSignal}
              isExecuted={isExecuted}
              canClose={isExecuted && !isClosing}
              canAdjustTpSl={canAdjustTpSl}
              onTpSlChange={handleChartTpSlChange}
              onIntervalChange={(tf) => {
                setActiveTimeframe(tf);
                setHasSim(false);
              }}
              onSymbolChange={(s) => {
                setCurrentPrice(null);
                setHasSim(false);
                setActiveSymbol(s);
              }}
              symbolLocked={isExecuted}
            />
          </div>

          {/* Gamified betting slip dock (mobile: docked bottom · md+: floating over the red U-gradient) */}
          <div className="shrink-0 bg-black md:bg-transparent md:pointer-events-none md:absolute md:inset-x-0 md:bottom-0 md:z-30 md:flex md:shrink md:justify-center md:px-2 md:pb-2.5">
            <div className="w-full relative overflow-hidden md:pointer-events-auto md:max-w-[400px] md:rounded-2xl md:bg-[#08080b]/95 md:backdrop-blur-xl md:border md:border-white/10 md:shadow-[0_22px_70px_rgba(0,0,0,0.95),0_0_45px_rgba(195,14,46,0.22)] md:[zoom:0.88]">
              <div className="pointer-events-none hidden md:block h-[1px] w-full bg-gradient-to-r from-transparent via-[#ff2a55]/45 to-transparent" />
              <QuickTradeDemo
                email={email}
                symbol={activeSymbol}
                timeframe={activeTimeframe}
                price={currentPrice}
                balance={balance}
                isExecuted={isExecuted}
                isTrading={isTrading}
                isClosing={isClosing}
                laptop={false}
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
            </div>
          </div>
        </div>

        <style
          dangerouslySetInnerHTML={{
            __html: `
          .custom-scrollbar::-webkit-scrollbar { width: 4px; }
          .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
          .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.08); border-radius: 10px; }
          input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
        `,
          }}
        />
      </div>
    </div>
  );
}

/* ───────────────────────── LAPTOP STAGE (landscape phone → 16:9 laptop iframe) ───────────────────────── */

const STAGE_W = 1280;
const STAGE_H = 720;

type StageState = { mode: "pending" } | { mode: "normal" } | { mode: "stage"; scale: number; src: string };

function LaptopStage({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StageState>({ mode: "pending" });

  useEffect(() => {
    const calc = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const insideStage = window.self !== window.top;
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
