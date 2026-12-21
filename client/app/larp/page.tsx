"use client";

import React, { useState, useEffect, useRef, useCallback, memo, Suspense } from "react";
import QuickTradeDemo, { type QuickLines } from "@/components/QuickTradeDemo";
import DemoVideoModal, { DEMO_VIDEO_URL } from "@/components/DemoVideoModal";
import { motion, AnimatePresence } from "framer-motion";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronDown, X, Search, Info, Copy, Loader2, Play } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import * as LightweightCharts from "lightweight-charts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSearchParams } from "next/navigation";

const cn = (...classes: (string | boolean | undefined | null)[]) => classes.filter(Boolean).join(" ");

/* ---------------- demo tuning ---------------- */

const SIM_TICK_MS = 700;
const SIM_TICKS_PER_CANDLE = 20;
const SIM_MAX_CANDLES = 9;
const SIM_NOISE = 0.1;
const SIM_WAVE = 0.08;
const SIM_LIMIT = 0.92;
const IDLE_TICKS_PER_CANDLE = 120;
const IDLE_NOISE = 0.0004;
const IDLE_DRIFT = 0.00004;
const IDLE_PULL = 0.001;
const NUDGE_MIN = 0.04; // each pump / dump click moves 4% .. 9% of the TP-SL range
const NUDGE_MAX = 0.09;
const NUDGE_DECAY = 0.985;
const DEF_TP = 0.006; // range used while no TP / SL is set
const DEF_SL = 0.003;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const priceDecimals = (p: number) => (p >= 100 ? 2 : p >= 1 ? 4 : 6);

type Waypoint = [number, number];

const buildSimPath = (): Waypoint[] => {
  const r = Math.random();
  if (r < 0.3) return [[0, 0], [40, rand(0.2, 0.35)], [100, rand(0.55, 0.8)]];
  if (r < 0.7) {
    const dip = rand(0.55, 0.85);
    return [[0, 0], [12, rand(0.03, 0.1)], [45, -dip], [62, -dip * rand(0.7, 1)], [130, rand(0.65, 0.86)]];
  }
  const pump = rand(0.3, 0.5);
  const dip = rand(0.55, 0.85);
  return [[0, 0], [28, pump], [62, -dip], [78, -dip * rand(0.8, 1)], [145, rand(0.7, 0.87)]];
};

const pathAt = (wp: Waypoint[], t: number) => {
  for (let i = 1; i < wp.length; i++) {
    if (t <= wp[i][0]) {
      const [t0, v0] = wp[i - 1];
      const [t1, v1] = wp[i];
      return v0 + (v1 - v0) * ((1 - Math.cos((Math.PI * (t - t0)) / (t1 - t0))) / 2);
    }
  }
  return wp[wp.length - 1][1];
};

/* ---------------- types ---------------- */

type Kind = "tp" | "sl";

interface TradeLines {
  entry: number;
  tp: number;
  sl: number;
  side: string;
  amount?: number;
  leverage?: number;
  startTime?: number;
  confidence?: number;
  reason?: string;
}

interface AdvancedChartProps {
  tradeLines: TradeLines | null;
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
  onTpSlCommit?: (kind: Kind, price: number) => void; // drag released, added or removed (0)
  simPrice?: number | null;
}

interface TradeParams {
  symbol: string;
  side: string;
  leverage: string;
  amount: string;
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
   TRADE BOX  (live Long / Short box: entry, TP, SL drawn on a canvas overlay)
   ===================================================================== */

type XY = { x: number; y: number };

interface TradeBox {
  side: string;
  entry: number;
  tp: number;
  sl: number;
  t0: number; // unix seconds (left edge)
  t1: number; // unix seconds (right edge, in the future)
  editable: boolean;
  executed: boolean;
  canClose: boolean;
  qty: string;
  tpPnl: number;
  slPnl: number;
  pnl: number | null;
  ref: number; // TP / SL must stay on the correct side of this price
  confidence?: number;
  reason?: string;
}

const FONT = '600 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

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
  onCommit?: (kind: Kind, price: number) => void;
  onRemove?: () => void;
  onCloseTrade?: () => void;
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
  onCommit,
  onRemove,
  onCloseTrade,
}: TradeBoxDeps) {
  const [, force] = useState(0);
  const boxRef = useRef<TradeBox | null>(null);
  const selectedRef = useRef(false);
  const dirtyRef = useRef(true);
  const cbRef = useRef({ onEdit, onCommit, onRemove, onCloseTrade });
  cbRef.current = { onEdit, onCommit, onRemove, onCloseTrade };

  const bump = useCallback(() => {
    dirtyRef.current = true;
    force((n) => n + 1);
  }, []);

  const setTrade = useCallback(
    (inp: TradeBox | null) => {
      const prev = boxRef.current;
      boxRef.current = inp;
      if (!inp) {
        if (prev) {
          selectedRef.current = false;
          bump();
        }
        return;
      }
      const structural =
        !prev ||
        prev.side !== inp.side ||
        prev.editable !== inp.editable ||
        prev.executed !== inp.executed ||
        prev.canClose !== inp.canClose;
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

  // engine: rendering, hit-testing, TP / SL dragging
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!ready || !chart || !series || !container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    container.style.touchAction = "none";

    let drag: { kind: Kind; moved: boolean; added: boolean; sy: number; from: number } | null = null;
    // clickable areas of the line labels, rebuilt on every draw
    let hits: { x: number; y: number; w: number; h: number; act: string }[] = [];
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

    const toX = (t: number): number | null => {
      const c = candlesRef.current;
      if (!c.length) return null;
      const lg = (t - c[0].time) / secsRef.current;
      const x = chart.timeScale().logicalToCoordinate(lg as LightweightCharts.Logical);
      return x == null ? null : (x as number);
    };

    const toY = (p: number): number | null => {
      const y = series.priceToCoordinate(p);
      return y == null ? null : (y as number);
    };

    const geometry = () => {
      const b = boxRef.current;
      if (!b) return null;
      const x0 = toX(b.t0);
      const x1 = toX(b.t1);
      const ye = toY(b.entry);
      if (x0 == null || x1 == null || ye == null) return null;
      const yt = b.tp > 0 ? toY(b.tp) : null;
      const ys = b.sl > 0 ? toY(b.sl) : null;
      return { b, xl: Math.min(x0, x1), wd: Math.abs(x1 - x0), ye, yt, ys };
    };

    // returns what is under the pointer: a label button, a draggable line, or the box
    const hitAt = (x: number, y: number): string | null => {
      const g = geometry();
      if (!g) return null;
      const h = hits.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
      if (h) return h.act;
      if (g.b.editable) {
        if (g.yt != null && Math.abs(y - g.yt) <= 6) return "drag-tp";
        if (g.ys != null && Math.abs(y - g.ys) <= 6) return "drag-sl";
      }
      const ys = [g.ye, g.yt ?? g.ye, g.ys ?? g.ye];
      const inBox = x >= g.xl && x <= g.xl + g.wd && y >= Math.min(...ys) - 6 && y <= Math.max(...ys) + 6;
      return inBox || Math.abs(y - g.ye) <= 6 ? "box" : null;
    };

    const setLevel = (kind: Kind, raw: number) => {
      const b = boxRef.current;
      if (!b) return;
      const isBuy = b.side.toUpperCase() === "BUY";
      const abs = Math.abs(b.ref);
      const decimals = abs >= 100 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 8;
      const step = Math.pow(10, -decimals);
      const above = isBuy === (kind === "tp");
      const clamped = above ? Math.max(b.ref + step, raw) : Math.min(b.ref - step, raw);
      const next = Math.max(step, Number(clamped.toFixed(decimals)));
      b[kind] = next;
      cbRef.current.onEdit?.({ [kind]: next });
    };

    // used when the TP / SL button is clicked without dragging
    const defaultLevel = (kind: Kind) => {
      const b = boxRef.current!;
      const up = (b.side.toUpperCase() === "BUY") === (kind === "tp");
      const dist = b.ref * (kind === "tp" ? 0.006 : 0.003);
      return up ? b.ref + dist : b.ref - dist;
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
    };

    // AI label: bold confidence, then the reason in the same white, wrapped to fit
    const aiCard = (head: string, reason: string, cx: number, cy: number, plotW: number, plotH: number) => {
      const bold = FONT.replace("600", "800");
      const normal = FONT.replace("600", "500");
      const pad = 8;
      const gap = 6;
      const lh = 15;
      const maxW = Math.max(80, Math.min(340, plotW - 16) - pad * 2);

      ctx.font = bold;
      const headW = ctx.measureText(head).width;

      ctx.font = normal;
      const lines = [""];
      for (const word of reason.split(/\s+/)) {
        const i = lines.length - 1;
        const next = lines[i] ? `${lines[i]} ${word}` : word;
        const room = i === 0 ? maxW - headW - gap : maxW;
        if (ctx.measureText(next).width <= room) lines[i] = next;
        else lines.push(word);
      }

      const widths = lines.map((l, i) => ctx.measureText(l).width + (i === 0 ? headW + gap : 0));
      const bw = pad * 2 + Math.max(...widths);
      const bh = lines.length * lh + pad;
      const bx = Math.max(8, Math.min(cx - bw / 2, plotW - bw - 8));
      const by = Math.max(8, cy + 14 + bh <= plotH - 8 ? cy + 14 : cy - 14 - bh);

      ctx.fillStyle = "#1c1c1c";
      rr(bx, by, bw, bh, 6);
      ctx.fill();

      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const y0 = by + pad / 2 + lh / 2;
      ctx.font = bold;
      ctx.fillText(head, bx + pad, y0);
      ctx.font = normal;
      lines.forEach((l, i) => ctx.fillText(l, bx + pad + (i === 0 ? headW + gap : 0), y0 + i * lh));
    };

    const line = (a: XY, b: XY) => {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };

    // TradingView-style label: one dark pill with segments, on the right side
    const tag = (y: number, color: string, segs: { text: string; act: string; solid?: boolean; fg?: string }[]) => {
      const H = 22;
      const top = y - H / 2;
      ctx.font = FONT;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.lineWidth = 1;

      const widths = segs.map((s) => Math.max(24, ctx.measureText(s.text).width + 18));
      const total = widths.reduce((a, v) => a + v, 0);
      const left = Math.max(8, Math.round(dims().plotW - 8 - total));

      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.55)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = "#111418";
      rr(left, top, total, H, 6);
      ctx.fill();
      ctx.restore();

      ctx.save();
      rr(left, top, total, H, 6);
      ctx.clip();
      let x = left;
      segs.forEach((s, i) => {
        const w = widths[i];
        if (s.solid) {
          ctx.fillStyle = color;
          ctx.fillRect(x, top, w, H);
        } else if (i > 0) {
          ctx.fillStyle = "rgba(255,255,255,0.1)";
          ctx.fillRect(x, top + 5, 1, H - 10);
        }
        ctx.fillStyle = s.fg ?? (s.solid ? "#000" : "#e5e7eb");
        ctx.fillText(s.text, x + w / 2, y + 0.5);
        hits.push({ x, y: y - 15, w, h: 30, act: s.act });
        x += w;
      });
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = color;
      rr(left + 0.5, top + 0.5, total - 1, H - 1, 6);
      ctx.stroke();
      ctx.restore();
    };

    const draw = () => {
      const { w, h, plotW, plotH } = dims();
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      hits = [];

      const g = geometry();
      if (!g) return;
      const { b, xl, wd, ye, yt, ys } = g;
      const isLong = b.side.toUpperCase() === "BUY";
      const usd = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} USD`;
      const GREEN = "#00E676";
      const RED = "#FF1744";
      const BLUE = isLong ? "#3b82f6" : RED;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();

      const level = (y: number, color: string, dash: number[]) => {
        ctx.setLineDash(dash);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        line({ x: 0, y }, { x: plotW, y });
        ctx.setLineDash([]);
      };

      if (yt != null) {
        ctx.fillStyle = "rgba(0,230,118,0.14)";
        ctx.fillRect(xl, Math.min(ye, yt), wd, Math.abs(yt - ye));
        level(yt, GREEN, [5, 4]);
      }
      if (ys != null) {
        ctx.fillStyle = "rgba(255,23,68,0.14)";
        ctx.fillRect(xl, Math.min(ye, ys), wd, Math.abs(ys - ye));
        level(ys, RED, [5, 4]);
      }
      level(ye, BLUE, []);

      const entrySegs: { text: string; act: string; solid?: boolean; fg?: string }[] = [
        { text: `${isLong ? "Long" : "Short"} ${b.qty}`, act: "box", solid: true, fg: "#fff" },
      ];
      if (b.executed && b.pnl != null) entrySegs.push({ text: usd(b.pnl), act: "box", fg: b.pnl >= 0 ? GREEN : RED });
      if (b.editable && yt == null && b.tp <= 0) entrySegs.push({ text: "TP", act: "add-tp", fg: GREEN });
      if (b.editable && ys == null && b.sl <= 0) entrySegs.push({ text: "SL", act: "add-sl", fg: RED });
      if (!b.executed || b.canClose) entrySegs.push({ text: "✕", act: "x-entry" });
      tag(ye, BLUE, entrySegs);

      const exit = (kind: Kind, y: number, price: number, pnl: number, color: string) => {
        const segs = [
          { text: `${kind.toUpperCase()} ${fmtP(price)}`, act: b.editable ? `drag-${kind}` : "box", solid: true },
          { text: usd(pnl), act: b.editable ? `drag-${kind}` : "box" },
        ];
        if (b.editable) segs.push({ text: "✕", act: `x-${kind}`, solid: false });
        tag(y, color, segs);
      };
      if (yt != null) exit("tp", yt, b.tp, b.tpPnl, GREEN);
      if (ys != null) exit("sl", ys, b.sl, b.slPnl, RED);

      // AI confidence + reason, only when the box is clicked
      if (selectedRef.current && !drag && b.confidence !== undefined) {
        aiCard(`${b.confidence}%`, b.reason ?? "", xl + wd / 2, ye, plotW, plotH);
      }
      ctx.restore();

      // price tags on the right axis
      const axis = (y: number | null, price: number, color: string, fg: string) => {
        if (y == null || y < 0 || y > plotH) return;
        ctx.fillStyle = color;
        ctx.fillRect(plotW, y - 9, w - plotW, 18);
        ctx.fillStyle = fg;
        ctx.font = FONT;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(fmtP(price), plotW + (w - plotW) / 2, y + 0.5);
      };
      axis(ye, b.entry, BLUE, "#fff");
      axis(yt, b.tp, GREEN, "#000");
      axis(ys, b.sl, RED, "#fff");
    };

    /* ---- pointer / keyboard ---- */

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const { x, y } = rel(e);
      const { plotW, plotH } = dims();
      if (x > plotW || y > plotH) return; // axes belong to the chart

      const act = hitAt(x, y);
      if (!act) {
        if (selectedRef.current) {
          selectedRef.current = false;
          bump();
        }
        return;
      }

      swallow = true;
      e.preventDefault();
      e.stopPropagation();
      const b = boxRef.current!;

      if (act === "x-entry") {
        if (b.executed) cbRef.current.onCloseTrade?.();
        else removeTrade();
        return;
      }
      if (act === "x-tp" || act === "x-sl") {
        const kind = act.slice(2) as Kind;
        b[kind] = 0;
        cbRef.current.onEdit?.({ [kind]: 0 });
        cbRef.current.onCommit?.(kind, 0);
        dirtyRef.current = true;
        return;
      }
      if (act !== "box") {
        const [verb, kind] = act.split("-") as [string, Kind];
        drag = { kind, moved: false, added: verb === "add", sy: y, from: b[kind] };
      } else if (!selectedRef.current) {
        selectedRef.current = true;
        bump();
      }
      dirtyRef.current = true;
    };

    const swallowLegacy = (e: Event) => {
      if (swallow) e.stopPropagation();
    };

    const onMove = (e: PointerEvent) => {
      const { x, y } = rel(e);

      if (drag) {
        if (!drag.moved && Math.abs(y - drag.sy) < 3) return;
        const price = series.coordinateToPrice(y) as number | null;
        if (price == null) return;
        drag.moved = true;
        setLevel(drag.kind, price);
        dirtyRef.current = true;
        return;
      }

      const act = container.contains(e.target as Node) ? hitAt(x, y) : null;
      container.classList.toggle("dt-grab", !!act?.startsWith("drag"));
      container.classList.toggle("dt-hover", !!act && !act.startsWith("drag"));
    };

    // the order is only sent to Binance when the drag is released
    const onUp = (e: PointerEvent) => {
      swallow = false;
      const d = drag;
      drag = null;
      const b = boxRef.current;
      if (!d || !b) return;
      if (e.type === "pointercancel") {
        b[d.kind] = d.from;
        cbRef.current.onEdit?.({ [d.kind]: d.from });
      } else {
        if (d.added && !d.moved) setLevel(d.kind, defaultLevel(d.kind));
        if (d.moved || d.added) cbRef.current.onCommit?.(d.kind, b[d.kind]);
      }
      dirtyRef.current = true;
    };

    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement | null)?.isContentEditable) return;

      if (e.key === "Escape" && selectedRef.current) {
        selectedRef.current = false;
        bump();
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedRef.current) {
        const b = boxRef.current;
        if (b && !b.executed) {
          e.preventDefault();
          removeTrade();
        }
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
    setTrade,
  };
}

/* ---------------- chart ---------------- */

const DEFAULT_INTERVAL = "30s";
const TIMEFRAMES = ["30s", "1m", "5m", "15m", "1h", "4h", "1d"];

const INTERVAL_SECS: Record<string, number> = {
  "30s": 30,
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

// how many past candles are visible when the chart loads (zoomed in)
const VISIBLE_BARS = 15;
const FUTURE_BARS = 7;

type RawKline = [number, string, string, string, string, string, ...unknown[]];

// Binance futures has no 30s kline, so 1s klines are grouped into 30s candles (gaps filled flat)
const aggregateKlines = (raw: RawKline[], secs: number): Candle[] => {
  const out: Candle[] = [];
  for (const k of raw) {
    const bucket = Math.floor(k[0] / 1000 / secs) * secs;
    const o = parseFloat(k[1]);
    const h = parseFloat(k[2]);
    const l = parseFloat(k[3]);
    const c = parseFloat(k[4]);
    const v = parseFloat(k[5]);
    const last = out[out.length - 1];
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, h);
      last.low = Math.min(last.low, l);
      last.close = c;
      last.volume += v;
    } else {
      if (last) {
        for (let t = last.time + secs; t < bucket; t += secs) {
          out.push({
            time: t as LightweightCharts.UTCTimestamp,
            open: last.close,
            high: last.close,
            low: last.close,
            close: last.close,
            volume: 0,
          });
        }
      }
      out.push({ time: bucket as LightweightCharts.UTCTimestamp, open: o, high: h, low: l, close: c, volume: v });
    }
  }
  return out;
};

const AdvancedChart = memo(function AdvancedChart({
  tradeLines,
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
  onTpSlCommit,
  simPrice,
}: AdvancedChartProps) {
  const chartInstance = useRef<LightweightCharts.IChartApi | null>(null);
  const seriesRef = useRef<LightweightCharts.ISeriesApi<"Candlestick"> | null>(null);
  const candlesRef = useRef<Candle[]>([]);
  const currentChartTimeRef = useRef<number>(Math.floor(Date.now() / 1000));
  const tradeOpenTimeRef = useRef<number | null>(null);
  const hadTradeLinesRef = useRef(false);

  const container = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const simPriceRef = useRef<number | null>(null);
  const simRef = useRef<{ baseTime: number; ticks: number; startIdx: number; candles: Candle[]; avgVol: number } | null>(null);
  const simRunningRef = useRef(false);
  const lastTradeRunningRef = useRef(false);
  const latestLinesRef = useRef(tradeLines);
  latestLinesRef.current = tradeLines;

  const [interval, setInterval] = useState(DEFAULT_INTERVAL);
  const [isChartReady, setIsChartReady] = useState(false);
  const [livePrice, setLivePrice] = useState<number | null>(null);

  const secsRef = useRef(INTERVAL_SECS[interval] || 30);
  secsRef.current = INTERVAL_SECS[interval] || 30;

  const tradeBox = useTradeBox({
    chartRef: chartInstance,
    seriesRef,
    candlesRef,
    containerRef: container,
    canvasRef,
    secsRef,
    ready: isChartReady,
    onEdit: onTpSlChange,
    onCommit: onTpSlCommit,
    onRemove: onRemoveTrade,
    onCloseTrade: onClose,
  });
  const { setTrade } = tradeBox;

  useEffect(() => {
    onIntervalChange?.(interval);
  }, [interval]); // eslint-disable-line react-hooks/exhaustive-deps

  // create the chart once; ResizeObserver keeps it correct when the layout changes
  useEffect(() => {
    if (!container.current) return;

    const chart = LightweightCharts.createChart(container.current, {
      layout: { background: { color: "#000" }, textColor: "#DDD" },
      grid: { vertLines: { color: "rgba(255,255,255,0.05)" }, horzLines: { color: "rgba(255,255,255,0.05)" } },
      width: container.current.clientWidth,
      height: container.current.clientHeight,
      timeScale: { timeVisible: true, secondsVisible: true, borderVisible: false },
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

  // load candles + websocket
  useEffect(() => {
    if (!isChartReady || !seriesRef.current) return;

    let isCurrent = true;
    let raf = 0;
    let latestPrice: number | null = null;

    seriesRef.current.setData([]);
    candlesRef.current = [];
    simRef.current = null;
    simRunningRef.current = false;

    const sym = symbol.replace("/", "").toUpperCase();
    const secs = INTERVAL_SECS[interval] || 30;
    const is30s = interval === "30s";

    if (wsRef.current) {
      wsRef.current.onmessage = null;
      wsRef.current.close();
      wsRef.current = null;
    }

    const restBase = "https://fapi.binance.com/fapi/v1";
    const wsBase = "fstream.binance.com/market";

    const withFuture = (arr: Candle[]) => {
      const last = arr[arr.length - 1];
      if (!last) return arr;
      const future = Array.from({ length: FUTURE_BARS }, (_, i) => ({
        time: (last.time + secs * (i + 1)) as LightweightCharts.UTCTimestamp,
        open: last.close,
        high: last.close,
        low: last.close,
        close: last.close,
      }));
      return [...arr, ...future];
    };

    const render = () => {
      if (!isCurrent || !seriesRef.current) return;
      seriesRef.current.setData(withFuture(candlesRef.current));
    };

    // zoomed in: only the latest bars + the empty space for the trade box
    const zoom = () => {
      const len = candlesRef.current.length;
      if (!len) return;
      chartInstance.current?.timeScale().setVisibleLogicalRange({
        from: Math.max(0, len - VISIBLE_BARS),
        to: len + FUTURE_BARS,
      });
    };

    // while the demo price runs, the real feed no longer drives the chart
    const simulating = () => simPriceRef.current != null || simRef.current != null;

    const pushPrice = (p: number) => {
      if (simulating()) return;
      currentChartTimeRef.current = candlesRef.current[candlesRef.current.length - 1]?.time ?? currentChartTimeRef.current;
      onPriceUpdate(String(p)); // full precision, so low-priced coins are not rounded
      setLivePrice(p);
    };

    /* ---------- 30s: 1s spot klines for history, futures trades for live ---------- */
    const start30s = async () => {
      try {
        const rows: RawKline[] = [];
        let endTime: number | undefined;
        for (let page = 0; page < 3; page++) {
          const url = `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=1s&limit=1000${endTime ? `&endTime=${endTime}` : ""}`;
          const res = await fetch(url);
          const raw = await res.json();
          if (!isCurrent) return;
          if (!Array.isArray(raw) || raw.length === 0) break;
          rows.unshift(...(raw as RawKline[]));
          endTime = (raw[0] as RawKline)[0] - 1;
        }
        candlesRef.current = aggregateKlines(rows, secs);
      } catch {
        candlesRef.current = [];
      }
      if (!isCurrent) return;

      if (candlesRef.current.length) {
        render();
        zoom();
      }

      const socket = new WebSocket(`wss://${wsBase}/ws/${sym.toLowerCase()}@aggTrade`);
      wsRef.current = socket;

      const flush = () => {
        raf = 0;
        if (!isCurrent) return;
        render();
        if (latestPrice !== null) pushPrice(latestPrice);
      };

      socket.onmessage = (event) => {
        if (!isCurrent || simulating()) return;
        const m = JSON.parse(event.data);
        const p = parseFloat(m.p);
        const q = parseFloat(m.q);
        if (!Number.isFinite(p)) return;

        const bucket = Math.floor(m.T / 1000 / secs) * secs;
        const arr = candlesRef.current;
        const last = arr[arr.length - 1];

        if (last && last.time === bucket) {
          last.high = Math.max(last.high, p);
          last.low = Math.min(last.low, p);
          last.close = p;
          last.volume += q;
        } else {
          if (last) {
            for (let t = last.time + secs; t < bucket; t += secs) {
              arr.push({
                time: t as LightweightCharts.UTCTimestamp,
                open: last.close,
                high: last.close,
                low: last.close,
                close: last.close,
                volume: 0,
              });
            }
          }
          arr.push({ time: bucket as LightweightCharts.UTCTimestamp, open: p, high: p, low: p, close: p, volume: q });
          if (arr.length === 1) {
            render();
            zoom();
          }
        }

        latestPrice = p;
        if (!raf) raf = requestAnimationFrame(flush);
      };
    };

    /* ---------- other timeframes: normal futures klines + kline stream ---------- */
    const startKlines = () => {
      fetch(`${restBase}/klines?symbol=${sym}&interval=${interval}&limit=300`)
        .then((res) => res.json())
        .then((raw: RawKline[]) => {
          if (!isCurrent || !Array.isArray(raw) || raw.length === 0) return;

          candlesRef.current = raw.map((c) => ({
            time: (c[0] / 1000) as LightweightCharts.UTCTimestamp,
            open: parseFloat(c[1]),
            high: parseFloat(c[2]),
            low: parseFloat(c[3]),
            close: parseFloat(c[4]),
            volume: parseFloat(c[5]),
          }));
          render();
          zoom();

          const socket = new WebSocket(`wss://${wsBase}/ws/${sym.toLowerCase()}@kline_${interval}`);
          wsRef.current = socket;

          socket.onmessage = (event) => {
            if (!isCurrent || simulating()) return;

            const k = JSON.parse(event.data).k;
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

            render();
            pushPrice(candle.close);
          };
        })
        .catch(() => {});
    };

    if (is30s) start30s();
    else startKlines();

    return () => {
      isCurrent = false;
      if (raf) cancelAnimationFrame(raf);
      if (wsRef.current) {
        wsRef.current.onmessage = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [isChartReady, symbol, interval]); // eslint-disable-line react-hooks/exhaustive-deps

  // draw the demo price as candles (kept after the trade closes)
  useEffect(() => {
    simPriceRef.current = simPrice ?? null;
    if (simPrice == null) {
      simRunningRef.current = false;
      return;
    }
    const lastShown = candlesRef.current[candlesRef.current.length - 1];
    if (!seriesRef.current || !lastShown) return;

    const secs = INTERVAL_SECS[interval] || 30;
    if (!simRef.current) {
      const vols = candlesRef.current.slice(-20).map((c) => c.volume);
      const avgVol = vols.reduce((a, b) => a + b, 0) / vols.length;
      simRef.current = { baseTime: lastShown.time, ticks: 0, startIdx: 0, candles: [{ ...lastShown }], avgVol };
    }
    const sim = simRef.current;

    const running = !!latestLinesRef.current;
    const justEnded = !running && lastTradeRunningRef.current;
    if (simRunningRef.current && lastTradeRunningRef.current !== running) simRunningRef.current = false;
    lastTradeRunningRef.current = running;
    const perCandle = running ? SIM_TICKS_PER_CANDLE : IDLE_TICKS_PER_CANDLE;

    if (!simRunningRef.current) {
      simRunningRef.current = true;
      if (justEnded) {
        sim.startIdx = sim.candles.length - 1;
        sim.ticks = perCandle - (4 + Math.floor(Math.random() * 3));
      } else {
        sim.startIdx = sim.candles.length - 1;
        sim.ticks = 0;
      }
    }

    const step = Math.floor(sim.ticks / perCandle);
    const idx = sim.startIdx + (running ? Math.min(SIM_MAX_CANDLES - 1, step) : step);
    sim.ticks++;

    let candle = sim.candles[idx];
    if (!candle) {
      const open = sim.candles[idx - 1].close;
      candle = { time: (sim.baseTime + secs * idx) as LightweightCharts.UTCTimestamp, open, high: open, low: open, close: open, volume: 0 };
      sim.candles[idx] = candle;
    }
    candle.high = Math.max(candle.high, simPrice);
    candle.low = Math.min(candle.low, simPrice);
    candle.close = simPrice;
    candle.volume += (sim.avgVol / perCandle) * rand(0.4, 1.6);

    const lastTime = sim.baseTime + secs * idx;
    currentChartTimeRef.current = lastTime;
    candlesRef.current = [...candlesRef.current.filter((c) => c.time < sim.baseTime), ...sim.candles.filter(Boolean)];
    const future = Array.from({ length: FUTURE_BARS }, (_, i) => ({
      time: (lastTime + secs * (i + 1)) as LightweightCharts.UTCTimestamp,
      open: simPrice,
      high: simPrice,
      low: simPrice,
      close: simPrice,
    }));
    setLivePrice(simPrice);
    seriesRef.current.setData([...candlesRef.current, ...future]);
  }, [simPrice]); // eslint-disable-line react-hooks/exhaustive-deps

  // remember when the trade box was first opened (its left edge)
  useEffect(() => {
    if (tradeLines && !hadTradeLinesRef.current) {
      tradeOpenTimeRef.current = currentChartTimeRef.current;
    }
    if (!tradeLines) tradeOpenTimeRef.current = null;
    hadTradeLinesRef.current = !!tradeLines;
  }, [tradeLines]);

  // trade (QuickTradeDemo) -> long/short box with entry, TP and SL
  useEffect(() => {
    if (!tradeLines || !Number.isFinite(tradeLines.entry) || tradeLines.entry <= 0) {
      setTrade(null);
      return;
    }

    const { entry, side, amount = 0, leverage = 1 } = tradeLines;
    const isBuy = side.toUpperCase() === "BUY";
    const valid = (v: number) => Number.isFinite(v) && v > 0;
    const tp = valid(tradeLines.tp) ? tradeLines.tp : 0; // 0 = not set
    const sl = valid(tradeLines.sl) ? tradeLines.sl : 0;
    const pnlAt = (target: number) => amount * leverage * (isBuy ? (target - entry) / entry : (entry - target) / entry);

    const secs = INTERVAL_SECS[interval] || 30;
    const t0 = tradeOpenTimeRef.current ?? currentChartTimeRef.current;

    setTrade({
      side,
      entry,
      tp,
      sl,
      t0,
      t1: t0 + secs * FUTURE_BARS,
      editable: canAdjustTpSl,
      executed: isExecuted,
      canClose: !!canClose,
      qty: ((amount * leverage) / entry).toFixed(4),
      tpPnl: pnlAt(tp),
      slPnl: pnlAt(sl),
      pnl: livePrice !== null ? pnlAt(livePrice) : null,
      confidence: tradeLines.confidence,
      reason: tradeLines.reason,
      ref: isExecuted && livePrice ? livePrice : entry,
    });
  }, [tradeLines, livePrice, interval, canAdjustTpSl, isExecuted, canClose, setTrade]);

  return (
    <div className="flex-1 min-h-0 w-full bg-black relative overflow-hidden flex flex-col">
      <style>{`
        .dt-hover, .dt-hover * { cursor: pointer !important; }
        .dt-grab, .dt-grab * { cursor: ns-resize !important; }
      `}</style>

      <div className="absolute top-0 left-0 z-20 flex items-center gap-1 pointer-events-none p-2">
        <SymbolPicker symbol={symbol} onSelect={(s) => onSymbolChange?.(s)} disabled={symbolLocked} />

        <div className="pointer-events-auto">
          <Select value={interval} onValueChange={setInterval}>
            <SelectTrigger className="border-none bg-transparent p-2 focus:ring-0 focus:ring-offset-0 gap-1 text-[11px] font-semibold text-white/70 hover:text-white transition-colors cursor-pointer outline-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent side="top" sideOffset={3} align="start" position="popper" className="text-white border-0">
              {TIMEFRAMES.map((tf) => (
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

      {/* trade box layer (never intercepts events; the engine listens on the chart container) */}
      <canvas ref={canvasRef} className="absolute inset-0 z-[5] h-full w-full pointer-events-none" />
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

/* ---------------- demo navbar ---------------- */

const SERVER_IP = "15.252.188.100";
const BINANCE_REF_LINK = "https://www.binance.com/register?ref=YCOBTLY6";
const GMAIL_LINK = "mailto:richacle.ai@gmail.com";
const fieldClass =
  "w-full rounded-lg bg-white/5 px-3 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/25 focus:bg-white/10";
const labelClass = "px-1 text-[11px] uppercase tracking-wider text-white/40";
const navBtnClass =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white select-none";

const randomKey = (n = 64) => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
};

const BinanceIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z" />
  </svg>
);

function FakeBinancePopover({ onClose, onDemo }: { onClose: () => void; onDemo: () => void }) {
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [loading, setLoading] = useState(false);
  const [showTip, setShowTip] = useState(false);

  useEffect(() => {
    setKey(randomKey());
    setSecret(randomKey());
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
          <input type="text" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste your API key" className={fieldClass} />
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
                  <Info onClick={() => window.innerWidth < 768 && setShowTip((v) => !v)} size={12} className="text-white/30 transition-colors hover:text-white/70" />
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
            <a href={BINANCE_REF_LINK} target="_blank" rel="noopener noreferrer sponsored" className="text-white underline decoration-white/30 underline-offset-2 hover:decoration-white">
              Create one free
            </a>
          </p>
          <p className="flex items-center gap-1">
            Need help?{" "}
            <a href={GMAIL_LINK} className="text-white underline decoration-white/30 underline-offset-2 hover:decoration-white">
              Support
            </a>
            <button type="button" onClick={onDemo} className="cursor-pointer flex items-center gap-1 text-white underline decoration-white/30 underline-offset-2 hover:decoration-white">
            <Play size={13} className="fill-white text-white" />
              How to connect Binance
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
  isExecuted,
  onPump,
  onDump,
  onUpgrade,
}: {
  balanceInput: string;
  onBalanceChange: (v: string) => void;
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
    <nav className="h-14 shrink-0 bg-black flex items-center justify-between px-3 md:px-12 border-b border-white/5 relative z-30">
      {/* LOGO = PUMP while a trade is open */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img onClick={() => isExecuted && onPump()} className="h-8 md:h-10 cursor-pointer select-none" src="/logo.png" alt="Richacle" draggable={false} />

      <div className="relative">
        <div className="flex items-center gap-1">
          

          <div className="flex items-center pl-2 text-sm font-medium text-white sm:px-3 sm:text-base">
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

          {/* BINANCE = DUMP while a trade is open, otherwise the connect popover */}
          <button
            type="button"
            onClick={() => (isExecuted ? onDump() : setShowBinance((v) => !v))}
            aria-label="Binance"
            className={`${navBtnClass} px-2 py-1.5 md:px-3.5`}
          >
            <span className="hidden md:inline">Binance</span>
            <BinanceIcon className="h-5 w-5 text-white md:hidden" />
          </button>

          <button type="button" onClick={onUpgrade} className="relative hidden sm:inline-flex cursor-pointer items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white/10">
            Upgrade
          </button>
        </div>

        <AnimatePresence>
          {showBinance && <FakeBinancePopover onClose={() => setShowBinance(false)} onDemo={openDemo} />}
        </AnimatePresence>
      </div>

      <DemoVideoModal open={demoOpen} onClose={() => setDemoOpen(false)} videoUrl={DEMO_VIDEO_URL} />
    </nav>
  );
}

/* ---------------- page ---------------- */

function VibeTradingUIContent() {
  const hasClosedRef = useRef(false);
  const closingRef = useRef(false);
  const liveLevelsRef = useRef({ tp: 0, sl: 0 }); // orders that really exist on Binance
  const queueRef = useRef<Promise<void>>(Promise.resolve()); // TP / SL requests run one by one
  const signalHandledRef = useRef(false);

  const searchParams = useSearchParams();

  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [balanceInput, setBalanceInput] = useState("2571.38");
  const balance = parseFloat(balanceInput) || 0;
  const [simPrice, setSimPrice] = useState<number | null>(null);
  const [hasSim, setHasSim] = useState(false);
  const nudgeRef = useRef(0); // pump / dump offset in price units
  const exitPriceRef = useRef<number | null>(null);
  const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
  const [activeTimeframe, setActiveTimeframe] = useState(DEFAULT_INTERVAL);
  const [pendingSetup, setPendingSetup] = useState<any>(null);

  const linesRef = useRef<TradeLines | null>(null);
  linesRef.current = activeLines;
  const currentPriceRef = useRef<string | null>(null);
  currentPriceRef.current = currentPrice;
  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;

  const canAdjustTpSl = !!activeLines && isExecuted && !isTrading && !isClosing; // only on an open position

  /* URL signal -> QuickTradeDemo */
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
      entry: Number(d.entry_price) || 0,
      seq: Date.now(),
    });
  }, []);

  /* chart lines <-> QuickTradeDemo */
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
  }, []);

  const drawQuickSignal = React.useCallback((l: QuickLines) => {
    setActiveLines({ ...l, startTime: Math.floor(Date.now() / 1000) });
  }, []);

  const clearQuickSignal = React.useCallback(() => {
    setActiveLines(null);
  }, []);

  // QuickTradeDemo still reports AI chart payloads; the chart no longer uses them
  const handleAiChart = React.useCallback((_c: any) => {}, []);

  /* effects */
  useEffect(() => {
    if (signalHandledRef.current) return;
    const signal = parseSignal(searchParams);
    if (!signal) return;
    signalHandledRef.current = true;
    applySetup(signal);
  }, [searchParams, applySetup]);

  useEffect(() => {
    if (isExecuted) hasClosedRef.current = false;
  }, [isExecuted]);

  // Binance executes TP / SL itself; this keeps the screen in step while the page is open
  useEffect(() => {
    if (!isExecuted || isTrading || !activeLines || !currentPrice) return;
    if (hasClosedRef.current) return;

    const price = parseFloat(currentPrice);
    const { tp, sl } = liveLevelsRef.current;
    const isBuy = activeLines.side.toUpperCase() === "BUY";

    const tpHit = tp > 0 && (isBuy ? price >= tp : price <= tp);
    const slHit = sl > 0 && (isBuy ? price <= sl : price >= sl);

    if (tpHit || slHit) {
      hasClosedRef.current = true;
      exitPriceRef.current = tpHit ? tp : sl;
      handleCloseOrder(activeSymbol);
      if (tpHit) toast(`Take profit reached ${tp}`);
      else toast.error(`Stop loss reached ${sl}`);
    }
  }, [currentPrice, isExecuted, isTrading, activeLines, activeSymbol]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setEmail(session?.user?.email || "");
    })();
  }, []);

  /* demo price while a trade is open: natural path never hits TP / SL, pump / dump can */
  useEffect(() => {
    if (!isExecuted || !linesRef.current) return;
    const { entry, side } = linesRef.current;
    const dir = side.toUpperCase() === "BUY" ? 1 : -1;
    const decimals = priceDecimals(entry);
    const margin = entry * 0.0002;
    setHasSim(true);
    nudgeRef.current = 0;

    const path = buildSimPath();
    const settleAt = path[path.length - 1][0];
    let t = 0;
    let walk = 0;
    const id = window.setInterval(() => {
      t++;
      const calm = t > settleAt ? 0.25 : 1;
      walk = walk * 0.92 + (Math.random() - 0.5) * SIM_NOISE * calm;
      const wave = Math.sin(t / 14) * SIM_WAVE * Math.min(1, t / 30) * calm;
      const prog = Math.max(-SIM_LIMIT, Math.min(SIM_LIMIT, pathAt(path, t) + wave + walk));

      // move in "profit units", then keep the natural path inside the levels the user set
      let gain = prog * entry * (prog >= 0 ? DEF_TP : DEF_SL);
      const { tp, sl } = liveLevelsRef.current;
      const tpMargin = tp > 0 ? Math.min(margin, Math.abs(tp - entry) * 0.25) : margin;
      const slMargin = sl > 0 ? Math.min(margin, Math.abs(sl - entry) * 0.25) : margin;
      if (tp > 0) gain = Math.min(gain, (tp - entry) * dir - tpMargin);
      if (sl > 0) gain = Math.max(gain, (sl - entry) * dir + slMargin);

      nudgeRef.current *= NUDGE_DECAY;
      const p = entry + gain * dir + nudgeRef.current;
      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);

    return () => {
      clearInterval(id);
      setSimPrice(null);
    };
  }, [isExecuted]);

  /* after a trade closes the price keeps moving like a calm market */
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
    const id = window.setInterval(() => {
      drift = drift * 0.9 + (Math.random() - 0.5) * IDLE_DRIFT;
      p *= 1 + drift + (Math.random() - 0.5) * IDLE_NOISE + ((anchor - p) / anchor) * IDLE_PULL;
      setSimPrice(p);
      setCurrentPrice(p.toFixed(decimals));
    }, SIM_TICK_MS);
    return () => clearInterval(id);
  }, [isExecuted, hasSim]);

  /* PUMP = Richacle logo, DUMP = Binance button */
  const nudgePrice = (dir: 1 | -1) => {
    const lines = linesRef.current;
    if (!lines || !isExecuted || closingRef.current || hasClosedRef.current) return;
    const { entry } = lines;
    const { tp, sl } = liveLevelsRef.current;
    const range = (tp > 0 ? Math.abs(tp - entry) : entry * DEF_TP) + (sl > 0 ? Math.abs(entry - sl) : entry * DEF_SL);
    const size = range * rand(NUDGE_MIN, NUDGE_MAX) * dir;
    const p = (parseFloat(currentPriceRef.current || "") || entry) + size;

    nudgeRef.current += size; // next ticks keep the move
    setSimPrice(p);
    setCurrentPrice(p.toFixed(priceDecimals(entry)));
  };

  /* actions */
  const redirectToUpgrade = () => {
    window.location.href = `https://mellvitta.vercel.app/pricing?email=${encodeURIComponent(email)}`;
  };

  // paper version of the trading APIs: nothing is sent to Binance
  const post = async (path: string, fields: Record<string, string>): Promise<any> => {
    if (path === "entry/open") {
      const amt = parseFloat(fields.amount) || 0;
      const entry = parseFloat(currentPriceRef.current || "");
      if (!entry) throw new Error("Waiting for the live price");
      if (amt <= 0 || amt > balance) throw new Error("Not enough balance");
      await sleep(800);
      return { entryPrice: entry };
    }
    if (path === "entry/close") {
      const lines = linesRef.current;
      const exit = exitPriceRef.current ?? parseFloat(currentPriceRef.current || "");
      exitPriceRef.current = null;
      await sleep(600);
      if (lines && exit) {
        const dir = lines.side.toUpperCase() === "BUY" ? 1 : -1;
        const pnl = ((exit - lines.entry) / lines.entry) * dir * (lines.amount ?? 0) * (lines.leverage ?? 1);
        setBalanceInput((prev) => Math.max(0, (parseFloat(prev) || 0) + pnl).toFixed(2));
        toast(`PnL ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} USD`);
      }
      nudgeRef.current = 0;
      return {};
    }
    await sleep(250);
    return { price: Number(fields.price) };
  };

  // create, modify or cancel (price 0) one TP / SL order
  const syncLevel = (kind: Kind, price: number, symbol: string) => {
    queueRef.current = queueRef.current.then(async () => {
      const old = liveLevelsRef.current[kind];
      const name = kind === "tp" ? "Take profit" : "Stop loss";
      if (!price && !old) return;
      try {
        if (!price) {
          await post(`${kind}/cancel`, { symbol }).catch((e) => {
            if (!String(e.message).startsWith("No open order")) throw e;
          });
          liveLevelsRef.current[kind] = 0;
          toast(`${name} removed`);
        } else {
          const res = await post(`${kind}/${old ? "modify" : "create"}`, { symbol, price: String(price) });
          liveLevelsRef.current[kind] = Number(res.price) || price;
          toast(`${name} set at ${liveLevelsRef.current[kind]}`);
        }
      } catch (error) {
        toast.error(`${name}: ${error instanceof Error ? error.message : "Request failed"}`);
        handleChartTpSlChange({ [kind]: old }); // put the line back
      }
    });
    return queueRef.current;
  };

  const handleTpSlCommit = (kind: Kind, price: number) => {
    if (isExecuted) syncLevel(kind, price, activeSymbol); // before the order, lines are local only
  };

  const handleAccept = async (tradeParams: TradeParams) => {
    setIsTrading(true);

    try {
      const { symbol, side, leverage, amount } = tradeParams;
      const result = await post("entry/open", { symbol, side, leverage, amount });

      const realEntry = Number(result.entryPrice);
      const entryPx = realEntry || linesRef.current?.entry || tradeParams.entry;
      const isBuy = side.toUpperCase() === "BUY";
      const rawTp = linesRef.current?.tp ?? 0;
      const rawSl = linesRef.current?.sl ?? 0;

      // Keep TP/SL only if they are still on the valid side of the filled entry price
      const tp = rawTp > 0 && (isBuy ? rawTp > entryPx : rawTp < entryPx) ? rawTp : 0;
      const sl = rawSl > 0 && (isBuy ? rawSl < entryPx : rawSl > entryPx) ? rawSl : 0;

      liveLevelsRef.current = { tp: 0, sl: 0 };
      setActiveLines((prev) => (prev ? { ...prev, entry: entryPx, tp, sl } : prev));
      toast(`Order placed ${symbol}`);

      if (tp > 0) await syncLevel("tp", tp, symbol);
      if (sl > 0) await syncLevel("sl", sl, symbol);
      setIsExecuted(true);

      return realEntry;
    } catch (error) {
      console.error("Trade Error:", error);
      toast.error(error instanceof Error ? error.message : "An unexpected error occurred");
      return false;
    } finally {
      setIsTrading(false);
    }
  };

  const handleCloseOrder = async (symbol: string) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setIsClosing(true);

    const reset = () => {
      liveLevelsRef.current = { tp: 0, sl: 0 };
      clearQuickSignal();
      setIsExecuted(false);
      hasClosedRef.current = false;
    };

    try {
      const result = await post("entry/close", { symbol });
      if (result.warning) toast.error(result.warning);
      toast(`Position for ${symbol} has been closed.`);
      reset();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to close position";
      if (message.startsWith("No open position")) {
        toast(`Position for ${symbol} is already closed.`);
        reset();
      } else {
        // hasClosedRef stays set, so a crossed level does not retry on every price tick
        toast.error(message);
      }
    } finally {
      closingRef.current = false;
      setIsClosing(false);
    }
  };

  return (
    <>
      <div className="flex flex-col h-[100dvh] overflow-hidden">
      <FakeNavbar
        balanceInput={balanceInput}
        onBalanceChange={setBalanceInput}
        isExecuted={isExecuted}
        onPump={() => nudgePrice(1)}
        onDump={() => nudgePrice(-1)}
        onUpgrade={redirectToUpgrade}
      />
      <div className="flex flex-1 min-h-0 bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans">
        {/* chart (left) + QuickTradeDemo (right on laptop, below the chart on mobile) */}
        <div className="flex-1 flex flex-col md:flex-row min-w-0 min-h-0 relative">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
            <AdvancedChart
              symbol={activeSymbol}
              tradeLines={activeLines}
              onPriceUpdate={setCurrentPrice}
              onIntervalChange={(tf) => {
                setActiveTimeframe(tf);
                setHasSim(false);
              }}
              simPrice={simPrice}
              onClose={() => handleCloseOrder(activeSymbol)}
              onRemoveTrade={clearQuickSignal}
              isExecuted={isExecuted}
              canClose={isExecuted && !isClosing}
              canAdjustTpSl={canAdjustTpSl}
              onTpSlChange={handleChartTpSlChange}
              onTpSlCommit={handleTpSlCommit}
              onSymbolChange={(s) => {
                setCurrentPrice(null);
                setHasSim(false);
                setActiveSymbol(s);
              }}
              symbolLocked={isExecuted}
            />
          </div>

          <QuickTradeDemo
            demoBalance={balance}
            email={email}
            symbol={activeSymbol}
            timeframe={activeTimeframe}
            price={currentPrice}
            isExecuted={isExecuted}
            isTrading={isTrading}
            isClosing={isClosing}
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
            onChart={handleAiChart}
            chartActive={!!activeLines}
          />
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
    </>
  );
}

/* landscape phone: show the 1280x720 laptop layout, scaled to fit */
const STAGE_W = 1280;
const STAGE_H = 720;

type StageState = { mode: "pending" } | { mode: "normal" } | { mode: "stage"; scale: number; src: string };

function LaptopStage({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<StageState>({ mode: "pending" });

  useEffect(() => {
    const calc = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const landscapePhone = window.self === window.top && w > h && h < 600;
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