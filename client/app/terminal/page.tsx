"use client";

import React, { useState, useEffect, useRef, useCallback, memo, Suspense } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import QuickTrade, { type QuickLines } from "@/components/QuickTrade";
import Navbar from "@/components/Navbar";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Check,
  Plus,
  LoaderCircle,
  X,
  Search,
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

interface Candle {
  time: LightweightCharts.UTCTimestamp;
  open: number;
  high: number;
  low: number;
  close: number;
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
  | "text";

type ToolId = "cursor" | DrawTool;

interface Pt {
  t: number; // unix seconds (can be in the future)
  p: number; // price
}

interface Drawing {
  id: string;
  type: DrawTool;
  pts: Pt[];
  color: string;
  width: number;
  text?: string;
  locked?: boolean;
}

interface Draft {
  d: Drawing;
  idx: number;
  need: number;
  downX: number;
  downY: number;
  gesture: boolean;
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
};

const TOOL_GROUPS: { id: string; label: string; tools: DrawTool[] }[] = [
  { id: "lines", label: "Lines", tools: ["trend", "ray", "extended", "arrow", "hline", "vline"] },
  { id: "fib", label: "Channels and fib", tools: ["channel", "fib"] },
  { id: "zones", label: "Zones and shapes", tools: ["liquidity", "rect", "ellipse"] },
  { id: "position", label: "Position", tools: ["long", "short"] },
  { id: "measure", label: "Measure", tools: ["measure"] },
  { id: "text", label: "Text", tools: ["text"] },
];

const PALETTE = ["#2962FF", "#00E676", "#FF1744", "#FFB300", "#E040FB", "#00B8D4", "#FFFFFF"];
const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const STORE_PREFIX = "richacle:drawings:v1:";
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
}: DrawingDeps) {
  const [, force] = useState(0);
  const [tool, setToolState] = useState<ToolId>("cursor");
  const [magnet, setMagnet] = useState(true);
  const [stay, setStay] = useState(false);
  const [locked, setLocked] = useState(false);
  const [hidden, setHidden] = useState(false);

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
    } | null = null;
    let swallow = false;

    /* ---- geometry helpers ---- */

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
      const S: XY[] = [];
      for (const p of d.pts) {
        const s = toScreen(p);
        if (!s) return null;
        S.push(s);
      }
      return S;
    };

    const getHandles = (d: Drawing, S: XY[], plotW: number, plotH: number) => {
      if (d.type === "hline") return [{ x: plotW / 2, y: S[0].y, idx: 0 }];
      if (d.type === "vline") return [{ x: S[0].x, y: plotH / 2, idx: 0 }];
      return S.map((s, idx) => ({ x: s.x, y: s.y, idx }));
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
      const sel = drawingsRef.current.find((d) => d.id === selectedRef.current);
      if (sel && !sel.locked) {
        const S = screenPts(sel);
        if (S) {
          for (const h of getHandles(sel, S, plotW, plotH)) {
            if (Math.hypot(x - h.x, y - h.y) <= 10) return { id: sel.id, handle: h.idx };
          }
        }
      }
      const list = drawingsRef.current;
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
          pill("Liquidity", x + 6, y + 14, rgba(col, 0.9), "#000");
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

          const mx = xl + wd / 2;
          pill(`Target ${fmtP(tpP)} (${pct(tpP)})`, mx, t.y + (t.y < e.y ? 14 : -14), "rgba(0,230,118,0.92)", "#000", "center");
          pill(`Stop ${fmtP(slP)} (${pct(slP)})`, mx, s.y + (s.y < e.y ? 14 : -14), "rgba(255,23,68,0.92)", "#fff", "center");
          pill(`${d.type === "long" ? "Long" : "Short"}   R:R ${ratio.toFixed(2)}`, mx, e.y, "#1c1c1c", "#fff", "center");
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
      ctx.setLineDash([]);
    };

    const draw = () => {
      const { w, h, plotW, plotH } = dims();
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (hiddenRef.current) return;

      const list = draftRef.current ? [...drawingsRef.current, draftRef.current.d] : drawingsRef.current;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      for (const d of list) drawOne(d, plotW, plotH);
      ctx.restore();

      // price-axis tags for horizontal lines
      for (const d of list) {
        if (d.type !== "hline") continue;
        const s = toScreen(d.pts[0]);
        if (!s || s.y < 0 || s.y > plotH) continue;
        pill(fmtP(d.pts[0].p), plotW + 2, s.y, d.color, d.color === "#FFFFFF" ? "#000" : "#fff");
      }

      // handles for the selected drawing
      const sel = drawingsRef.current.find((d) => d.id === selectedRef.current);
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
      if (d.type === "text") {
        const t = window.prompt("Text", "Note");
        if (!t) {
          dirtyRef.current = true;
          return;
        }
        d.text = t;
      }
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
      const n = tl === "channel" || isRR(tl) ? 3 : meta.clicks === 1 ? 1 : 2;
      const d: Drawing = {
        id: uid(),
        type: tl,
        pts: Array.from({ length: n }, () => ({ ...p })),
        color: meta.color,
        width: 2,
      };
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
        const p = fromScreen(x, y, magnetRef.current);
        if (!p) return;
        swallow = true;
        e.preventDefault();
        e.stopPropagation();
        toolDown(p, x, y);
        return;
      }

      if (hiddenRef.current || lockedRef.current) return;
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
      const d = drawingsRef.current.find((q) => q.id === hit.id)!;
      const startP = fromScreen(x, y, false);
      if (!d.locked && startP) {
        drag = {
          id: d.id,
          handle: hit.handle,
          startPts: d.pts.map((q) => ({ ...q })),
          startP,
          sx: x,
          sy: y,
          moved: false,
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
        const d = drawingsRef.current.find((q) => q.id === drag!.id);
        if (!d) return;
        if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < 3) return;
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
        const p = fromScreen(x, y, magnetRef.current);
        if (p) {
          setDraftPt(dr, p);
          dirtyRef.current = true;
        }
        return;
      }

      if (toolRef.current === "cursor" && !hiddenRef.current && !lockedRef.current) {
        const inside = container.contains(e.target as Node);
        container.classList.toggle("dt-hover", inside && !!hitTest(x, y));
      } else container.classList.remove("dt-hover");
    };

    const onUp = (e: PointerEvent) => {
      swallow = false;
      const { x, y } = rel(e);

      if (drag) {
        if (drag.moved) commit();
        drag = null;
        dirtyRef.current = true;
        return;
      }

      const dr = draftRef.current;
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
        const d = drawingsRef.current.find((q) => q.id === selectedRef.current);
        if (d && !d.locked) {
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
      container.removeEventListener("touchstart", swallowLegacy, true);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const selected = drawingsRef.current.find((d) => d.id === selectedRef.current) ?? null;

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
  };
}

/* ---- toolbar UI ---- */

type DrawingApi = ReturnType<typeof useDrawingTools>;

const tbBtn =
  "relative flex items-center justify-center w-9 h-9 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer";

const DrawingToolbar = memo(function DrawingToolbar({ api }: { api: DrawingApi }) {
  const [lastInGroup, setLastInGroup] = useState<Record<string, DrawTool>>(() =>
    Object.fromEntries(TOOL_GROUPS.map((g) => [g.id, g.tools[0]]))
  );
  const [flyout, setFlyout] = useState<{ id: string; top: number; left: number } | null>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!flyout) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (flyRef.current?.contains(t) || barRef.current?.contains(t)) return;
      setFlyout(null);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [flyout]);

  const pick = (groupId: string, t: DrawTool) => {
    setLastInGroup((p) => ({ ...p, [groupId]: t }));
    api.setTool(api.tool === t ? "cursor" : t);
    setFlyout(null);
  };

  const openFlyout = (id: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (flyout?.id === id) return setFlyout(null);
    const r = e.currentTarget.getBoundingClientRect();
    setFlyout({ id, top: Math.max(8, Math.min(r.top - 6, window.innerHeight - 280)), left: r.right + 10 });
  };

  const group = TOOL_GROUPS.find((g) => g.id === flyout?.id);

  const util = (
    active: boolean,
    onClick: () => void,
    title: string,
    icon: React.ReactNode,
    danger?: boolean
  ) => (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(
        tbBtn,
        active && "bg-white/10 text-white",
        danger && "hover:text-[#FF1744]"
      )}
    >
      {icon}
    </button>
  );

  return (
    <>
      <div
        ref={barRef}
        className="absolute left-3 top-[72px] z-20 max-h-[calc(100%-96px)] overflow-y-auto dt-noscroll flex flex-col items-center gap-0.5 p-1 rounded-2xl bg-[#0d0d0d] border border-white/5 shadow-2xl"
      >
        <button
          title="Cursor (Esc)"
          aria-label="Cursor"
          onClick={() => api.setTool("cursor")}
          className={cn(tbBtn, api.tool === "cursor" && "bg-white text-black hover:bg-white hover:text-black")}
        >
          <ToolIcon id="cursor" />
        </button>

        <div className="w-6 h-px bg-white/10 my-1" />

        {TOOL_GROUPS.map((g) => {
          const current = lastInGroup[g.id];
          const active = g.tools.includes(api.tool as DrawTool);
          const shown = active ? (api.tool as DrawTool) : current;
          return (
            <div key={g.id} className="flex items-center">
              <button
                title={TOOL_META[shown].label}
                aria-label={TOOL_META[shown].label}
                onClick={() => pick(g.id, shown)}
                className={cn(tbBtn, "rounded-r-none", active && "bg-white text-black hover:bg-white hover:text-black")}
              >
                <ToolIcon id={shown} />
              </button>
              {g.tools.length > 1 ? (
                <button
                  aria-label={`${g.label} menu`}
                  onClick={(e) => openFlyout(g.id, e)}
                  className={cn(
                    "h-9 w-3.5 flex items-center justify-center rounded-r-lg text-white/30 hover:text-white hover:bg-white/10 cursor-pointer transition-colors",
                    active && "bg-white/10 text-white/70"
                  )}
                >
                  <ChevronRight size={11} />
                </button>
              ) : (
                <span className="w-3.5" />
              )}
            </div>
          );
        })}

        <div className="w-6 h-px bg-white/10 my-1" />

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

        <div className="w-6 h-px bg-white/10 my-1" />

        {util(false, api.undo, "Undo (Ctrl+Z)", <Undo2 size={17} />)}
        {util(false, api.redo, "Redo (Ctrl+Shift+Z)", <Redo2 size={17} />)}
        {util(false, api.clearAll, "Remove all drawings", <Trash2 size={17} />, true)}
      </div>

      {flyout && group && (
        <div
          ref={flyRef}
          style={{ top: flyout.top, left: flyout.left }}
          className="fixed z-50 w-56 rounded-xl bg-[#0d0d0d] border border-white/5 shadow-2xl p-1.5"
        >
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-white/35">{group.label}</div>
          {group.tools.map((t) => (
            <button
              key={t}
              onClick={() => pick(group.id, t)}
              className={cn(
                "w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left text-[13px] font-medium text-white/80 hover:bg-white/5 hover:text-white transition-colors cursor-pointer",
                api.tool === t && "bg-white/5 text-white"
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

const DrawingStyleBar = memo(function DrawingStyleBar({ api }: { api: DrawingApi }) {
  const d = api.selected;
  if (!d) return null;
  const colorable = !isRR(d.type) && d.type !== "measure";

  return (
    <div className="absolute left-1/2 -translate-x-1/2 bottom-12 z-20 flex items-center gap-1 p-1.5 rounded-2xl bg-[#0d0d0d] border border-white/5 shadow-2xl max-w-[calc(100%-24px)] overflow-x-auto dt-noscroll">
      <span className="px-2 text-[11px] font-semibold text-white/50 whitespace-nowrap">{TOOL_META[d.type].label}</span>

      {colorable && (
        <>
          <div className="w-px h-5 bg-white/10 mx-1" />
          <div className="flex items-center gap-1.5 px-1">
            {PALETTE.map((c) => (
              <button
                key={c}
                aria-label={`Color ${c}`}
                disabled={d.locked}
                onClick={() => api.updateSelected({ color: c })}
                style={{ background: c }}
                className={cn(
                  "w-5 h-5 rounded-full cursor-pointer transition-transform hover:scale-110 disabled:opacity-40 disabled:cursor-not-allowed",
                  d.color === c ? "ring-2 ring-white ring-offset-2 ring-offset-[#0d0d0d]" : "ring-1 ring-white/10"
                )}
              />
            ))}
          </div>
        </>
      )}

      {!isRR(d.type) && d.type !== "text" && d.type !== "measure" && (
        <>
          <div className="w-px h-5 bg-white/10 mx-1" />
          <div className="flex items-center">
            {[1, 2, 3, 4].map((w) => (
              <button
                key={w}
                aria-label={`Width ${w}`}
                disabled={d.locked}
                onClick={() => api.updateSelected({ width: w })}
                className={cn(
                  "w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed",
                  d.width === w && "bg-white/10"
                )}
              >
                <span className="block w-4 rounded-full bg-white" style={{ height: w }} />
              </button>
            ))}
          </div>
        </>
      )}

      {d.type === "text" && (
        <button
          disabled={d.locked}
          onClick={() => {
            const t = window.prompt("Text", d.text || "");
            if (t) api.updateSelected({ text: t });
          }}
          className="px-2.5 h-8 rounded-lg text-[12px] font-semibold text-white/80 hover:bg-white/10 hover:text-white cursor-pointer disabled:opacity-40"
        >
          Edit
        </button>
      )}

      <div className="w-px h-5 bg-white/10 mx-1" />
      <button
        title={d.locked ? "Unlock" : "Lock"}
        onClick={() => api.updateSelected({ locked: !d.locked })}
        className={cn(tbBtn, "w-8 h-8", d.locked && "bg-white/10 text-white")}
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

/* =====================================================================
   INDICATORS  (overlays + RSI / MACD panes on the same chart)
   ===================================================================== */

type IndicatorId = "vol" | "sma" | "ema50" | "ema200" | "bb" | "vwap" | "rsi" | "macd";
type IndicatorState = Record<IndicatorId, boolean>;

const INDICATOR_LIST: { id: IndicatorId; label: string; group: "Overlays" | "Panels"; color: string }[] = [
  { id: "sma", label: "SMA 20", group: "Overlays", color: "#FFB300" },
  { id: "ema50", label: "EMA 50", group: "Overlays", color: "#2962FF" },
  { id: "ema200", label: "EMA 200", group: "Overlays", color: "#E040FB" },
  { id: "bb", label: "Bollinger Bands 20, 2", group: "Overlays", color: "#00B8D4" },
  { id: "vwap", label: "VWAP (daily)", group: "Overlays", color: "#FF9100" },
  { id: "vol", label: "Volume", group: "Panels", color: "#5c6bc0" },
  { id: "rsi", label: "RSI 14", group: "Panels", color: "#B388FF" },
  { id: "macd", label: "MACD 12, 26, 9", group: "Panels", color: "#2962FF" },
];

const INDICATOR_DEFAULTS: IndicatorState = {
  vol: false,
  sma: false,
  ema50: false,
  ema200: false,
  bb: false,
  vwap: false,
  rsi: false,
  macd: false,
};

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

    /* overlays on the price scale */
    ensure("sma", on.sma, line("#FFB300"))?.setData(toLine(calcSma(closes, 20)));
    ensure("ema50", on.ema50, line("#2962FF"))?.setData(toLine(calcEma(closes, 50)));
    ensure("ema200", on.ema200, line("#E040FB"))?.setData(toLine(calcEma(closes, 200)));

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

  const toggle = useCallback((id: IndicatorId) => setState((s) => ({ ...s, [id]: !s[id] })), []);

  const panels = (["rsi", "macd"] as const)
    .filter((k) => state[k])
    .map((id, i, arr) => ({
      id,
      top: 1 - PANEL_H * (arr.length - i),
      height: PANEL_H,
    }));

  return { state, toggle, sync, values, panels };
}

const IndicatorMenu = memo(function IndicatorMenu({
  state,
  onToggle,
}: {
  state: IndicatorState;
  onToggle: (id: IndicatorId) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const activeCount = Object.values(state).filter(Boolean).length;

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div ref={wrapRef} className="relative pointer-events-auto">
      <button
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex items-center gap-1.5 p-2 text-[11px] font-semibold text-white/70 hover:text-white transition-colors cursor-pointer",
          open && "text-white"
        )}
      >
        <Activity size={14} />
        <span className="hidden sm:inline">Indicators</span>
        {activeCount > 0 && (
          <span className="min-w-4 h-4 px-1 rounded-full bg-white text-black text-[10px] leading-4 text-center">
            {activeCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute top-full left-0 mt-2 w-64 rounded-2xl bg-[#0d0d0d] border border-white/5 shadow-2xl p-1.5">
          {(["Overlays", "Panels"] as const).map((g) => (
            <div key={g}>
              <div className="px-3 pt-2 pb-1 text-[11px] font-semibold text-white/35">{g}</div>
              {INDICATOR_LIST.filter((i) => i.group === g).map((ind) => (
                <button
                  key={ind.id}
                  onClick={() => onToggle(ind.id)}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left text-[13px] font-medium text-white/80 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: ind.color }} />
                  <span className="flex-1">{ind.label}</span>
                  <span
                    className={cn(
                      "w-8 h-[18px] rounded-full p-0.5 transition-colors shrink-0",
                      state[ind.id] ? "bg-white" : "bg-white/15"
                    )}
                  >
                    <span
                      className={cn(
                        "block w-[14px] h-[14px] rounded-full transition-transform",
                        state[ind.id] ? "translate-x-[14px] bg-black" : "translate-x-0 bg-white/70"
                      )}
                    />
                  </span>
                </button>
              ))}
            </div>
          ))}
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

  const candlesRef = useRef<Candle[]>([]);
  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);
  const latestTradeLinesRef = useRef<TradeLines | null>(tradeLines);
  latestTradeLinesRef.current = tradeLines;

  const container = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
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
  });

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
    candlesRef.current = [];
    indicators.sync();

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

    const withFuture = (arr: Candle[]) => {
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
          seriesRef.current.setData(withFuture(data));
          chartInstance.current?.timeScale().fitContent();
          indicators.sync();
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
            const candle: Candle = {
              time: candleTime,
              open: parseFloat(k.o),
              high: parseFloat(k.h),
              low: parseFloat(k.l),
              close: parseFloat(k.c),
              volume: parseFloat(k.v),
            };

            const arr = candlesRef.current;
            const last = arr[arr.length - 1];
            if (last && last.time === candleTime) arr[arr.length - 1] = candle;
            else arr.push(candle);

            seriesRef.current.setData(withFuture(arr));
            indicators.sync();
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

        <IndicatorMenu state={indicators.state} onToggle={indicators.toggle} />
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
              <div className="absolute left-16 top-1.5 flex items-center gap-2 text-[11px] font-semibold text-white/60">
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