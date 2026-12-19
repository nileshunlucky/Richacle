"use client";

import React, { useState, useEffect, useRef, useCallback, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import QuickTradeDemo, { type QuickLines, type QuickSetup } from "@/components/QuickTradeDemo";
import DemoVideoModal, { DEMO_VIDEO_URL } from "@/components/DemoVideoModal";
import {
  ArrowUp,
  Info,
  Plus,
  LoaderCircle,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Check,
  Copy,
  Loader2,
  Play,
  Magnet,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  Trash2,
  Undo2,
  Redo2,
  Activity,
} from "lucide-react";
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
  aiChart?: AiChart | null;
  onPriceUpdate: (price: string) => void;
  symbol?: string;
  onSymbolChange?: (s: string) => void;
  symbolLocked?: boolean;
  onIntervalChange?: (interval: string) => void;
  onClose?: () => void;
  onRemoveTrade?: () => void;
  canClose?: boolean;
  isExecuted?: boolean;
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

interface Candle {
  time: LightweightCharts.UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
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

/* =====================================================================
   DRAWING TOOLS  (canvas overlay, coordinates stored as time + price)
   ===================================================================== */

type DrawTool =
  | "trend"
  | "ray"
  | "extended"
  | "arrow"
  | "hline"
  | "vline"
  | "channel"
  | "fib"
  | "rect"
  | "ellipse"
  | "liquidity"
  | "long"
  | "short"
  | "measure"
  | "text"
  | "brush";

type ToolId = "cursor" | DrawTool;

interface Pt {
  t: number; // unix seconds (can be in the future)
  p: number; // price
}

interface TradeInfo {
  qty: string;
  tpPnl: number;
  slPnl: number;
  pnl: number | null;
  executed: boolean;
  canClose: boolean;
}

interface LinkedTradeInput extends Omit<TradeInfo, never> {
  side: string;
  entry: number;
  tp: number;
  sl: number;
  t0: number;
  t1: number;
  editable: boolean;
}

const LINKED_ID = "trade-position";

/* payload the backend (/api/scalp, chat) sends: indicators to enable + drawings to place */
interface AiDrawingIn {
  id?: string;
  type: string;
  pts: { t: number; p: number }[];
  color?: string;
  width?: number;
  text?: string;
}

interface AiChart {
  symbol?: string;
  seq?: number; // bumps on every new signal so the chart applies it once
  indicators?: { ema?: number[]; sma?: number[]; rsi?: boolean; macd?: boolean; bb?: boolean; vwap?: boolean; vol?: boolean };
  drawings?: AiDrawingIn[];
}

const LIGHT_COLORS = ["#FFFFFF", "#00E676", "#FFB300", "#00B8D4", "#FF9100"];
const ptsNeeded = (t: string) =>
  t === "hline" || t === "vline" || t === "text" ? 1 : t === "channel" || t === "long" || t === "short" ? 3 : t === "brush" ? 2 : 2;

interface Drawing {
  id: string;
  type: DrawTool;
  pts: Pt[];
  color: string;
  width: number;
  text?: string;
  locked?: boolean;
  linked?: boolean; // the live trade box (not persisted, not part of undo history)
  trade?: TradeInfo;
  source?: "ai"; // drawn by the AI (replaced as a group on every new signal)
}

interface Draft {
  d: Drawing;
  idx: number;
  need: number;
  downX: number;
  downY: number;
  gesture: boolean;
  brush?: boolean;
  lastX?: number;
  lastY?: number;
}

const TOOL_META: Record<DrawTool, { label: string; clicks: number; color: string }> = {
  trend: { label: "Trend line", clicks: 2, color: "#2962FF" },
  ray: { label: "Ray", clicks: 2, color: "#2962FF" },
  extended: { label: "Extended line", clicks: 2, color: "#2962FF" },
  arrow: { label: "Arrow", clicks: 2, color: "#2962FF" },
  hline: { label: "Horizontal line", clicks: 1, color: "#2962FF" },
  vline: { label: "Vertical line", clicks: 1, color: "#2962FF" },
  channel: { label: "Parallel channel", clicks: 3, color: "#00B8D4" },
  fib: { label: "Fib retracement", clicks: 2, color: "#FFB300" },
  rect: { label: "Rectangle", clicks: 2, color: "#2962FF" },
  ellipse: { label: "Ellipse", clicks: 2, color: "#E040FB" },
  liquidity: { label: "Liquidity zone", clicks: 2, color: "#FF9100" },
  long: { label: "Long position", clicks: 2, color: "#00E676" },
  short: { label: "Short position", clicks: 2, color: "#FF1744" },
  measure: { label: "Measure", clicks: 2, color: "#2962FF" },
  text: { label: "Text", clicks: 1, color: "#FFFFFF" },
  brush: { label: "Brush", clicks: 1, color: "#FFB300" },
};

const TOOL_GROUPS: { id: string; label: string; tools: DrawTool[] }[] = [
  { id: "lines", label: "Lines", tools: ["trend", "ray", "extended", "arrow", "hline", "vline"] },
  { id: "brush", label: "Brush", tools: ["brush"] },
  { id: "fib", label: "Channels and fib", tools: ["channel", "fib"] },
  { id: "zones", label: "Zones and shapes", tools: ["liquidity", "rect", "ellipse"] },
  { id: "position", label: "Position", tools: ["long", "short"] },
  { id: "measure", label: "Measure", tools: ["measure"] },
  { id: "text", label: "Text", tools: ["text"] },
];

const PALETTE = ["#2962FF", "#00E676", "#FF1744", "#FFB300", "#E040FB", "#00B8D4", "#FFFFFF"];
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const STORE_PREFIX = "richacle:demo-drawings:v1:"; // separate from the live page (paper candles are simulated)
const FONT = '600 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

const isRR = (t: DrawTool) => t === "long" || t === "short";
const uid = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const rgba = (hex: string, a: number) => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

const fmtP = (p: number) => {
  const a = Math.abs(p);
  const d = a >= 100 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : a >= 0.1 ? 5 : a >= 0.01 ? 6 : 7;
  return p.toFixed(d);
};

const fmtDur = (secs: number) => {
  const s = Math.abs(secs);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return [d ? `${d}d` : "", h ? `${h}h` : "", m || (!d && !h) ? `${m}m` : ""].filter(Boolean).join(" ");
};

const segDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

type XY = { x: number; y: number };

const extendLine = (a: XY, b: XY, mode: "ray" | "ext"): [XY, XY] => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const k = 6000 / (Math.hypot(dx, dy) || 1);
  return [mode === "ext" ? { x: a.x - dx * k, y: a.y - dy * k } : a, { x: b.x + dx * k, y: b.y + dy * k }];
};

const channelOffset = (S: XY[]) => {
  const [a, b, c] = S;
  const ly = Math.abs(b.x - a.x) < 1e-6 ? a.y : a.y + ((b.y - a.y) * (c.x - a.x)) / (b.x - a.x);
  return c.y - ly;
};

/* ---- icons ---- */

function ToolIcon({ id, size = 18 }: { id: ToolId; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (id) {
    case "cursor":
      return (
        <svg {...common}>
          <path d="M5 3l14 7-6 2-2 6z" fill="currentColor" fillOpacity={0.15} />
        </svg>
      );
    case "trend":
      return (
        <svg {...common}>
          <path d="M5 19L19 5" />
          <circle cx="5" cy="19" r="1.9" fill="currentColor" />
          <circle cx="19" cy="5" r="1.9" fill="currentColor" />
        </svg>
      );
    case "ray":
      return (
        <svg {...common}>
          <circle cx="5" cy="18" r="1.9" fill="currentColor" />
          <path d="M6.5 16.5L21 3" />
          <path d="M15 3h6v6" />
        </svg>
      );
    case "extended":
      return (
        <svg {...common}>
          <path d="M3 21L21 3" />
          <circle cx="9" cy="15" r="1.9" fill="currentColor" />
          <circle cx="15" cy="9" r="1.9" fill="currentColor" />
        </svg>
      );
    case "arrow":
      return (
        <svg {...common}>
          <path d="M5 19L19 5M10 5h9v9" />
        </svg>
      );
    case "hline":
      return (
        <svg {...common}>
          <path d="M3 12h18" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </svg>
      );
    case "vline":
      return (
        <svg {...common}>
          <path d="M12 3v18" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </svg>
      );
    case "channel":
      return (
        <svg {...common}>
          <path d="M3 14L21 6M3 21L21 13" />
          <path d="M3 14L21 6V13L3 21z" fill="currentColor" fillOpacity={0.12} stroke="none" />
        </svg>
      );
    case "fib":
      return (
        <svg {...common}>
          <path d="M4 5h16M4 10h16M4 15h16M4 20h16" />
          <path d="M6 5v15" opacity={0.5} />
        </svg>
      );
    case "rect":
      return (
        <svg {...common}>
          <rect x="4" y="6" width="16" height="12" rx="1.5" fill="currentColor" fillOpacity={0.12} />
        </svg>
      );
    case "ellipse":
      return (
        <svg {...common}>
          <ellipse cx="12" cy="12" rx="8.5" ry="6" fill="currentColor" fillOpacity={0.12} />
        </svg>
      );
    case "liquidity":
      return (
        <svg {...common}>
          <rect x="3" y="7" width="13" height="10" rx="1" strokeDasharray="2.4 2" />
          <path d="M6 17l4-10M10 17l4-10" opacity={0.6} />
          <path d="M16 7h5M16 17h5" strokeDasharray="1.6 2" />
        </svg>
      );
    case "long":
      return (
        <svg {...common}>
          <rect x="5" y="4" width="14" height="8" rx="1" fill="currentColor" fillOpacity={0.3} />
          <rect x="5" y="12" width="14" height="8" rx="1" />
        </svg>
      );
    case "short":
      return (
        <svg {...common}>
          <rect x="5" y="4" width="14" height="8" rx="1" />
          <rect x="5" y="12" width="14" height="8" rx="1" fill="currentColor" fillOpacity={0.3} />
        </svg>
      );
    case "measure":
      return (
        <svg {...common}>
          <path d="M3 17L17 3l4 4L7 21z" />
          <path d="M7 13l2 2M10 10l2 2M13 7l2 2" />
        </svg>
      );
    case "brush":
      return (
        <svg {...common}>
          <path d="M19 3l2 2-9.5 9.5-3-3z" />
          <path d="M8.5 11.5C6 11.5 4.5 13 4.5 15.5c0 1.6-.8 2.8-1.5 3.5 3.2.6 6.2-.6 6.5-3.5" />
        </svg>
      );
    case "text":
      return (
        <svg {...common}>
          <path d="M5 7V5h14v2M12 5v14M9 19h6" />
        </svg>
      );
  }
}

/* ---- engine hook ---- */

interface DrawingDeps {
  chartRef: React.MutableRefObject<LightweightCharts.IChartApi | null>;
  seriesRef: React.MutableRefObject<LightweightCharts.ISeriesApi<"Candlestick"> | null>;
  candlesRef: React.MutableRefObject<Candle[]>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  secsRef: React.MutableRefObject<number>;
  ready: boolean;
  symbol: string;
  onLinkedEdit?: (patch: { tp?: number; sl?: number }) => void;
  onLinkedRemove?: () => void;
  onLinkedClose?: () => void;
}

function useDrawingTools({
  chartRef,
  seriesRef,
  candlesRef,
  containerRef,
  canvasRef,
  secsRef,
  ready,
  symbol,
  onLinkedEdit,
  onLinkedRemove,
  onLinkedClose,
}: DrawingDeps) {
  const [, force] = useState(0);
  const [tool, setToolState] = useState<ToolId>("cursor");
  const [magnet, setMagnet] = useState(true);
  const [stay, setStay] = useState(false);
  const [locked, setLocked] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [textDraft, setTextDraft] = useState<{ pt?: Pt; editId?: string; initial: string } | null>(null);
  const textDraftRef = useRef(textDraft);
  textDraftRef.current = textDraft;

  const toolRef = useRef<ToolId>(tool);
  const magnetRef = useRef(magnet);
  const stayRef = useRef(stay);
  const lockedRef = useRef(locked);
  const hiddenRef = useRef(hidden);
  toolRef.current = tool;
  magnetRef.current = magnet;
  stayRef.current = stay;
  lockedRef.current = locked;
  hiddenRef.current = hidden;

  const drawingsRef = useRef<Drawing[]>([]);
  const selectedRef = useRef<string | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const dirtyRef = useRef(true);
  const pastRef = useRef<string[]>([]);
  const futureRef = useRef<string[]>([]);
  const lastSnapRef = useRef("[]");
  const keyRef = useRef(symbol);
  const linkedRef = useRef<Drawing | null>(null);
  const cbRef = useRef({ onLinkedEdit, onLinkedRemove, onLinkedClose });
  cbRef.current = { onLinkedEdit, onLinkedRemove, onLinkedClose };

  const bump = useCallback(() => {
    dirtyRef.current = true;
    force((n) => n + 1);
  }, []);

  const persist = useCallback(() => {
    try {
      localStorage.setItem(STORE_PREFIX + keyRef.current, JSON.stringify(drawingsRef.current));
    } catch {}
  }, []);

  const commit = useCallback(() => {
    pastRef.current.push(lastSnapRef.current);
    if (pastRef.current.length > 100) pastRef.current.shift();
    lastSnapRef.current = JSON.stringify(drawingsRef.current);
    futureRef.current = [];
    persist();
    bump();
  }, [persist, bump]);

  const restore = useCallback(
    (snap: string) => {
      drawingsRef.current = JSON.parse(snap);
      lastSnapRef.current = snap;
      if (selectedRef.current && !drawingsRef.current.some((d) => d.id === selectedRef.current)) {
        selectedRef.current = null;
      }
      persist();
      bump();
    },
    [persist, bump]
  );

  const undo = useCallback(() => {
    const s = pastRef.current.pop();
    if (s == null) return;
    futureRef.current.push(lastSnapRef.current);
    restore(s);
  }, [restore]);

  const redo = useCallback(() => {
    const s = futureRef.current.pop();
    if (s == null) return;
    pastRef.current.push(lastSnapRef.current);
    restore(s);
  }, [restore]);

  const setTool = useCallback(
    (t: ToolId) => {
      draftRef.current = null;
      if (t !== "cursor") selectedRef.current = null;
      toolRef.current = t;
      setToolState(t);
      bump();
    },
    [bump]
  );

  const removeSelected = useCallback(() => {
    const id = selectedRef.current;
    if (!id) return;
    if (id === LINKED_ID) {
      const l = linkedRef.current;
      if (!l || l.trade?.executed) return; // an open position is closed, not removed
      linkedRef.current = null;
      selectedRef.current = null;
      cbRef.current.onLinkedRemove?.();
      bump();
      return;
    }
    drawingsRef.current = drawingsRef.current.filter((d) => d.id !== id);
    selectedRef.current = null;
    commit();
  }, [commit]);

  const updateSelected = useCallback(
    (patch: Partial<Drawing>) => {
      const id = selectedRef.current;
      if (!id) return;
      drawingsRef.current = drawingsRef.current.map((d) => (d.id === id ? { ...d, ...patch } : d));
      commit();
    },
    [commit]
  );

  const clearAll = useCallback(() => {
    if (!drawingsRef.current.length) return;
    drawingsRef.current = [];
    selectedRef.current = null;
    commit();
  }, [commit]);

  const setLinkedTrade = useCallback(
    (inp: LinkedTradeInput | null) => {
      const prev = linkedRef.current;
      if (!inp) {
        if (prev) {
          linkedRef.current = null;
          if (selectedRef.current === LINKED_ID) selectedRef.current = null;
          bump();
        }
        return;
      }
      const long = inp.side.toUpperCase() === "BUY";
      const next: Drawing = {
        id: LINKED_ID,
        type: long ? "long" : "short",
        pts: [
          { t: inp.t0, p: inp.entry },
          { t: inp.t1, p: inp.tp },
          { t: inp.t1, p: inp.sl },
        ],
        color: long ? "#00E676" : "#FF1744",
        width: 2,
        linked: true,
        locked: !inp.editable,
        trade: {
          qty: inp.qty,
          tpPnl: inp.tpPnl,
          slPnl: inp.slPnl,
          pnl: inp.pnl,
          executed: inp.executed,
          canClose: inp.canClose,
        },
      };
      linkedRef.current = next;
      const structural =
        !prev ||
        prev.type !== next.type ||
        prev.locked !== next.locked ||
        prev.trade?.executed !== next.trade?.executed ||
        prev.trade?.canClose !== next.trade?.canClose;
      if (structural) bump();
      else dirtyRef.current = true;
    },
    [bump]
  );

  const closeLinked = useCallback(() => cbRef.current.onLinkedClose?.(), []);

  const applyAiDrawings = useCallback(
    (list: AiDrawingIn[]) => {
      const valid: Drawing[] = [];
      for (const raw of list.slice(0, 24)) {
        const type = raw.type as DrawTool;
        const meta = TOOL_META[type];
        if (!meta || !Array.isArray(raw.pts)) continue;
        const pts = raw.pts
          .filter((q) => q && Number.isFinite(q.t) && Number.isFinite(q.p) && q.p > 0)
          .map((q) => ({ t: Number(q.t), p: Number(q.p) }));
        const need = ptsNeeded(type);
        if (pts.length < need) continue;
        valid.push({
          id: raw.id || uid(),
          type,
          pts: type === "brush" ? pts : pts.slice(0, need),
          color: raw.color || meta.color,
          width: Math.min(4, Math.max(1, Math.round(raw.width || 1))),
          text: raw.text ? String(raw.text).slice(0, 80) : undefined,
          source: "ai",
        });
      }
      drawingsRef.current = [...drawingsRef.current.filter((d) => d.source !== "ai"), ...valid];
      if (valid.length > 0 && hiddenRef.current) setHidden(false);
      const sel = selectedRef.current;
      if (sel && sel !== LINKED_ID && !drawingsRef.current.some((d) => d.id === sel)) selectedRef.current = null;
      commit();
    },
    [commit]
  );

  const cancelText = useCallback(() => setTextDraft(null), []);

  const submitText = useCallback(
    (value: string) => {
      const td = textDraftRef.current;
      const v = value.trim();
      if (!td) return;
      if (!v) {
        setTextDraft(null);
        return;
      }
      if (td.editId) {
        drawingsRef.current = drawingsRef.current.map((d) => (d.id === td.editId ? { ...d, text: v } : d));
        commit();
      } else if (td.pt) {
        const d: Drawing = { id: uid(), type: "text", pts: [td.pt], color: TOOL_META.text.color, width: 2, text: v };
        drawingsRef.current = [...drawingsRef.current, d];
        selectedRef.current = d.id;
        commit();
        if (stayRef.current) setTool("text");
      }
      setTextDraft(null);
    },
    [commit, setTool]
  );

  const editText = useCallback(() => {
    const d = drawingsRef.current.find((q) => q.id === selectedRef.current);
    if (d && d.type === "text" && !d.locked) setTextDraft({ editId: d.id, initial: d.text || "" });
  }, []);

  // load drawings for the active symbol (times are absolute, so they survive timeframe changes)
  useEffect(() => {
    keyRef.current = symbol;
    let list: Drawing[] = [];
    try {
      const raw = localStorage.getItem(STORE_PREFIX + symbol);
      if (raw) list = JSON.parse(raw);
    } catch {}
    drawingsRef.current = Array.isArray(list) ? list : [];
    lastSnapRef.current = JSON.stringify(drawingsRef.current);
    pastRef.current = [];
    futureRef.current = [];
    selectedRef.current = null;
    draftRef.current = null;
    bump();
  }, [symbol, bump]);

  // crosshair cursor while a drawing tool is active
  useEffect(() => {
    containerRef.current?.classList.toggle("dt-draw", tool !== "cursor");
  }, [tool, containerRef]);

  // engine: rendering, hit-testing, interaction
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!ready || !chart || !series || !container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    container.style.touchAction = "none";

    const textBoxes = new Map<string, { x: number; y: number; w: number; h: number }>();
    const patterns = new Map<string, CanvasPattern>();
    let drag: {
      id: string;
      handle: number;
      startPts: Pt[];
      startP: Pt;
      sx: number;
      sy: number;
      moved: boolean;
      linked: boolean;
    } | null = null;
    let swallow = false;

    /* ---- geometry helpers ---- */

    const rel = (e: { clientX: number; clientY: number }) => {
      const r = container.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const all = () => {
      const l = linkedRef.current;
      const base = hiddenRef.current ? [] : drawingsRef.current;
      return l ? [...base, l] : base;
    };
    const interactive = () => {
      const l = linkedRef.current;
      const base = hiddenRef.current || lockedRef.current ? [] : drawingsRef.current;
      return l ? [...base, l] : base;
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

    const fromScreen = (x: number, y: number, snap: boolean): Pt | null => {
      const c = candlesRef.current;
      if (!c.length) return null;
      let lg = chart.timeScale().coordinateToLogical(x) as number | null;
      let price = series.coordinateToPrice(y) as number | null;
      if (lg == null || price == null) return null;
      if (snap) {
        lg = Math.round(lg);
        const bar = c[lg];
        if (bar) {
          let best = price;
          let bd = 28;
          for (const v of [bar.open, bar.high, bar.low, bar.close]) {
            const vy = series.priceToCoordinate(v);
            if (vy != null && Math.abs((vy as number) - y) < bd) {
              bd = Math.abs((vy as number) - y);
              best = v;
            }
          }
          price = best;
        }
      }
      return { t: c[0].time + lg * secsRef.current, p: price };
    };

    const screenPts = (d: Drawing): XY[] | null => {
      const c = candlesRef.current;
      if (!c.length) return null;
      if (d.type === "hline") {
        const y = series.priceToCoordinate(d.pts[0].p);
        return y == null ? null : [{ x: 0, y: y as number }];
      }
      if (d.type === "vline") {
        const lg = (d.pts[0].t - c[0].time) / secsRef.current;
        const x = chart.timeScale().logicalToCoordinate(lg as LightweightCharts.Logical);
        return x == null ? null : [{ x: x as number, y: 0 }];
      }
      const S: XY[] = [];
      for (const p of d.pts) {
        const s = toScreen(p);
        if (!s) return null;
        S.push(s);
      }
      return S;
    };

    const getHandles = (d: Drawing, S: XY[], plotW: number, plotH: number) => {
      if (d.type === "brush") return [];
      if (d.type === "hline") return [{ x: plotW / 2, y: S[0].y, idx: 0 }];
      if (d.type === "vline") return [{ x: S[0].x, y: plotH / 2, idx: 0 }];
      const hs = S.map((s, idx) => ({ x: s.x, y: s.y, idx }));
      return d.linked ? hs.filter((h) => h.idx > 0) : hs;
    };

    // live trade box: only TP / SL move (price only); the entry is the market price
    const moveLinked = (d: Drawing, idx: number, raw: number) => {
      const entry = d.pts[0].p;
      const isBuy = d.type === "long";
      const abs = Math.abs(entry);
      const decimals =
        abs >= 100 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.1 ? 4 : abs >= 0.01 ? 5 : abs >= 0.001 ? 6 : abs >= 0.0001 ? 7 : 8;
      const minStep = Math.pow(10, -decimals);
      let next = raw;
      if (idx === 1) next = isBuy ? Math.max(entry + minStep, raw) : Math.min(entry - minStep, raw);
      else next = isBuy ? Math.min(entry - minStep, raw) : Math.max(entry + minStep, raw);
      next = Math.max(minStep, Number(next.toFixed(decimals)));
      d.pts[idx] = { ...d.pts[idx], p: next };
      cbRef.current.onLinkedEdit?.(idx === 1 ? { tp: next } : { sl: next });
    };

    const applyHandle = (d: Drawing, idx: number, pt: Pt) => {
      if (isRR(d.type)) {
        if (idx === 0) d.pts[0] = { ...pt };
        else if (idx === 1) {
          d.pts[1] = { ...pt };
          d.pts[2] = { ...d.pts[2], t: pt.t };
        } else {
          d.pts[2] = { ...pt };
          d.pts[1] = { ...d.pts[1], t: pt.t };
        }
      } else d.pts[idx] = { ...pt };
    };

    /* ---- hit testing ---- */

    const hitDrawing = (d: Drawing, x: number, y: number): boolean => {
      const S = screenPts(d);
      if (!S) return false;
      const TOL = 7;
      const inBox = (a: XY, b: XY) =>
        x >= Math.min(a.x, b.x) - 2 && x <= Math.max(a.x, b.x) + 2 && y >= Math.min(a.y, b.y) - 2 && y <= Math.max(a.y, b.y) + 2;

      switch (d.type) {
        case "trend":
        case "arrow":
          return segDist(x, y, S[0].x, S[0].y, S[1].x, S[1].y) < TOL;
        case "ray":
        case "extended": {
          const [a, b] = extendLine(S[0], S[1], d.type === "ray" ? "ray" : "ext");
          return segDist(x, y, a.x, a.y, b.x, b.y) < TOL;
        }
        case "hline":
          return Math.abs(y - S[0].y) < TOL;
        case "vline":
          return Math.abs(x - S[0].x) < TOL;
        case "channel": {
          const off = channelOffset(S);
          return (
            segDist(x, y, S[0].x, S[0].y, S[1].x, S[1].y) < TOL ||
            segDist(x, y, S[0].x, S[0].y + off, S[1].x, S[1].y + off) < TOL
          );
        }
        case "fib": {
          const x1 = Math.min(S[0].x, S[1].x);
          const x2 = Math.max(S[0].x, S[1].x);
          if (x < x1 - TOL || x > x2 + TOL) return false;
          return FIB_LEVELS.some((l) => Math.abs(y - (S[1].y + (S[0].y - S[1].y) * l)) < TOL);
        }
        case "rect":
        case "liquidity":
        case "measure":
          return inBox(S[0], S[1]);
        case "long":
        case "short": {
          const ys = [S[0].y, S[1].y, S[2].y];
          return (
            x >= Math.min(S[0].x, S[1].x) &&
            x <= Math.max(S[0].x, S[1].x) &&
            y >= Math.min(...ys) &&
            y <= Math.max(...ys)
          );
        }
        case "ellipse": {
          const cx = (S[0].x + S[1].x) / 2;
          const cy = (S[0].y + S[1].y) / 2;
          const rx = Math.abs(S[1].x - S[0].x) / 2 + 3;
          const ry = Math.abs(S[1].y - S[0].y) / 2 + 3;
          return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
        }
        case "brush":
          for (let i = 1; i < S.length; i++) {
            if (segDist(x, y, S[i - 1].x, S[i - 1].y, S[i].x, S[i].y) < TOL) return true;
          }
          return false;
        case "text": {
          const b = textBoxes.get(d.id);
          return !!b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
        }
      }
      return false;
    };

    type Hit = { id: string; handle: number } | null;

    const hitTest = (x: number, y: number): Hit => {
      const { plotW, plotH } = dims();
      const sel = interactive().find((d) => d.id === selectedRef.current);
      if (sel && !sel.locked) {
        const S = screenPts(sel);
        if (S) {
          for (const h of getHandles(sel, S, plotW, plotH)) {
            if (Math.hypot(x - h.x, y - h.y) <= 10) return { id: sel.id, handle: h.idx };
          }
        }
      }
      const list = interactive();
      for (let i = list.length - 1; i >= 0; i--) {
        if (hitDrawing(list[i], x, y)) return { id: list[i].id, handle: -1 };
      }
      return null;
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

    const pill = (
      text: string,
      x: number,
      y: number,
      bg: string,
      fg = "#fff",
      align: "left" | "center" | "right" = "left"
    ) => {
      ctx.font = FONT;
      const pad = 7;
      const tw = ctx.measureText(text).width;
      const bw = tw + pad * 2;
      const bh = 20;
      const bx = align === "left" ? x : align === "center" ? x - bw / 2 : x - bw;
      ctx.fillStyle = bg;
      rr(bx, y - bh / 2, bw, bh, 6);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(text, bx + pad, y + 0.5);
      return { x: bx, y: y - bh / 2, w: bw, h: bh };
    };

    const line = (a: XY, b: XY) => {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };

    const arrowHead = (from: XY, to: XY, size = 9) => {
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      ctx.beginPath();
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x - size * Math.cos(ang - 0.45), to.y - size * Math.sin(ang - 0.45));
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x - size * Math.cos(ang + 0.45), to.y - size * Math.sin(ang + 0.45));
      ctx.stroke();
    };

    const hatch = (color: string) => {
      let p = patterns.get(color);
      if (!p) {
        const c = document.createElement("canvas");
        c.width = c.height = 8;
        const x = c.getContext("2d")!;
        x.strokeStyle = rgba(color, 0.5);
        x.lineWidth = 1;
        x.beginPath();
        x.moveTo(0, 8);
        x.lineTo(8, 0);
        x.moveTo(-2, 2);
        x.lineTo(2, -2);
        x.moveTo(6, 10);
        x.lineTo(10, 6);
        x.stroke();
        p = ctx.createPattern(c, "repeat")!;
        patterns.set(color, p);
      }
      return p;
    };

    const drawOne = (d: Drawing, plotW: number, plotH: number) => {
      const S = screenPts(d);
      if (!S) return;
      const col = d.color;
      ctx.setLineDash([]);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = d.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      switch (d.type) {
        case "brush": {
          ctx.beginPath();
          ctx.moveTo(S[0].x, S[0].y);
          for (let i = 1; i < S.length - 1; i++) {
            ctx.quadraticCurveTo(S[i].x, S[i].y, (S[i].x + S[i + 1].x) / 2, (S[i].y + S[i + 1].y) / 2);
          }
          const tail = S[S.length - 1];
          ctx.lineTo(tail.x, tail.y);
          ctx.stroke();
          break;
        }
        case "trend":
          line(S[0], S[1]);
          break;
        case "arrow":
          line(S[0], S[1]);
          arrowHead(S[0], S[1], 10 + d.width);
          break;
        case "ray":
        case "extended": {
          const [a, b] = extendLine(S[0], S[1], d.type === "ray" ? "ray" : "ext");
          line(a, b);
          break;
        }
        case "hline":
          line({ x: 0, y: S[0].y }, { x: plotW, y: S[0].y });
          break;
        case "vline":
          line({ x: S[0].x, y: 0 }, { x: S[0].x, y: plotH });
          break;
        case "channel": {
          const off = channelOffset(S);
          const a2 = { x: S[0].x, y: S[0].y + off };
          const b2 = { x: S[1].x, y: S[1].y + off };
          ctx.fillStyle = rgba(col, 0.1);
          ctx.beginPath();
          ctx.moveTo(S[0].x, S[0].y);
          ctx.lineTo(S[1].x, S[1].y);
          ctx.lineTo(b2.x, b2.y);
          ctx.lineTo(a2.x, a2.y);
          ctx.closePath();
          ctx.fill();
          line(S[0], S[1]);
          line(a2, b2);
          ctx.setLineDash([5, 5]);
          ctx.globalAlpha = 0.6;
          line({ x: S[0].x, y: S[0].y + off / 2 }, { x: S[1].x, y: S[1].y + off / 2 });
          ctx.globalAlpha = 1;
          break;
        }
        case "fib": {
          const x1 = Math.min(S[0].x, S[1].x);
          const x2 = Math.max(S[0].x, S[1].x);
          const lv = FIB_LEVELS.map((l) => ({
            l,
            y: S[1].y + (S[0].y - S[1].y) * l,
            price: d.pts[1].p + (d.pts[0].p - d.pts[1].p) * l,
          }));
          for (let i = 0; i < lv.length - 1; i++) {
            ctx.fillStyle = rgba(col, i % 2 ? 0.05 : 0.1);
            ctx.fillRect(x1, Math.min(lv[i].y, lv[i + 1].y), x2 - x1, Math.abs(lv[i + 1].y - lv[i].y));
          }
          ctx.lineWidth = 1;
          ctx.font = FONT;
          ctx.textBaseline = "bottom";
          ctx.textAlign = "left";
          for (const v of lv) {
            ctx.strokeStyle = rgba(col, 0.9);
            line({ x: x1, y: v.y }, { x: x2, y: v.y });
            ctx.fillStyle = col;
            ctx.fillText(`${v.l} (${fmtP(v.price)})`, x1 + 5, v.y - 3);
          }
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = rgba(col, 0.7);
          line(S[0], S[1]);
          break;
        }
        case "rect": {
          const x = Math.min(S[0].x, S[1].x);
          const y = Math.min(S[0].y, S[1].y);
          const w = Math.abs(S[1].x - S[0].x);
          const h = Math.abs(S[1].y - S[0].y);
          ctx.fillStyle = rgba(col, 0.14);
          ctx.fillRect(x, y, w, h);
          ctx.strokeRect(x, y, w, h);
          break;
        }
        case "ellipse": {
          const cx = (S[0].x + S[1].x) / 2;
          const cy = (S[0].y + S[1].y) / 2;
          ctx.beginPath();
          ctx.ellipse(cx, cy, Math.max(1, Math.abs(S[1].x - S[0].x) / 2), Math.max(1, Math.abs(S[1].y - S[0].y) / 2), 0, 0, Math.PI * 2);
          ctx.fillStyle = rgba(col, 0.14);
          ctx.fill();
          ctx.stroke();
          break;
        }
        case "liquidity": {
          const x = Math.min(S[0].x, S[1].x);
          const y = Math.min(S[0].y, S[1].y);
          const w = Math.abs(S[1].x - S[0].x);
          const h = Math.abs(S[1].y - S[0].y);
          ctx.fillStyle = rgba(col, 0.08);
          ctx.fillRect(x, y, w, h);
          ctx.fillStyle = hatch(col);
          ctx.fillRect(x, y, w, h);
          ctx.lineWidth = Math.max(1, d.width - 0.5);
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(x, y, w, h);
          // zone stays "live" to the right until it is swept
          ctx.globalAlpha = 0.45;
          ctx.setLineDash([2, 5]);
          line({ x: x + w, y }, { x: plotW, y });
          line({ x: x + w, y: y + h }, { x: plotW, y: y + h });
          ctx.globalAlpha = 1;
          ctx.setLineDash([]);
          pill(d.text || "Liquidity", x + 6, y + 14, rgba(col, 0.9), "#000");
          break;
        }
        case "long":
        case "short": {
          const [e, t, s] = S;
          const xl = Math.min(e.x, t.x);
          const wd = Math.abs(t.x - e.x);
          const en = d.pts[0].p;
          const tpP = d.pts[1].p;
          const slP = d.pts[2].p;
          const reward = Math.abs(tpP - en);
          const risk = Math.abs(en - slP);
          const ratio = risk > 0 ? reward / risk : 0;
          const pct = (p: number) => `${p >= en ? "+" : ""}${(((p - en) / en) * 100).toFixed(2)}%`;

          ctx.fillStyle = "rgba(0,230,118,0.18)";
          ctx.fillRect(xl, Math.min(e.y, t.y), wd, Math.abs(t.y - e.y));
          ctx.fillStyle = "rgba(255,23,68,0.18)";
          ctx.fillRect(xl, Math.min(e.y, s.y), wd, Math.abs(s.y - e.y));

          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "#00E676";
          line({ x: xl, y: t.y }, { x: xl + wd, y: t.y });
          ctx.strokeStyle = "#FF1744";
          line({ x: xl, y: s.y }, { x: xl + wd, y: s.y });
          ctx.strokeStyle = "rgba(255,255,255,0.75)";
          line({ x: xl, y: e.y }, { x: xl + wd, y: e.y });

          const isSelected = selectedRef.current === d.id;
          const isEditing = draftRef.current?.d.id === d.id || (drag?.id === d.id && drag.moved);

          if (isSelected && !isEditing) {
            const mx = xl + wd / 2;
            const tr = d.trade;
            const usd = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} USD`;
            const sideName = d.type === "long" ? "Long" : "Short";
            pill(`Target ${fmtP(tpP)} (${pct(tpP)})${tr ? `  ${usd(tr.tpPnl)}` : ""}`, mx, t.y + (t.y < e.y ? 14 : -14), "rgba(0,230,118,0.92)", "#000", "center");
            pill(`Stop ${fmtP(slP)} (${pct(slP)})${tr ? `  ${usd(tr.slPnl)}` : ""}`, mx, s.y + (s.y < e.y ? 14 : -14), "rgba(255,23,68,0.92)", "#fff", "center");
            const entryLabel = tr
              ? `${sideName}  ${tr.qty}  R:R ${ratio.toFixed(2)}${tr.executed && tr.pnl != null ? `  ${usd(tr.pnl)}` : ""}`
              : `${sideName}   R:R ${ratio.toFixed(2)}`;
            pill(entryLabel, mx, e.y, "#1c1c1c", "#fff", "center");
          }
          break;
        }
        case "measure": {
          const up = d.pts[1].p >= d.pts[0].p;
          const c = up ? "#2962FF" : "#FF1744";
          const x = Math.min(S[0].x, S[1].x);
          const y = Math.min(S[0].y, S[1].y);
          const w = Math.abs(S[1].x - S[0].x);
          const h = Math.abs(S[1].y - S[0].y);
          ctx.fillStyle = rgba(c, 0.14);
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = c;
          ctx.lineWidth = 1.5;
          const mx = x + w / 2;
          const my = y + h / 2;
          line({ x: mx, y: S[0].y }, { x: mx, y: S[1].y });
          arrowHead({ x: mx, y: S[0].y }, { x: mx, y: S[1].y });
          line({ x: S[0].x, y: my }, { x: S[1].x, y: my });
          arrowHead({ x: S[0].x, y: my }, { x: S[1].x, y: my });
          const diff = d.pts[1].p - d.pts[0].p;
          const pctV = (diff / d.pts[0].p) * 100;
          const bars = Math.round((d.pts[1].t - d.pts[0].t) / secsRef.current);
          const sign = diff >= 0 ? "+" : "";
          const l1 = `${sign}${fmtP(diff)} (${sign}${pctV.toFixed(2)}%)`;
          const l2 = `${bars} bars, ${fmtDur(d.pts[1].t - d.pts[0].t)}`;
          const ly = up ? y - 34 : y + h + 8;
          pill(l1, mx, ly + 10, c, "#fff", "center");
          pill(l2, mx, ly + 32, "#1c1c1c", "#fff", "center");
          break;
        }
        case "text": {
          const box = pill(d.text || "Text", S[0].x, S[0].y, rgba(d.color === "#FFFFFF" ? "#2a2a2a" : d.color, 0.95), d.color === "#FFFFFF" ? "#fff" : "#000");
          textBoxes.set(d.id, box);
          break;
        }
      }

      // text label for any line / zone the AI (or a saved drawing) carries
      if (d.text && d.type !== "text" && d.type !== "liquidity" && d.type !== "measure" && d.type !== "brush" && !isRR(d.type)) {
        const fg = LIGHT_COLORS.includes(col.toUpperCase()) ? "#000" : "#fff";
        const bg = rgba(col, 0.92);
        const label = d.text;
        ctx.setLineDash([]);
        if (d.type === "hline") pill(label, plotW - 8, S[0].y - 13, bg, fg, "right");
        else if (d.type === "vline") pill(label, S[0].x + 6, 16, bg, fg);
        else if (d.type === "fib") pill(label, Math.min(S[0].x, S[1].x), Math.min(S[0].y, S[1].y) - 14, bg, fg);
        else if (d.type === "channel") pill(label, S[0].x + 4, S[0].y - 14, bg, fg);
        else if (d.type === "rect" || d.type === "ellipse")
          pill(label, Math.min(S[0].x, S[1].x) + 6, Math.min(S[0].y, S[1].y) + 14, bg, fg);
        else pill(label, (S[0].x + S[1].x) / 2, (S[0].y + S[1].y) / 2 - 14, bg, fg, "center");
      }
      ctx.setLineDash([]);
    };

    const draw = () => {
      const { w, h, plotW, plotH } = dims();
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const base = all();
      const list = draftRef.current ? [...base, draftRef.current.d] : base;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      for (const d of list) drawOne(d, plotW, plotH);
      ctx.restore();

      // price-axis tags for horizontal lines
      for (const d of list) {
        if (d.type !== "hline") continue;
        const S = screenPts(d);
        if (!S || S[0].y < 0 || S[0].y > plotH) continue;
        pill(fmtP(d.pts[0].p), plotW + 2, S[0].y, d.color, d.color === "#FFFFFF" ? "#000" : "#fff");
      }

      // handles for the selected drawing
      const sel = base.find((d) => d.id === selectedRef.current);
      if (sel && !sel.locked) {
        const S = screenPts(sel);
        if (S) {
          for (const hd of getHandles(sel, S, plotW, plotH)) {
            ctx.beginPath();
            ctx.arc(hd.x, hd.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = "#0d0d0d";
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = isRR(sel.type) ? "#fff" : sel.color;
            ctx.setLineDash([]);
            ctx.stroke();
          }
        }
      }
    };

    /* ---- creation flow ---- */

    const finalize = (d: Drawing) => {
      drawingsRef.current = [...drawingsRef.current, d];
      selectedRef.current = d.id;
      if (!stayRef.current) {
        toolRef.current = "cursor";
        setToolState("cursor");
      }
      commit();
    };

    const setDraftPt = (dr: Draft, p: Pt) => {
      const d = dr.d;
      if (isRR(d.type)) {
        d.pts[1] = { t: p.t, p: p.p };
        d.pts[2] = { t: p.t, p: 2 * d.pts[0].p - p.p };
      } else if (d.type === "channel") {
        if (dr.idx === 1) {
          d.pts[1] = { ...p };
          d.pts[2] = { ...p };
        } else d.pts[2] = { ...p };
      } else d.pts[dr.idx] = { ...p };
    };

    const advance = (dr: Draft, p: Pt) => {
      setDraftPt(dr, p);
      dr.idx++;
      dr.gesture = false;
      if (dr.idx >= dr.need) {
        if (isRR(dr.d.type)) {
          const entry = dr.d.pts[0];
          if (Math.abs(dr.d.pts[1].t - entry.t) < secsRef.current) {
            const endT = entry.t + secsRef.current * 20;
            dr.d.pts[1] = { ...dr.d.pts[1], t: endT };
            dr.d.pts[2] = { ...dr.d.pts[2], t: endT };
          }
          if (Math.abs(dr.d.pts[1].p - entry.p) / entry.p < 0.0005) {
            const isLong = dr.d.type === "long";
            dr.d.pts[1] = { ...dr.d.pts[1], p: entry.p * (isLong ? 1.01 : 0.99) };
            dr.d.pts[2] = { ...dr.d.pts[2], p: entry.p * (isLong ? 0.99 : 1.01) };
          }
        }
        draftRef.current = null;
        finalize(dr.d);
      }
      dirtyRef.current = true;
    };

    const toolDown = (p: Pt, x: number, y: number) => {
      const tl = toolRef.current as DrawTool;
      const meta = TOOL_META[tl];
      const dr = draftRef.current;
      if (dr) {
        advance(dr, p);
        return;
      }
      if (tl === "brush") {
        const bd: Drawing = { id: uid(), type: "brush", pts: [{ ...p }], color: meta.color, width: 2 };
        draftRef.current = { d: bd, idx: 1, need: 0, downX: x, downY: y, gesture: true, brush: true, lastX: x, lastY: y };
        dirtyRef.current = true;
        return;
      }
      const n = tl === "channel" || isRR(tl) ? 3 : meta.clicks === 1 ? 1 : 2;
      const d: Drawing = {
        id: uid(),
        type: tl,
        pts: Array.from({ length: n }, () => ({ ...p })),
        color: meta.color,
        width: 2,
      };
      if (tl === "text") {
        toolRef.current = "cursor";
        setToolState("cursor");
        setTextDraft({ pt: p, initial: "" });
        dirtyRef.current = true;
        return;
      }
      if (meta.clicks === 1) {
        finalize(d);
        return;
      }
      draftRef.current = { d, idx: 1, need: meta.clicks, downX: x, downY: y, gesture: true };
      dirtyRef.current = true;
    };

    /* ---- pointer / keyboard ---- */

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const { x, y } = rel(e);
      const { plotW, plotH } = dims();
      if (x > plotW || y > plotH) return; // axes belong to the chart

      if (toolRef.current !== "cursor") {
        const p = fromScreen(x, y, magnetRef.current && toolRef.current !== "brush");
        if (!p) return;
        swallow = true;
        e.preventDefault();
        e.stopPropagation();
        toolDown(p, x, y);
        return;
      }

      const hit = hitTest(x, y);
      if (!hit) {
        if (selectedRef.current) {
          selectedRef.current = null;
          bump();
        }
        return;
      }
      swallow = true;
      e.preventDefault();
      e.stopPropagation();
      if (selectedRef.current !== hit.id) {
        selectedRef.current = hit.id;
        bump();
      }
      const d = all().find((q) => q.id === hit.id)!;
      const startP = fromScreen(x, y, false);
      if (!d.locked && startP && (!d.linked || hit.handle > 0)) {
        drag = {
          id: d.id,
          handle: hit.handle,
          startPts: d.pts.map((q) => ({ ...q })),
          startP,
          sx: x,
          sy: y,
          moved: false,
          linked: !!d.linked,
        };
      }
      dirtyRef.current = true;
    };

    const swallowLegacy = (e: Event) => {
      if (swallow) e.stopPropagation();
    };

    const onMove = (e: PointerEvent) => {
      const { x, y } = rel(e);

      if (drag) {
        const d = all().find((q) => q.id === drag!.id);
        if (!d) return;
        if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < 3) return;
        if (d.linked) {
          const price = series.coordinateToPrice(y) as number | null;
          if (price == null) return;
          drag.moved = true;
          moveLinked(d, drag.handle, price);
          dirtyRef.current = true;
          return;
        }
        if (drag.handle >= 0) {
          const p = fromScreen(x, y, magnetRef.current);
          if (!p) return;
          applyHandle(d, drag.handle, p);
        } else {
          const cur = fromScreen(x, y, false);
          if (!cur) return;
          const dt = cur.t - drag.startP.t;
          const dp = cur.p - drag.startP.p;
          d.pts = drag.startPts.map((q) => ({ t: q.t + dt, p: q.p + dp }));
        }
        drag.moved = true;
        dirtyRef.current = true;
        return;
      }

      const dr = draftRef.current;
      if (dr) {
        if (dr.brush) {
          if (Math.hypot(x - (dr.lastX ?? x), y - (dr.lastY ?? y)) > 2.5) {
            const bp = fromScreen(x, y, false);
            if (bp) {
              dr.d.pts.push(bp);
              dr.lastX = x;
              dr.lastY = y;
              dirtyRef.current = true;
            }
          }
          return;
        }
        const p = fromScreen(x, y, magnetRef.current);
        if (p) {
          setDraftPt(dr, p);
          dirtyRef.current = true;
        }
        return;
      }

      if (toolRef.current === "cursor") {
        const inside = container.contains(e.target as Node);
        container.classList.toggle("dt-hover", inside && !!hitTest(x, y));
      } else container.classList.remove("dt-hover");
    };

    const onUp = (e: PointerEvent) => {
      swallow = false;
      const { x, y } = rel(e);

      if (drag) {
        if (drag.moved && !drag.linked) commit();
        drag = null;
        dirtyRef.current = true;
        return;
      }

      const dr = draftRef.current;
      if (dr && dr.brush) {
        draftRef.current = null;
        if (dr.d.pts.length >= 2) finalize(dr.d);
        else dirtyRef.current = true;
        return;
      }
      if (dr && dr.gesture) {
        // click-drag creation: releasing after a drag places the second point
        if (dr.idx === 1 && Math.hypot(x - dr.downX, y - dr.downY) > 8) {
          const p = fromScreen(x, y, magnetRef.current);
          if (p) advance(dr, p);
        }
        dr.gesture = false;
      }
    };

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement | null)?.isContentEditable) return;

      if (e.key === "Escape") {
        draftRef.current = null;
        if (toolRef.current !== "cursor") {
          toolRef.current = "cursor";
          setToolState("cursor");
        }
        if (selectedRef.current) selectedRef.current = null;
        bump();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedRef.current) {
        const d = all().find((q) => q.id === selectedRef.current);
        if (d && (!d.locked || d.linked)) {
          e.preventDefault();
          removeSelected();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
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

  const selected =
    (selectedRef.current === LINKED_ID
      ? linkedRef.current
      : drawingsRef.current.find((d) => d.id === selectedRef.current)) ?? null;

  return {
    tool,
    setTool,
    magnet,
    setMagnet,
    stay,
    setStay,
    locked,
    setLocked,
    hidden,
    setHidden,
    selected,
    updateSelected,
    removeSelected,
    clearAll,
    undo,
    redo,
    count: drawingsRef.current.length,
    setLinkedTrade,
    closeLinked,
    applyAiDrawings,
    textDraft,
    submitText,
    cancelText,
    editText,
  };
}

/* ---- toolbar UI ---- */

type DrawingApi = ReturnType<typeof useDrawingTools>;

const tbBtn =
  "relative flex items-center justify-center w-9 h-9 shrink-0 rounded-lg text-white/60 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer";
const tbActive = "bg-zinc-900 text-white hover:bg-zinc-800 hover:text-white";
const tbDivider = "shrink-0 w-px h-6 mx-1 bg-white/10 md:w-6 md:h-px md:mx-0 md:my-1";
const LIGHT_SWATCHES = ["#FFFFFF", "#00E676", "#FFB300", "#00B8D4"];

function useIsDesktop() {
  const [desktop, setDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return desktop;
}

const COLLAPSE_KEY = "richacle:toolbar:collapsed";

const DrawingToolbar = memo(function DrawingToolbar({ api }: { api: DrawingApi }) {
  const isDesktop = useIsDesktop();
  const [collapsed, setCollapsed] = useState(false);
  const [lastInGroup, setLastInGroup] = useState<Record<string, DrawTool>>(() =>
    Object.fromEntries(TOOL_GROUPS.map((g) => [g.id, g.tools[0]]))
  );
  const [flyout, setFlyout] = useState<{ id: string; top: number; left: number } | null>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {}
  }, []);

  useEffect(() => {
    if (!flyout) return;
    const handler = (e: Event) => {
      const t = e.target as Node;
      if (flyRef.current?.contains(t) || barRef.current?.contains(t)) return;
      setFlyout(null);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
    };
  }, [flyout]);

  const toggleBar = () => {
    setFlyout(null);
    if (!collapsed) api.setTool("cursor");
    setCollapsed((v) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, v ? "0" : "1");
      } catch {}
      return !v;
    });
  };

  const pick = (groupId: string, t: DrawTool) => {
    setLastInGroup((p) => ({ ...p, [groupId]: t }));
    api.setTool(api.tool === t ? "cursor" : t);
    setFlyout(null);
  };

  const openFlyout = (id: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (flyout?.id === id) return setFlyout(null);
    const r = e.currentTarget.getBoundingClientRect();
    if (isDesktop) {
      setFlyout({ id, top: Math.max(8, Math.min(r.top - 6, window.innerHeight - 280)), left: r.right + 10 });
    } else {
      setFlyout({ id, top: r.bottom + 8, left: Math.max(8, Math.min(r.left - 20, window.innerWidth - 232)) });
    }
  };

  const group = TOOL_GROUPS.find((g) => g.id === flyout?.id);
  const pos = "absolute z-20 left-0 top-[72px]";

  if (collapsed) {
    return (
      <div className={cn(pos, "p-1 rounded-xl bg-[#0d0d0d] shadow-2xl")}>
        <button title="Show drawing tools" aria-label="Show drawing tools" onClick={toggleBar} className={tbBtn}>
          <ToolIcon id="trend" />
        </button>
      </div>
    );
  }

  const util = (active: boolean, onClick: () => void, title: string, icon: React.ReactNode, danger?: boolean) => (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(tbBtn, active && tbActive, danger && "hover:text-[#FF1744]")}
    >
      {icon}
    </button>
  );

  return (
    <>
      <div
        ref={barRef}
        className={cn(
  pos,
  "flex flex-col items-center gap-0.5 p-1 rounded-2xl bg-[#0d0d0d] shadow-2xl dt-noscroll",
  "overflow-x-hidden overflow-y-auto",
  "max-w-[calc(100%-1rem)] md:max-w-none",
  "max-h-[calc(100%-96px)]"
)}
      >
        <button title="Hide toolbar" aria-label="Hide toolbar" onClick={toggleBar} className={tbBtn}>
          <ChevronLeft size={17} />
        </button>

        <div className={tbDivider} />

        <button
          title="Cursor (Esc)"
          aria-label="Cursor"
          onClick={() => api.setTool("cursor")}
          className={cn(tbBtn, api.tool === "cursor" && tbActive)}
        >
          <ToolIcon id="cursor" />
        </button>

        <div className={tbDivider} />

        {TOOL_GROUPS.map((g) => {
          const current = lastInGroup[g.id];
          const active = g.tools.includes(api.tool as DrawTool);
          const shown = active ? (api.tool as DrawTool) : current;
          const multi = g.tools.length > 1;
          return (
            <div key={g.id} className="flex items-center shrink-0">
              <button
                title={TOOL_META[shown].label}
                aria-label={TOOL_META[shown].label}
                onClick={() => pick(g.id, shown)}
                className={cn(tbBtn, multi && "rounded-r-none", active && tbActive)}
              >
                <ToolIcon id={shown} />
              </button>
              {multi && (
                <button
                  aria-label={`${g.label} menu`}
                  onClick={(e) => openFlyout(g.id, e)}
                  className={cn(
                    "h-9 w-4 flex items-center justify-center rounded-r-lg text-white/30 hover:text-white hover:bg-zinc-900 cursor-pointer transition-colors",
                    active && "bg-zinc-900 text-white/80"
                  )}
                >
                  <ChevronRight size={11} className="rotate-90 md:rotate-0" />
                </button>
              )}
            </div>
          );
        })}

        <div className={tbDivider} />

        {util(api.magnet, () => api.setMagnet(!api.magnet), "Magnet (snap to OHLC)", <Magnet size={17} />)}
        {util(
          api.stay,
          () => api.setStay(!api.stay),
          "Keep drawing",
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 19L19 5" />
            <circle cx="5" cy="19" r="1.8" />
            <path d="M15 19h6M18 16v6" />
          </svg>
        )}
        {util(api.locked, () => api.setLocked(!api.locked), api.locked ? "Unlock drawings" : "Lock drawings", api.locked ? <Lock size={17} /> : <Unlock size={17} />)}
        {util(api.hidden, () => api.setHidden(!api.hidden), api.hidden ? "Show drawings" : "Hide drawings", api.hidden ? <EyeOff size={17} /> : <Eye size={17} />)}

        <div className={tbDivider} />

        {util(false, api.undo, "Undo (Ctrl+Z)", <Undo2 size={17} />)}
        {util(false, api.redo, "Redo (Ctrl+Shift+Z)", <Redo2 size={17} />)}
        {util(false, api.clearAll, "Remove all drawings", <Trash2 size={17} />, true)}
      </div>

      {flyout && group && (
        <div
          ref={flyRef}
          style={{ top: flyout.top, left: flyout.left }}
          className="fixed z-50 w-56 rounded-xl bg-[#0d0d0d] shadow-2xl p-1.5"
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-white/35">{group.label}</div>
          {group.tools.map((t) => (
            <button
              key={t}
              onClick={() => pick(group.id, t)}
              className={cn(
                "w-full flex items-center gap-3 px-2.5 py-2.5 rounded-lg text-left text-[13px] font-medium text-white/80 hover:bg-zinc-900 hover:text-white transition-colors cursor-pointer",
                api.tool === t && "bg-zinc-900 text-white"
              )}
            >
              <ToolIcon id={t} size={17} />
              <span className="flex-1">{TOOL_META[t].label}</span>
              {api.tool === t && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
    </>
  );
});

const dockPos =
  "absolute inset-x-0 mx-auto w-fit bottom-10 md:bottom-12 max-w-[calc(100%-1rem)] rounded-2xl bg-[#0d0d0d] shadow-2xl";

const DrawingStyleBar = memo(function DrawingStyleBar({ api }: { api: DrawingApi }) {
  const d = api.selected;
  if (!d || api.textDraft) return null;

  if (d.linked && d.trade) {
    return (
      <div className={cn(dockPos, "z-20 flex items-center gap-1 p-1.5 overflow-x-auto dt-noscroll")}>
        <span className="px-2 shrink-0 text-[11px] font-semibold text-white/50 whitespace-nowrap">
          Trade position, {d.type === "long" ? "Long" : "Short"}
        </span>
        <div className="shrink-0 w-px h-5 bg-white/10 mx-1" />
        {d.trade.executed ? (
          <button
            onClick={api.closeLinked}
            disabled={!d.trade.canClose}
            className="px-3 h-8 shrink-0 rounded-lg text-[12px] font-semibold text-white/80 hover:bg-zinc-800 hover:text-[#FF1744] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Close position
          </button>
        ) : (
          <>
            {!d.locked && (
              <span className="px-2 shrink-0 text-[11px] text-white/40 whitespace-nowrap hidden sm:inline">
                Drag target or stop to adjust
              </span>
            )}
            <button
              title="Remove (Del)"
              aria-label="Remove trade box"
              onClick={api.removeSelected}
              className={cn(tbBtn, "w-8 h-8 hover:text-[#FF1744]")}
            >
              <Trash2 size={15} />
            </button>
          </>
        )}
      </div>
    );
  }

  const colorable = !isRR(d.type) && d.type !== "measure";
  const widthable = !isRR(d.type) && d.type !== "text" && d.type !== "measure";

  return (
    <div className={cn(dockPos, "z-20 flex items-center gap-1 p-1.5 overflow-x-auto dt-noscroll")}>
      <span className="px-2 shrink-0 text-[11px] font-semibold text-white/50 whitespace-nowrap">
        {TOOL_META[d.type].label}
      </span>

      {colorable && (
        <>
          <div className="shrink-0 w-px h-5 bg-white/10 mx-1" />
          <div className="flex items-center gap-1.5 px-1 shrink-0">
            {PALETTE.map((c) => (
              <button
                key={c}
                aria-label={`Color ${c}`}
                disabled={d.locked}
                onClick={() => api.updateSelected({ color: c })}
                style={{ background: c }}
                className="w-6 h-6 shrink-0 rounded-md flex items-center justify-center cursor-pointer transition-transform hover:scale-110 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {d.color === c && (
                  <Check size={14} strokeWidth={3} className={LIGHT_SWATCHES.includes(c) ? "text-black" : "text-white"} />
                )}
              </button>
            ))}
          </div>
        </>
      )}

      {widthable && (
        <>
          <div className="shrink-0 w-px h-5 bg-white/10 mx-1" />
          <div className="flex items-center shrink-0">
            {[1, 2, 3, 4].map((w) => (
              <button
                key={w}
                aria-label={`Width ${w}`}
                disabled={d.locked}
                onClick={() => api.updateSelected({ width: w })}
                className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer hover:bg-zinc-800 disabled:opacity-40 disabled:cursor-not-allowed",
                  d.width === w && "bg-zinc-600 hover:bg-zinc-600"
                )}
              >
                <span className="block w-4 rounded-sm bg-white" style={{ height: w }} />
              </button>
            ))}
          </div>
        </>
      )}

      {d.type === "text" && (
        <button
          disabled={d.locked}
          onClick={api.editText}
          className="px-3 h-8 shrink-0 rounded-lg text-[12px] font-semibold text-white/80 hover:bg-zinc-800 hover:text-white cursor-pointer disabled:opacity-40"
        >
          Edit
        </button>
      )}

      <div className="shrink-0 w-px h-5 bg-white/10 mx-1" />
      <button
        title={d.locked ? "Unlock" : "Lock"}
        onClick={() => api.updateSelected({ locked: !d.locked })}
        className={cn(tbBtn, "w-8 h-8", d.locked && tbActive)}
      >
        {d.locked ? <Lock size={15} /> : <Unlock size={15} />}
      </button>
      <button
        title="Delete (Del)"
        disabled={d.locked}
        onClick={api.removeSelected}
        className={cn(tbBtn, "w-8 h-8 hover:text-[#FF1744] disabled:opacity-40 disabled:cursor-not-allowed")}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
});

const TextEditor = memo(function TextEditor({ api }: { api: DrawingApi }) {
  const td = api.textDraft;
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!td) return;
    setValue(td.initial);
    const id = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(id);
  }, [td]);

  if (!td) return null;

  return (
    <div className={cn(dockPos, "z-30 flex items-center gap-1.5 p-1.5")}>
      <input
        ref={inputRef}
        value={value}
        maxLength={120}
        placeholder="Type your note"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            api.submitText(value);
          } else if (e.key === "Escape") api.cancelText();
        }}
        className="h-9 w-48 sm:w-64 md:w-72 min-w-0 px-3 rounded-lg bg-zinc-900 text-[16px] md:text-[13px] text-white placeholder:text-white/30 outline-none"
      />
      <button
        onClick={api.cancelText}
        className="h-9 px-3 shrink-0 rounded-lg text-[12px] font-semibold text-white/60 hover:text-white hover:bg-zinc-800 cursor-pointer"
      >
        Cancel
      </button>
      <button
        onClick={() => api.submitText(value)}
        disabled={!value.trim()}
        className="h-9 px-4 shrink-0 rounded-lg text-[12px] font-semibold bg-zinc-600 text-white hover:bg-zinc-500 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        {td.editId ? "Save" : "Add"}
      </button>
    </div>
  );
});

/* =====================================================================
   INDICATORS  (overlays + RSI / MACD panes on the same chart)
   ===================================================================== */

type FlagId = "vol" | "bb" | "vwap" | "rsi" | "macd";

interface IndicatorState {
  vol: boolean;
  bb: boolean;
  vwap: boolean;
  rsi: boolean;
  macd: boolean;
  ema: number[]; // any periods, e.g. [9, 21]
  sma: number[];
}

const INDICATOR_DEFAULTS: IndicatorState = {
  vol: false,
  bb: false,
  vwap: false,
  rsi: false,
  macd: false,
  ema: [],
  sma: [],
};

const MA_PRESETS = { ema: [9, 21, 50, 200], sma: [20] };
const MA_COLORS: Record<number, string> = {
  9: "#FFB300",
  12: "#FF5252", // <-- add any period + hex color
  20: "#FFB300",
  21: "#2962FF",
  50: "#00B8D4",
  200: "#E040FB",
};
const MA_FALLBACK = ["#B388FF", "#FF9100", "#00B8D4", "#FFB300"];
const maColor = (n: number) => MA_COLORS[n] ?? MA_FALLBACK[n % MA_FALLBACK.length];

const FLAG_ROWS: { id: FlagId; label: string; group: "Overlays" | "Panels"; color: string }[] = [
  { id: "bb", label: "Bollinger Bands 20, 2", group: "Overlays", color: "#00B8D4" },
  { id: "vwap", label: "VWAP (daily)", group: "Overlays", color: "#FF9100" },
  { id: "vol", label: "Volume", group: "Panels", color: "#00E676" },
  { id: "rsi", label: "RSI 14", group: "Panels", color: "#B388FF" },
  { id: "macd", label: "MACD 12, 26, 9", group: "Panels", color: "#2962FF" },
];

type Num = number | null;

const calcSma = (v: number[], n: number): Num[] => {
  const out: Num[] = Array(v.length).fill(null);
  let s = 0;
  for (let i = 0; i < v.length; i++) {
    s += v[i];
    if (i >= n) s -= v[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
};

const calcEma = (v: Num[], n: number): Num[] => {
  const out: Num[] = Array(v.length).fill(null);
  const k = 2 / (n + 1);
  const seed: number[] = [];
  let prev: number | null = null;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x == null) continue;
    if (prev == null) {
      seed.push(x);
      if (seed.length === n) {
        prev = seed.reduce((a, b) => a + b, 0) / n;
        out[i] = prev;
      }
    } else {
      prev = x * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
};

const calcRsi = (v: number[], n = 14): Num[] => {
  const out: Num[] = Array(v.length).fill(null);
  if (v.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = v[i] - v[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
};

const PANEL_H = 0.2;

function useIndicators(
  chartRef: React.MutableRefObject<LightweightCharts.IChartApi | null>,
  seriesRef: React.MutableRefObject<LightweightCharts.ISeriesApi<"Candlestick"> | null>,
  candlesRef: React.MutableRefObject<Candle[]>
) {
  const [state, setState] = useState<IndicatorState>(INDICATOR_DEFAULTS);
  const [values, setValues] = useState<{ rsi?: number; macd?: number; signal?: number; hist?: number }>({});
  const stateRef = useRef(state);
  stateRef.current = state;

  const seriesMap = useRef<Record<string, LightweightCharts.ISeriesApi<any>>>({});
  const ownerChart = useRef<LightweightCharts.IChartApi | null>(null);

  const sync = useCallback(() => {
    const chart = chartRef.current;
    const main = seriesRef.current;
    if (!chart || !main) return;

    if (ownerChart.current !== chart) {
      seriesMap.current = {};
      ownerChart.current = chart;
    }

    const on = stateRef.current;
    const map = seriesMap.current;
    const c = candlesRef.current;

    const panels = (["rsi", "macd"] as const).filter((k) => on[k]);
    const n = panels.length;

    main.priceScale().applyOptions({
      scaleMargins: { top: 0.12, bottom: 0.08 + PANEL_H * n + (on.vol ? 0.1 : 0) },
    });

    const ensure = (key: string, enabled: boolean, make: () => LightweightCharts.ISeriesApi<any>) => {
      if (enabled && !map[key]) map[key] = make();
      if (!enabled && map[key]) {
        try {
          chart.removeSeries(map[key]);
        } catch {}
        delete map[key];
      }
      return map[key];
    };

    const line = (color: string, scaleId?: string, width: 1 | 2 = 1) => () =>
      chart.addLineSeries({
        color,
        lineWidth: width,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        ...(scaleId ? { priceScaleId: scaleId } : {}),
      });

    const toLine = (arr: Num[]) => {
      const out: { time: LightweightCharts.UTCTimestamp; value: number }[] = [];
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (v != null && c[i]) out.push({ time: c[i].time, value: v });
      }
      return out;
    };

    const closes = c.map((x) => x.close);

    /* moving averages: any period, created and removed on demand */
    const wantMa = new Set<string>([...on.ema.map((p) => `ema${p}`), ...on.sma.map((p) => `sma${p}`)]);
    for (const key of Object.keys(map)) {
      if (/^(ema|sma)\d+$/.test(key) && !wantMa.has(key)) {
        try {
          chart.removeSeries(map[key]);
        } catch {}
        delete map[key];
      }
    }
    for (const p of on.ema) ensure(`ema${p}`, true, line(maColor(p)))?.setData(toLine(calcEma(closes, p)));
    for (const p of on.sma) ensure(`sma${p}`, true, line(maColor(p)))?.setData(toLine(calcSma(closes, p)));

    const bbU = ensure("bbU", on.bb, line("#00B8D4"));
    const bbM = ensure("bbM", on.bb, line("rgba(0,184,212,0.5)"));
    const bbL = ensure("bbL", on.bb, line("#00B8D4"));
    if (on.bb && bbU && bbM && bbL) {
      const mid = calcSma(closes, 20);
      const up: Num[] = [];
      const lo: Num[] = [];
      for (let i = 0; i < closes.length; i++) {
        const m = mid[i];
        if (m == null) {
          up.push(null);
          lo.push(null);
          continue;
        }
        let sq = 0;
        for (let j = i - 19; j <= i; j++) sq += (closes[j] - m) ** 2;
        const sd = Math.sqrt(sq / 20);
        up.push(m + 2 * sd);
        lo.push(m - 2 * sd);
      }
      bbU.setData(toLine(up));
      bbM.setData(toLine(mid));
      bbL.setData(toLine(lo));
    }

    const vw = ensure("vwap", on.vwap, line("#FF9100"));
    if (on.vwap && vw) {
      const out: Num[] = [];
      let pv = 0;
      let vv = 0;
      let day = -1;
      for (const x of c) {
        const d = Math.floor(x.time / 86400);
        if (d !== day) {
          day = d;
          pv = 0;
          vv = 0;
        }
        pv += ((x.high + x.low + x.close) / 3) * x.volume;
        vv += x.volume;
        out.push(vv > 0 ? pv / vv : null);
      }
      vw.setData(toLine(out));
    }

    /* volume (overlay at the bottom of the main region) */
    const vol = ensure("vol", on.vol, () =>
      chart.addHistogramSeries({
        priceFormat: { type: "volume" },
        priceScaleId: "vol",
        priceLineVisible: false,
        lastValueVisible: false,
      })
    );
    if (on.vol && vol) {
      chart.priceScale("vol").applyOptions({
        scaleMargins: { top: 1 - PANEL_H * n - 0.12, bottom: PANEL_H * n },
      });
      vol.setData(
        c.map((x) => ({
          time: x.time,
          value: x.volume,
          color: x.close >= x.open ? "rgba(0,230,118,0.35)" : "rgba(255,23,68,0.35)",
        }))
      );
    }

    /* separate panes: RSI / MACD */
    const region = (id: "rsi" | "macd") => {
      const i = panels.indexOf(id);
      const top = 1 - PANEL_H * (n - i);
      return { top: top + 0.025, bottom: 1 - (top + PANEL_H) + 0.01 };
    };

    const rsiS = ensure("rsi", on.rsi, () => {
      const s = chart.addLineSeries({
        color: "#B388FF",
        lineWidth: 1,
        priceScaleId: "rsi",
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
      });
      s.createPriceLine({ price: 70, color: "rgba(255,255,255,0.25)", lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false });
      s.createPriceLine({ price: 30, color: "rgba(255,255,255,0.25)", lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: false });
      return s;
    });
    let lastRsi: number | undefined;
    if (on.rsi && rsiS) {
      chart.priceScale("rsi").applyOptions({ scaleMargins: region("rsi") });
      const r = calcRsi(closes, 14);
      rsiS.setData(toLine(r));
      lastRsi = r[r.length - 1] ?? undefined;
    }

    const mH = ensure("macdH", on.macd, () =>
      chart.addHistogramSeries({ priceScaleId: "macd", priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision: 4, minMove: 0.0001 } })
    );
    const mL = ensure("macdL", on.macd, line("#2962FF", "macd"));
    const mS = ensure("macdS", on.macd, line("#FF9100", "macd"));
    let lm: Num = null;
    let ls: Num = null;
    let lh: Num = null;
    if (on.macd && mH && mL && mS) {
      chart.priceScale("macd").applyOptions({ scaleMargins: region("macd") });
      const e12 = calcEma(closes, 12);
      const e26 = calcEma(closes, 26);
      const macd: Num[] = e12.map((v, i) => (v != null && e26[i] != null ? v - (e26[i] as number) : null));
      const sig = calcEma(macd, 9);
      const hist: Num[] = macd.map((v, i) => (v != null && sig[i] != null ? v - (sig[i] as number) : null));
      mL.setData(toLine(macd));
      mS.setData(toLine(sig));
      mH.setData(
        hist
          .map((v, i) =>
            v != null && c[i]
              ? { time: c[i].time, value: v, color: v >= 0 ? "rgba(0,230,118,0.6)" : "rgba(255,23,68,0.6)" }
              : null
          )
          .filter(Boolean) as { time: LightweightCharts.UTCTimestamp; value: number; color: string }[]
      );
      lm = macd[macd.length - 1];
      ls = sig[sig.length - 1];
      lh = hist[hist.length - 1];
    }

    setValues((prev) => {
      const next = { rsi: lastRsi, macd: lm ?? undefined, signal: ls ?? undefined, hist: lh ?? undefined };
      return prev.rsi === next.rsi && prev.macd === next.macd && prev.signal === next.signal && prev.hist === next.hist
        ? prev
        : next;
    });
  }, [chartRef, seriesRef, candlesRef]);

  useEffect(() => {
    sync();
  }, [state, sync]);

  const toggleFlag = useCallback((id: FlagId) => setState((s) => ({ ...s, [id]: !s[id] })), []);

  const toggleMa = useCallback(
    (kind: "ema" | "sma", p: number) =>
      setState((s) => ({
        ...s,
        [kind]: s[kind].includes(p) ? s[kind].filter((x) => x !== p) : [...s[kind], p].sort((a, b) => a - b),
      })),
    []
  );

  // AI sets the whole indicator selection at once
  const apply = useCallback((ai: NonNullable<AiChart["indicators"]>) => {
    const clean = (a?: number[]) =>
      Array.from(new Set((a ?? []).map((x) => Math.round(Number(x))).filter((x) => x >= 2 && x <= 400)))
        .sort((x, y) => x - y)
        .slice(0, 4);
    setState({
      vol: !!ai.vol,
      bb: !!ai.bb,
      vwap: !!ai.vwap,
      rsi: !!ai.rsi,
      macd: !!ai.macd,
      ema: clean(ai.ema),
      sma: clean(ai.sma),
    });
  }, []);

  const panels = (["rsi", "macd"] as const)
    .filter((k) => state[k])
    .map((id, i, arr) => ({
      id,
      top: 1 - PANEL_H * (arr.length - i),
      height: PANEL_H,
    }));

  return { state, toggleFlag, toggleMa, apply, sync, values, panels };
}

const IndicatorMenu = memo(function IndicatorMenu({
  state,
  onToggleFlag,
  onToggleMa,
}: {
  state: IndicatorState;
  onToggleFlag: (id: FlagId) => void;
  onToggleMa: (kind: "ema" | "sma", p: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0, width: 272 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", outside);
    document.addEventListener("touchstart", outside, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("touchstart", outside);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const width = Math.min(272, window.innerWidth - 16);
      setPos({
        top: r.bottom + 8,
        left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
        width,
      });
    }
    setOpen((v) => !v);
  };

  const emaList = Array.from(new Set([...MA_PRESETS.ema, ...state.ema])).sort((a, b) => a - b);
  const smaList = Array.from(new Set([...MA_PRESETS.sma, ...state.sma])).sort((a, b) => a - b);

  const overlays = [
    ...emaList.map((p) => ({ key: `ema${p}`, label: `EMA ${p}`, color: maColor(p), on: state.ema.includes(p), toggle: () => onToggleMa("ema", p) })),
    ...smaList.map((p) => ({ key: `sma${p}`, label: `SMA ${p}`, color: maColor(p), on: state.sma.includes(p), toggle: () => onToggleMa("sma", p) })),
    ...FLAG_ROWS.filter((r) => r.group === "Overlays").map((r) => ({
      key: r.id,
      label: r.label,
      color: r.color,
      on: state[r.id],
      toggle: () => onToggleFlag(r.id),
    })),
  ];
  const panelRows = FLAG_ROWS.filter((r) => r.group === "Panels").map((r) => ({
    key: r.id,
    label: r.label,
    color: r.color,
    on: state[r.id],
    toggle: () => onToggleFlag(r.id),
  }));

  const renderRows = (rows: { key: string; label: string; color: string; on: boolean; toggle: () => void }[]) =>
    rows.map((row) => (
      <button
        key={row.key}
        onClick={row.toggle}
        className={cn(
          "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-[13px] font-medium text-white/80 hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer",
          row.on && "bg-zinc-900 text-white"
        )}
      >
        {row.color && <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: row.color }} />}

        <span className="flex-1">{row.label}</span>
        {row.on && <Check size={14} />}
      </button>
    ));

  return (
    <div className="relative pointer-events-auto">
      <button
        ref={btnRef}
        onClick={toggleOpen}
        className={cn(
          "flex items-center gap-1.5 p-2 text-[11px] font-semibold text-white/70 hover:text-white transition-colors cursor-pointer",
          open && "text-white"
        )}
      >
        <Activity size={14} />
        <span className="hidden sm:inline">Indicators</span>
      </button>

      {open && (
        <div
          ref={menuRef}
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: `calc(100vh - ${pos.top + 16}px)` }}
          className="fixed z-50 flex flex-col gap-1 overflow-y-auto dt-noscroll rounded-2xl bg-[#0d0d0d] shadow-2xl p-1.5"
        >
          <div className="px-3 pt-2 pb-1 text-[11px] font-semibold text-white/35">Overlays</div>
          {renderRows(overlays)}
          <div className="px-3 pt-2 pb-1 text-[11px] font-semibold text-white/35">Panels</div>
          {renderRows(panelRows)}
        </div>
      )}
    </div>
  );
});

/* ───────────────────────── CHART ───────────────────────── */

const AdvancedChart = memo(function AdvancedChart({
  tradeLines,
  aiChart = null,
  onPriceUpdate,
  symbol = "BTC/USDT",
  onSymbolChange,
  symbolLocked,
  onIntervalChange,
  onClose,
  onRemoveTrade,
  canClose,
  isExecuted = false,
  canAdjustTpSl = false,
  onTpSlChange,
  simPrice,
}: AdvancedChartProps) {
  const chartInstance = useRef<LightweightCharts.IChartApi | null>(null);
  const seriesRef = useRef<LightweightCharts.ISeriesApi<"Candlestick"> | null>(null);
  const latestTradeLinesRef = useRef<TradeLines | null>(tradeLines);
  latestTradeLinesRef.current = tradeLines;

  // candles currently on screen (real history + live candle + simulated candles), without the empty future bars
  const candlesRef = useRef<Candle[]>([]);
  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);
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

  const container = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [interval, setInterval] = useState("15m");
  const [isChartReady, setIsChartReady] = useState(false);
  const [futureCandlesBox] = useState(44);
  const [livePrice, setLivePrice] = useState<number | null>(null);

  const timeframes = ["1m", "5m", "15m", "1h", "4h", "1d"];

  const secsRef = useRef(INTERVAL_SECS[interval] || 900);
  secsRef.current = INTERVAL_SECS[interval] || 900;

  const indicators = useIndicators(chartInstance, seriesRef, candlesRef);
  const drawing = useDrawingTools({
    chartRef: chartInstance,
    seriesRef,
    candlesRef,
    containerRef: container,
    canvasRef,
    secsRef,
    ready: isChartReady,
    symbol,
    onLinkedEdit: onTpSlChange,
    onLinkedRemove: onRemoveTrade,
    onLinkedClose: onClose,
  });
  const { setLinkedTrade, applyAiDrawings } = drawing;
  const { apply: applyIndicators } = indicators;

  // AI signal -> indicators + support/resistance/liquidity/fib drawings (applied once per signal)
  const appliedSeqRef = useRef(0);
  useEffect(() => {
    if (!aiChart || !isChartReady) return;
    const seq = aiChart.seq ?? 0;
    if (seq === appliedSeqRef.current) return;
    if (aiChart.symbol && aiChart.symbol !== symbol) return; // wait until the chart switched symbol
    appliedSeqRef.current = seq;
    if (aiChart.indicators) applyIndicators(aiChart.indicators);
    applyAiDrawings(aiChart.drawings ?? []);
  }, [aiChart, symbol, isChartReady, applyIndicators, applyAiDrawings]);

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]); // eslint-disable-line react-hooks/exhaustive-deps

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

    const withFuture = (arr: Candle[]) => {
      const last = arr[arr.length - 1];
      const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
        time: (last.time + intervalSecs * (i + 1)) as LightweightCharts.UTCTimestamp,
        open: last.close,
        high: last.close,
        low: last.close,
        close: last.close,
      }));
      return [...arr, ...future];
    };

    seriesRef.current.setData([]);
    candlesRef.current = [];
    indicators.sync();

    fetch(`${restBase}/klines?symbol=${binanceSymbol}&interval=${interval}&limit=300`)
      .then((res) => res.json())
      .then((raw: BinanceKline[]) => {
        if (!isCurrent || !Array.isArray(raw) || raw.length === 0) return;

        const data: Candle[] = raw.map((c) => ({
          time: (c[0] / 1000) as LightweightCharts.UTCTimestamp,
          open: parseFloat(c[1]),
          high: parseFloat(c[2]),
          low: parseFloat(c[3]),
          close: parseFloat(c[4]),
          volume: parseFloat(c[5]),
        }));

        if (seriesRef.current) {
          candlesRef.current = data;
          lastCandleRef.current = data[data.length - 1];
          seriesRef.current.setData(withFuture(data));
          chartInstance.current?.timeScale().fitContent();
          indicators.sync();
        }

        const socket = new WebSocket(`wss://${wsBase}/ws/${binanceSymbol.toLowerCase()}@kline_${interval}`);
        wsRef.current = socket;

        socket.onmessage = (event) => {
          if (!isCurrent) return;

          const k = JSON.parse(event.data).k;
          const close = parseFloat(k.c);
          const candle: Candle = {
            time: (k.t / 1000) as LightweightCharts.UTCTimestamp,
            open: parseFloat(k.o),
            high: parseFloat(k.h),
            low: parseFloat(k.l),
            close,
            volume: parseFloat(k.v),
          };
          lastCandleRef.current = candle;

          // once the simulation has taken over, the real feed only keeps lastCandleRef fresh
          if (simPriceRef.current != null || simRef.current) return;

          currentChartTimeRef.current = k.t / 1000;
          onPriceUpdate(close.toFixed(2));
          setLivePrice(close);

          if (seriesRef.current) {
            try {
              const arr = candlesRef.current;
              const last = arr[arr.length - 1];
              if (last && last.time === candle.time) arr[arr.length - 1] = candle;
              else arr.push(candle);
              seriesRef.current.setData(withFuture(arr));
              indicators.sync();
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

    const future = Array.from({ length: futureCandlesBox }, (_, i) => ({
      time: (lastTime + secs * (i + 1)) as LightweightCharts.UTCTimestamp,
      open: simPrice,
      high: simPrice,
      low: simPrice,
      close: simPrice,
    }));

    setLivePrice(simPrice);
    try {
      const shown = [...real, ...sim.candles.filter(Boolean)];
      candlesRef.current = shown;
      seriesRef.current.setData([...shown, ...future]);
      indicators.sync();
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

  // trade (Quick Trade / AI setup) -> the same long/short box the toolbar draws
  useEffect(() => {
    if (!tradeLines || !Number.isFinite(tradeLines.entry) || tradeLines.entry <= 0) {
      setLinkedTrade(null);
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

    setLinkedTrade({
      side,
      entry,
      tp,
      sl,
      t0,
      t1: t0 + secs * futureCandlesBox,
      editable: canAdjustTpSl,
      executed: isExecuted,
      canClose: !!canClose,
      qty: ((amount * leverage) / entry).toFixed(4),
      tpPnl: pnlAt(tp),
      slPnl: pnlAt(sl),
      pnl: livePrice !== null ? pnlAt(livePrice) : null,
    });
  }, [tradeLines, livePrice, interval, canAdjustTpSl, isExecuted, canClose, futureCandlesBox, setLinkedTrade]);

  const fmtVal = (v?: number, d = 2) => (v === undefined ? "–" : v.toFixed(d));

  return (
    <div className="flex-1 min-h-0 w-full bg-black relative overflow-hidden flex flex-col">
      <style>{`
        .dt-draw, .dt-draw * { cursor: crosshair !important; }
        .dt-hover, .dt-hover * { cursor: pointer !important; }
        .dt-noscroll { scrollbar-width: none; }
        .dt-noscroll::-webkit-scrollbar { display: none; }
      `}</style>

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

        <IndicatorMenu state={indicators.state} onToggleFlag={indicators.toggleFlag} onToggleMa={indicators.toggleMa} />
      </div>

      <div className="absolute inset-0 h-full w-full" ref={container} />

      {/* drawing layer (never intercepts events; the engine listens on the chart container) */}
      <canvas ref={canvasRef} className="absolute inset-0 z-[5] h-full w-full pointer-events-none" />

      {/* indicator pane separators + labels */}
      {indicators.panels.length > 0 && (
        <div className="absolute left-0 right-0 top-0 z-[4] pointer-events-none" style={{ bottom: 26 }}>
          {indicators.panels.map((p) => (
            <div
              key={p.id}
              className="absolute left-0 right-0 border-t border-white/10"
              style={{ top: `${p.top * 100}%`, height: `${p.height * 100}%` }}
            >
              <div className="absolute left-3 md:left-20 top-1.5 flex items-center gap-2 text-[11px] font-semibold text-white/60">
                {p.id === "rsi" ? (
                  <>
                    <span>RSI 14</span>
                    <span className="text-[#B388FF]">{fmtVal(indicators.values.rsi)}</span>
                  </>
                ) : (
                  <>
                    <span>MACD 12 26 9</span>
                    <span className="text-[#2962FF]">{fmtVal(indicators.values.macd, 4)}</span>
                    <span className="text-[#FF9100]">{fmtVal(indicators.values.signal, 4)}</span>
                    <span
                      className={cn(
                        indicators.values.hist !== undefined && indicators.values.hist < 0
                          ? "text-[#FF1744]"
                          : "text-[#00E676]"
                      )}
                    >
                      {fmtVal(indicators.values.hist, 4)}
                    </span>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <DrawingToolbar api={drawing} />
      <DrawingStyleBar api={drawing} />
      <TextEditor api={drawing} />
    </div>
  );
});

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
              className="select-text flex-1 bg-transparent outline-none text-[13px] text-white placeholder:text-white/30"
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
  const [aiChart, setAiChart] = useState<AiChart | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);
  const signalHandledRef = useRef(false);
  const hasClosedRef = useRef(false);
  const aiSeqRef = useRef(0);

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
  const isExecutedRef = useRef(isExecuted);
  isExecutedRef.current = isExecuted;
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
    if (d.chart) setAiChart({ ...d.chart, symbol: d.symbol ?? activeSymbolRef.current, seq: ++aiSeqRef.current });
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

  // Quick Trade AI result -> indicators + drawings on the chart
  const handleAiChart = React.useCallback((c: any) => {
    if (!c) return;
    setAiChart({ ...c, symbol: c.symbol ?? activeSymbolRef.current, seq: ++aiSeqRef.current });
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
    // also remove the AI's support/resistance/liquidity drawings (indicators stay as they are)
    setAiChart({ symbol: activeSymbolRef.current, seq: ++aiSeqRef.current, drawings: [] });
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

  /* ── PAPER TRADE: CLOSE (TP / SL hit, or manual close) ── */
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
    let lastChart: AiChart | null = null;

    const onEvent = (ev: ChatEvent | { type: "chart"; chart: AiChart }) => {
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
        case "chart":
          if (ev.chart) {
            lastChart = ev.chart;
            const targetSymbol = ev.chart.symbol;
            const diffSymbol = !!targetSymbol && targetSymbol !== activeSymbolRef.current;
            // never switch coins while a trade is open
            if (!diffSymbol || !isExecutedRef.current) {
              if (diffSymbol && targetSymbol) {
                setCurrentPrice(null);
                setHasSim(false);
                setActiveSymbol(targetSymbol);
              }
              setAiChart({ ...ev.chart, seq: ++aiSeqRef.current });
            }
          }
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

      if (tradeData) showTradeSetup(lastChart ? { ...tradeData, chart: lastChart } : tradeData);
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
            // new optional props: add them to QuickTradeDemo (see the note) so AI signals can draw levels
            {...{ onChart: handleAiChart, chartActive: !!activeLines }}
          />

          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
            <AdvancedChart
              symbol={activeSymbol}
              tradeLines={activeLines}
              aiChart={aiChart}
              onPriceUpdate={setCurrentPrice}
              simPrice={simPrice}
              onIntervalChange={(tf) => {
                setActiveTimeframe(tf);
                setHasSim(false);
              }}
              onClose={() => handleCloseOrder(activeSymbol)}
              onRemoveTrade={clearQuickSignal}
              isExecuted={isExecuted}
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
                        <button
                          onClick={() => {
                            setShowModeMenu(false);
                            handleSend(`Analyze ${activeSymbol} chart in detail`);
                          }}
                          className="block w-full text-left px-3 rounded-lg py-2 text-xs hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          Analyze chart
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