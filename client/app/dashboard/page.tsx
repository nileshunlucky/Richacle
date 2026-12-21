"use client";

import React, { useState, useEffect, useRef, useCallback, memo, Suspense } from "react";
import QuickTrade, { type QuickLines } from "@/components/QuickTrade";
import Navbar from "@/components/Navbar";
import { ChevronDown, X, Search, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import * as LightweightCharts from "lightweight-charts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSearchParams } from "next/navigation";

const cn = (...classes: (string | boolean | undefined | null)[]) => classes.filter(Boolean).join(" ");

/* ---------------- types ---------------- */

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
  onRemoveTrade?: () => void;
  canClose?: boolean;
  isExecuted?: boolean;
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
  onRemove,
  onCloseTrade,
}: TradeBoxDeps) {
  const [, force] = useState(0);
  const boxRef = useRef<TradeBox | null>(null);
  const selectedRef = useRef(false);
  const dirtyRef = useRef(true);
  const cbRef = useRef({ onEdit, onRemove, onCloseTrade });
  cbRef.current = { onEdit, onRemove, onCloseTrade };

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

  const closeTrade = useCallback(() => cbRef.current.onCloseTrade?.(), []);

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

    let drag: { handle: 1 | 2; moved: boolean; sx: number; sy: number } | null = null;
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
      const yt = toY(b.tp);
      const ys = toY(b.sl);
      if (x0 == null || x1 == null || ye == null || yt == null || ys == null) return null;
      return { b, xl: Math.min(x0, x1), wd: Math.abs(x1 - x0), xr: Math.max(x0, x1), ye, yt, ys };
    };

    const hitBox = (x: number, y: number) => {
      const g = geometry();
      if (!g) return false;
      return (
        x >= g.xl &&
        x <= g.xl + g.wd &&
        y >= Math.min(g.ye, g.yt, g.ys) &&
        y <= Math.max(g.ye, g.yt, g.ys)
      );
    };

    const hitHandle = (x: number, y: number): 1 | 2 | null => {
      const g = geometry();
      if (!g || !g.b.editable || !selectedRef.current) return null;
      if (Math.hypot(x - g.xr, y - g.yt) <= 10) return 1;
      if (Math.hypot(x - g.xr, y - g.ys) <= 10) return 2;
      return null;
    };

    // only TP / SL move (price only); the entry is fixed
    const moveHandle = (handle: 1 | 2, raw: number) => {
      const b = boxRef.current;
      if (!b) return;
      const isBuy = b.side.toUpperCase() === "BUY";
      const abs = Math.abs(b.entry);
      const decimals =
        abs >= 100 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.1 ? 4 : abs >= 0.01 ? 5 : abs >= 0.001 ? 6 : abs >= 0.0001 ? 7 : 8;
      const minStep = Math.pow(10, -decimals);
      let next: number;
      if (handle === 1) next = isBuy ? Math.max(b.entry + minStep, raw) : Math.min(b.entry - minStep, raw);
      else next = isBuy ? Math.min(b.entry - minStep, raw) : Math.max(b.entry + minStep, raw);
      next = Math.max(minStep, Number(next.toFixed(decimals)));
      if (handle === 1) b.tp = next;
      else b.sl = next;
      cbRef.current.onEdit?.(handle === 1 ? { tp: next } : { sl: next });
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
      const by = Math.max(8, Math.min(cy - bh / 2, plotH - bh - 8));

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

    const draw = () => {
      const { w, h, plotW, plotH } = dims();
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const g = geometry();
      if (!g) return;
      const { b, xl, wd, ye, yt, ys } = g;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();

      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(0,230,118,0.18)";
      ctx.fillRect(xl, Math.min(ye, yt), wd, Math.abs(yt - ye));
      ctx.fillStyle = "rgba(255,23,68,0.18)";
      ctx.fillRect(xl, Math.min(ye, ys), wd, Math.abs(ys - ye));

      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.strokeStyle = "#00E676";
      line({ x: xl, y: yt }, { x: xl + wd, y: yt });
      ctx.strokeStyle = "#FF1744";
      line({ x: xl, y: ys }, { x: xl + wd, y: ys });
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      line({ x: xl, y: ye }, { x: xl + wd, y: ye });

      const isEditing = !!drag && drag.moved;
      const selected = selectedRef.current && !isEditing;
      const mx = xl + wd / 2;
      const usd = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} USD`;

      if (selected) {
        const pct = (p: number) => `${p >= b.entry ? "+" : ""}${(((p - b.entry) / b.entry) * 100).toFixed(2)}%`;
        pill(`Target ${fmtP(b.tp)} (${pct(b.tp)})  ${usd(b.tpPnl)}`, mx, yt + (yt < ye ? 14 : -14), "rgba(0,230,118,0.92)", "#000", "center");
        pill(`Stop ${fmtP(b.sl)} (${pct(b.sl)})  ${usd(b.slPnl)}`, mx, ys + (ys < ye ? 14 : -14), "rgba(255,23,68,0.92)", "#fff", "center");
      }

      // middle line: confidence + reason, only when the box is clicked
      if (selected && b.confidence !== undefined) {
        aiCard(`${b.confidence}%`, b.reason ?? "", mx, ye, plotW, plotH);
      }
      ctx.restore();

      // handles (TP / SL) for the selected, editable box
      if (selectedRef.current && b.editable) {
        for (const y of [yt, ys]) {
          ctx.beginPath();
          ctx.arc(xl + wd, y, 5, 0, Math.PI * 2);
          ctx.fillStyle = "#0d0d0d";
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#fff";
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

      const handle = hitHandle(x, y);
      if (handle) {
        swallow = true;
        e.preventDefault();
        e.stopPropagation();
        drag = { handle, moved: false, sx: x, sy: y };
        dirtyRef.current = true;
        return;
      }

      if (hitBox(x, y)) {
        swallow = true;
        e.preventDefault();
        e.stopPropagation();
        if (!selectedRef.current) {
          selectedRef.current = true;
          bump();
        }
        dirtyRef.current = true;
        return;
      }

      if (selectedRef.current) {
        selectedRef.current = false;
        bump();
      }
    };

    const swallowLegacy = (e: Event) => {
      if (swallow) e.stopPropagation();
    };

    const onMove = (e: PointerEvent) => {
      const { x, y } = rel(e);

      if (drag) {
        if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) < 3) return;
        const price = series.coordinateToPrice(y) as number | null;
        if (price == null) return;
        drag.moved = true;
        moveHandle(drag.handle, price);
        dirtyRef.current = true;
        return;
      }

      const inside = container.contains(e.target as Node);
      container.classList.toggle("dt-hover", inside && (hitBox(x, y) || !!hitHandle(x, y)));
    };

    const onUp = () => {
      swallow = false;
      if (drag) {
        drag = null;
        dirtyRef.current = true;
      }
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
    selected: selectedRef.current ? boxRef.current : null,
    setTrade,
    removeTrade,
    closeTrade,
  };
}

type TradeBoxApi = ReturnType<typeof useTradeBox>;

/* small bar under the chart when the trade box is selected */
const TradeBar = memo(function TradeBar({ api }: { api: TradeBoxApi }) {
  const b = api.selected;
  if (!b) return null;
  const isLong = b.side.toUpperCase() === "BUY";

  return (
    <div className="absolute z-20 inset-x-0 mx-auto w-fit bottom-10 md:bottom-12 max-w-[calc(100%-1rem)] rounded-2xl bg-[#0d0d0d] shadow-2xl flex items-center gap-1 p-1.5 overflow-x-auto dt-noscroll">
      <span className="px-2 shrink-0 text-[11px] font-semibold text-white/50 whitespace-nowrap">
        Trade position, {isLong ? "Long" : "Short"}
      </span>
      <div className="shrink-0 w-px h-5 bg-white/10 mx-1" />
      {b.executed ? (
        <button
          onClick={api.closeTrade}
          disabled={!b.canClose}
          className="px-3 h-8 shrink-0 rounded-lg text-[12px] font-semibold text-white/80 hover:bg-zinc-800 hover:text-[#FF1744] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Close position
        </button>
      ) : (
        <>
          {b.editable && (
            <span className="px-2 shrink-0 text-[11px] text-white/40 whitespace-nowrap hidden sm:inline">
              Drag target or stop to adjust
            </span>
          )}
          <button
            title="Remove (Del)"
            aria-label="Remove trade box"
            onClick={api.removeTrade}
            className="relative flex items-center justify-center w-8 h-8 shrink-0 rounded-lg text-white/60 hover:text-[#FF1744] hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <Trash2 size={15} />
          </button>
        </>
      )}
    </div>
  );
});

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

    const pushPrice = (p: number) => {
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
        if (!isCurrent) return;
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
            if (!isCurrent) return;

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

  // remember when the trade box was first opened (its left edge)
  useEffect(() => {
    if (tradeLines && !hadTradeLinesRef.current) {
      tradeOpenTimeRef.current = currentChartTimeRef.current;
    }
    if (!tradeLines) tradeOpenTimeRef.current = null;
    hadTradeLinesRef.current = !!tradeLines;
  }, [tradeLines]);

  // trade (QuickTrade) -> long/short box with entry, TP and SL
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
    });
  }, [tradeLines, livePrice, interval, canAdjustTpSl, isExecuted, canClose, setTrade]);

  return (
    <div className="flex-1 min-h-0 w-full bg-black relative overflow-hidden flex flex-col">
      <style>{`
        .dt-hover, .dt-hover * { cursor: pointer !important; }
        .dt-noscroll { scrollbar-width: none; }
        .dt-noscroll::-webkit-scrollbar { display: none; }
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

      <TradeBar api={tradeBox} />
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

/* ---------------- page ---------------- */

function VibeTradingUIContent() {
  const hasClosedRef = useRef(false);
  const signalHandledRef = useRef(false);

  const searchParams = useSearchParams();

  const [isTrading, setIsTrading] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isExecuted, setIsExecuted] = useState(false);
  const [activeLines, setActiveLines] = useState<TradeLines | null>(null);
  const [chartTpSl, setChartTpSl] = useState<ExternalTpSl | null>(null);
  const [currentPrice, setCurrentPrice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [activeSymbol, setActiveSymbol] = useState("BTC/USDT");
  const [activeTimeframe, setActiveTimeframe] = useState(DEFAULT_INTERVAL);
  const [isWidgetActive, setIsWidgetActive] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [pendingSetup, setPendingSetup] = useState<any>(null);

  const activeSymbolRef = useRef(activeSymbol);
  activeSymbolRef.current = activeSymbol;

  const canAdjustTpSl = !!activeLines && isWidgetActive && !isTrading && !isExecuted;

  /* URL signal -> QuickTrade */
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

  // QuickTrade still reports AI chart payloads; the chart no longer uses them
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

      // once filled, the box moves to the real fill price
      const realEntry = Number(result.entryPrice);
      setIsExecuted(true);
      setActiveLines((prev) => (prev && realEntry > 0 ? { ...prev, entry: realEntry } : prev));
      toast(`Order placed ${tradeParams.symbol}`);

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

      toast(`Position for ${symbol} has been closed.`);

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

  return (
    <>
      <Navbar isVerified={isVerified} />
      <div className="flex h-[94vh] bg-[#0a0a0a] text-[#d1d1d1] overflow-hidden font-sans">
        {/* chart (left) + QuickTrade (right on laptop, below the chart on mobile) */}
        <div className="flex-1 flex flex-col md:flex-row min-w-0 min-h-0 relative">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative">
            <AdvancedChart
              symbol={activeSymbol}
              tradeLines={activeLines}
              onPriceUpdate={setCurrentPrice}
              onIntervalChange={setActiveTimeframe}
              onClose={() => handleCloseOrder(activeSymbol)}
              onRemoveTrade={clearQuickSignal}
              isExecuted={isExecuted}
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