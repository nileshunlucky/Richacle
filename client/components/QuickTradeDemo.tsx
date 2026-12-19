"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { toast } from "sonner";

type Side = "BUY" | "SELL";
type Chip = "min" | "10" | "25" | "50" | "max";

export interface QuickLines {
  entry: number;
  tp: number;
  sl: number;
  side: string;
  amount?: number;
  leverage?: number;
}

export interface QuickSetup {
  symbol: string;
  side: string;
  tp: number;
  sl: number;
  leverage?: number;
  amount?: number;
  entry?: number;
  seq: number;
}

export interface ExternalTpSl {
  tp?: string;
  sl?: string;
  seq: number;
}

interface Props {
  email: string; // for the real AI call
  symbol: string;
  timeframe: string;
  price: string | null;
  balance: number; // fake paper balance from the nav bar
  isExecuted: boolean;
  isTrading: boolean;
  isClosing: boolean;
  /** Laptop layout: 300px side panel, leverage / TP / SL always visible.
   *  When omitted, falls back to a (min-width: 768px) media query. */
  laptop?: boolean;
  setup?: QuickSetup | null;
  externalTpSl?: ExternalTpSl | null; // TP/SL dragged on the chart
  onSignal: (lines: QuickLines) => void;
  onLinesChange: (patch: Partial<QuickLines>) => void;
  onClear: () => void;
  onChart?: (chart: any) => void; // AI chart payload (indicators + drawings)
  chartActive?: boolean; // false when the trade box was removed from the chart
  onTrade: (p: {
    symbol: string;
    side: string;
    leverage: string;
    amount: string;
    tp: string;
    sl: string;
    entry: number;
  }) => Promise<number | boolean | void>;
  onClose: () => void;
  onOutOfCredits: () => void; // AI returned 403
}

const API = "https://api.richacle.com";
const MIN_NOTIONAL = 100;
const MIN_TARGET = 101;
const MAX_SHARE = 0.95;
const MAX_LEV = 125;
const LEV_MARKS = [1, 25, 50, 75, 100, 125];
const RR = 3;

const SL_PCT: Record<string, number> = {
  "1m": 0.002,
  "5m": 0.003,
  "15m": 0.005,
  "1h": 0.01,
  "4h": 0.02,
  "1d": 0.04,
};

const CHIPS: { id: Chip; label: string }[] = [
  { id: "min", label: "Min" },
  { id: "10", label: "10%" },
  { id: "25", label: "25%" },
  { id: "50", label: "50%" },
  { id: "max", label: "Max" },
];

const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const num = (v: string) => {
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : 0;
};
const fmt = (x: number) => String(Number(x.toFixed(x >= 1000 ? 2 : x >= 1 ? 4 : 8)));
const fmtPrice = (p: number) => {
  const d = p >= 100 ? 2 : p >= 1 ? 3 : p >= 0.1 ? 4 : 6;
  return p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtMoney = (v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const capOf = (avail: number) => Math.max(0, Math.floor(avail * MAX_SHARE * 100) / 100);

export default function QuickTradeDemo({
  email,
  symbol,
  timeframe,
  price,
  balance,
  isExecuted,
  isTrading,
  isClosing,
  laptop,
  setup,
  externalTpSl,
  onSignal,
  onLinesChange,
  onClear,
  onChart,
  chartActive = true,
  onTrade,
  onClose,
  onOutOfCredits,
}: Props) {
  const [side, setSide] = useState<Side>("BUY");
  const [amount, setAmount] = useState("");
  const [chip, setChip] = useState<Chip | null>("min");
  const [leverage, setLeverage] = useState(1);

  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [mode, setMode] = useState<"auto" | "custom">("auto");

  const [open, setOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [entry, setEntry] = useState(0);
  const [note, setNote] = useState<{ side: Side; reason: string; basis: string; confidence: number } | null>(null);
  const [why, setWhy] = useState(false);

  // laptop: leverage / TP / SL always visible. mobile: toggle.
  // The page passes `laptop` explicitly; the media query is only a fallback when it is not passed.
  const [mqDesktop, setMqDesktop] = useState(false);
  useEffect(() => {
    if (laptop !== undefined) return;
    const mq = window.matchMedia("(min-width: 768px)");
    const f = () => setMqDesktop(mq.matches);
    f();
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, [laptop]);
  const isDesktop = laptop ?? mqDesktop;
  const expanded = open || isDesktop;

  const tradeInFlightRef = useRef(false);
  const autoSetupDoneRef = useRef(false);
  const lastExtSeqRef = useRef(0);

  const live = parseFloat(price || "") || 0;
  const locked = isExecuted || isTrading || isClosing;
  const busy = isTrading || isClosing;
  const isBuy = side === "BUY";
  const amt = num(amount);

  const lev = Math.max(1, leverage);
  const notional = amt * lev;
  const minMarginAtLev = Math.ceil((MIN_TARGET / lev) * 100) / 100;
  const minPossibleMargin = Math.ceil((MIN_TARGET / MAX_LEV) * 100) / 100;

  const hasBalance = balance > 0;
  const maxAffordable = capOf(balance);
  const trulyInsufficient = hasBalance && maxAffordable * MAX_LEV < MIN_NOTIONAL;
  const exceedsBalance = amt > balance + 1e-9;
  const lowNotional = notional < MIN_NOTIONAL;
  const hasTpSl = num(tp) > 0 && num(sl) > 0;

  const activeEntry = !locked && live > 0 ? live : entry || live;

  const fixLev: number | null =
    amt > 0 && !exceedsBalance && lowNotional
      ? (() => {
          const needed = Math.ceil(MIN_TARGET / amt);
          return needed >= 1 && needed <= MAX_LEV && needed !== lev ? needed : null;
        })()
      : null;

  const canFix = hasBalance && !trulyInsufficient && (exceedsBalance || fixLev !== null || lowNotional);
  const canTrade = isExecuted || (!locked && hasBalance && !lowNotional && !exceedsBalance && hasTpSl);
  const levPct = ((lev - 1) / (MAX_LEV - 1)) * 100;

  /* ---------- amount + leverage helpers ---------- */
  const buildAutoSetup = (avail: number): { nextAmt: string; nextLev: number } => {
    const cap = capOf(avail);
    if (cap <= 0) return { nextAmt: "", nextLev: 1 };
    const targetMargin = Math.min(MIN_TARGET, cap);
    const nextLev = Math.min(MAX_LEV, Math.max(1, Math.ceil(MIN_TARGET / Math.max(targetMargin, 0.01))));
    let nextAmt = targetMargin;
    if (nextAmt * nextLev < MIN_TARGET) {
      nextAmt = Math.min(cap, Math.ceil((MIN_TARGET / nextLev) * 100) / 100);
    }
    return { nextAmt: String(Number(nextAmt.toFixed(2))), nextLev };
  };

  const applyMinWithLeverage = (currentAmt: number, avail: number) => {
    const cap = capOf(avail);
    if (cap <= 0) {
      setAmount("");
      return;
    }
    const usableAmt = currentAmt > cap ? cap : currentAmt > 0 ? currentAmt : Math.min(MIN_TARGET, cap);
    const nextLev = Math.min(MAX_LEV, Math.max(1, Math.ceil(MIN_TARGET / Math.max(usableAmt, 0.01))));
    let nextAmt = usableAmt;
    if (nextAmt * nextLev < MIN_TARGET) {
      nextAmt = Math.min(Math.ceil((MIN_TARGET / nextLev) * 100) / 100, cap);
    }
    setLeverage(nextLev);
    setAmount(String(Number(nextAmt.toFixed(2))));
  };

  const handleChipClick = (id: Chip) => {
    setChip(id);
    if (id === "min") applyMinWithLeverage(amt, balance);
  };

  const handleAutoFix = () => {
    if (!hasBalance || trulyInsufficient) return;
    if (exceedsBalance) {
      applyMinWithLeverage(maxAffordable, balance);
      setChip("min");
      return;
    }
    if (fixLev !== null) {
      setLeverage(fixLev);
      setChip(null);
      return;
    }
    applyMinWithLeverage(amt, balance);
    setChip("min");
  };

  /* ---------- auto-fix before ever showing an error ---------- */
  useEffect(() => {
    if (locked || !hasBalance || trulyInsufficient) return;
    if (exceedsBalance && maxAffordable > 0) {
      applyMinWithLeverage(maxAffordable, balance);
      return;
    }
    if (amt > 0 && lowNotional) {
      const neededLev = Math.ceil(MIN_TARGET / amt);
      if (neededLev >= 1 && neededLev <= MAX_LEV) setLeverage(neededLev);
      else if (maxAffordable > 0) applyMinWithLeverage(maxAffordable, balance);
    }
  }, [amt, lev, balance, hasBalance, trulyInsufficient, exceedsBalance, lowNotional, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- first load / balance change ---------- */
  useEffect(() => {
    if (locked) return;
    if (!autoSetupDoneRef.current || chip === "min") {
      const { nextAmt, nextLev } = buildAutoSetup(balance);
      autoSetupDoneRef.current = true;
      setLeverage(nextLev);
      setAmount(nextAmt);
      setChip("min");
    }
  }, [balance, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- percent chips (use the FAKE balance) ---------- */
  useEffect(() => {
    if (!chip || locked || chip === "min") return;
    if (balance > 0) {
      const share = chip === "max" ? MAX_SHARE : Number(chip) / 100;
      const v = Math.floor(balance * share * 100) / 100;
      setAmount(v > 0 ? String(v) : "");
    }
  }, [chip, balance, locked]);

  /* ---------- default 1:3 TP/SL + live entry sync ---------- */
  useEffect(() => {
    if (locked || !live) return;
    setEntry(live);
    if (drawn) onLinesChange({ entry: live });
    if (mode !== "auto") return;
    const risk = live * (SL_PCT[timeframe] ?? 0.005);
    setSl(fmt(isBuy ? live - risk : live + risk));
    setTp(fmt(isBuy ? live + RR * risk : live - RR * risk));
  }, [live, side, timeframe, mode, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- resets ---------- */
  const resetSignal = () => {
    setNote(null);
    setWhy(false);
    setDrawn(false);
    setMode("auto");
  };

  const prevSymbol = useRef(symbol);
  useEffect(() => {
    if (prevSymbol.current === symbol) return;
    prevSymbol.current = symbol;
    if (isExecuted) return;
    if (drawn) onClear();
    resetSignal();
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- "Set up trade" from the chat (must stay AFTER the symbol effect) ---------- */
  useEffect(() => {
    if (!setup || locked) return;
    const next: Side = String(setup.side).toUpperCase() === "SELL" ? "SELL" : "BUY";
    const entryPx = live > 0 ? live : setup.entry || 0;
    const nextLev = setup.leverage ? Math.min(MAX_LEV, Math.max(1, Math.round(setup.leverage))) : lev;

    let nextAmt = amt;
    if (setup.amount && setup.amount > 0) {
      const a = hasBalance ? Math.min(setup.amount, maxAffordable) : setup.amount;
      nextAmt = Number(a.toFixed(2));
      setAmount(String(nextAmt));
      setChip(null);
    }

    setSide(next);
    setTp(fmt(setup.tp));
    setSl(fmt(setup.sl));
    setLeverage(nextLev);
    setMode("custom");
    setEntry(entryPx);
    setDrawn(true);
    setWhy(false);
    onSignal({ entry: entryPx, tp: setup.tp, sl: setup.sl, side: next, amount: nextAmt, leverage: nextLev });
  }, [setup?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- TP / SL dragged on the chart → update the inputs ----------
     The page already updated the chart lines, so we only sync the input fields here.
     No onLinesChange call, which avoids a feedback loop. */
  useEffect(() => {
    if (!externalTpSl) {
      lastExtSeqRef.current = 0; // page cleared it → next drag session starts at seq 1 again
      return;
    }
    if (locked || externalTpSl.seq === lastExtSeqRef.current) return;
    lastExtSeqRef.current = externalTpSl.seq;

    if (externalTpSl.tp !== undefined) {
      const n = parseFloat(externalTpSl.tp);
      if (Number.isFinite(n) && n > 0) setTp(fmt(n));
    }
    if (externalTpSl.sl !== undefined) {
      const n = parseFloat(externalTpSl.sl);
      if (Number.isFinite(n) && n > 0) setSl(fmt(n));
    }
    setMode("custom"); // stop the auto 1:3 logic from overwriting the dragged values
  }, [externalTpSl, locked]);

  // trade box was removed from the chart (trash / Del): drop the pending signal here too
  useEffect(() => {
    if (!chartActive && drawn && !locked) resetSignal();
  }, [chartActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const wasExecuted = useRef(false);
  useEffect(() => {
    if (wasExecuted.current && !isExecuted) resetSignal();
    wasExecuted.current = isExecuted;
  }, [isExecuted]);

  useEffect(() => {
    if (!drawn || locked) return;
    onLinesChange({ amount: amt, leverage: lev });
  }, [amt, lev]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- actions ---------- */
  // REAL AI signal (same /api/scalp call as the real QuickTrade). Execution stays fake.
  const getSignal = async () => {
    if (!email || aiLoading || locked) return;
    setAiLoading(true);
    try {
      const fd = new FormData();
      fd.append("email", email);
      fd.append("symbol", symbol);
      fd.append("timeframe", timeframe);
      fd.append("price", price || "");

      const res = await fetch(`${API}/api/scalp`, { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (res.status === 403) return onOutOfCredits();
      if (!res.ok) throw new Error(json.detail || "Couldn't get a signal. Try again.");

      const d = json.trade_data;
      const next: Side = d.side === "SELL" ? "SELL" : "BUY";
      const liveEntry = live > 0 ? live : Number(d.entry_price) || 0;

      // keep the AI's TP/SL distance, anchored to the current (simulated) price
      const rawEntry = Number(d.entry_price) || liveEntry;
      const tpOffset = rawEntry > 0 ? Number(d.tp) - rawEntry : 0;
      const slOffset = rawEntry > 0 ? Number(d.sl) - rawEntry : 0;
      const nextTp = liveEntry > 0 && rawEntry > 0 ? Number(fmt(liveEntry + tpOffset)) : Number(d.tp);
      const nextSl = liveEntry > 0 && rawEntry > 0 ? Number(fmt(liveEntry + slOffset)) : Number(d.sl);

      setSide(next);
      setTp(fmt(nextTp));
      setSl(fmt(nextSl));
      setMode("custom");
      setEntry(liveEntry);
      setDrawn(true);
      setWhy(false);
      setNote({ side: next, reason: d.reason, basis: d.basis, confidence: d.confidence });
      onSignal({ entry: liveEntry, tp: nextTp, sl: nextSl, side: next, amount: amt, leverage: lev });
      onChart?.(d?.chart ?? json?.chart);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't get a signal. Try again.");
    } finally {
      setAiLoading(false);
    }
  };

  const switchSide = (next: Side) => {
    if (next === side || locked) return;
    setSide(next);
    if (mode === "auto") return;

    const ref = activeEntry;
    const t = num(tp);
    const s = num(sl);
    const nt = t > 0 && ref > 0 ? Number(fmt(2 * ref - t)) : t;
    const ns = s > 0 && ref > 0 ? Number(fmt(2 * ref - s)) : s;
    if (t > 0) setTp(fmt(nt));
    if (s > 0) setSl(fmt(ns));
    if (drawn) onLinesChange({ side: next, entry: ref, tp: nt, sl: ns });
  };

  const editLevel = (kind: "tp" | "sl", v: string) => {
    kind === "tp" ? setTp(v) : setSl(v);
    setMode("custom");
    const n = parseFloat(v);
    if (drawn && Number.isFinite(n) && n > 0) onLinesChange({ [kind]: n });
  };

  const clearSignal = () => {
    onClear();
    resetSignal();
  };

  const trade = async () => {
    if (tradeInFlightRef.current) return;
    if (isExecuted) {
      tradeInFlightRef.current = true;
      try {
        await onClose();
      } finally {
        tradeInFlightRef.current = false;
      }
      return;
    }
    if (!canTrade) return;

    if (!(amt > 0)) return void toast("Enter an amount");
    if (!hasBalance) return void toast("Add funds to trade");
    if (exceedsBalance) return void toast(`Insufficient balance. Available: $${fmtMoney(balance)}`);
    if (notional < MIN_NOTIONAL) {
      return void toast(`Position is $${notional.toFixed(2)}. Minimum is $${MIN_NOTIONAL}. Tap Min or raise leverage.`);
    }
    if (!(num(tp) > 0)) return void toast("Enter a take profit");
    if (!(num(sl) > 0)) return void toast("Enter a stop loss");

    tradeInFlightRef.current = true;
    const entryPrice = live || entry;
    setEntry(entryPrice);
    let drewHere = false;
    if (!drawn) {
      setDrawn(true);
      drewHere = true;
      onSignal({ entry: entryPrice, tp: num(tp), sl: num(sl), side, amount: amt, leverage: lev });
    } else {
      onLinesChange({ entry: entryPrice });
    }

    try {
      const res = await onTrade({
        symbol,
        side,
        leverage: String(lev),
        amount: String(amt),
        tp,
        sl,
        entry: entryPrice,
      });
      if (res === false && drewHere) {
        onClear();
        setDrawn(false);
      }
    } finally {
      tradeInFlightRef.current = false;
    }
  };

  const priceLabel = live ? fmtPrice(live) : "-";

  return (
    <div
      className={cn(
        "bg-black text-zinc-100 select-none overflow-x-hidden",
        isDesktop
          ? // laptop: fixed 300px side panel, full height, scrolls if it ever overflows
            "w-[300px] shrink-0 h-full overflow-y-auto px-3.5 pt-4"
          : // mobile: full-width block under the chart
            "w-full max-w-full px-3.5 pt-3"
      )}
      style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}
    >
      {/* SELL / AI / BUY */}
      <div className="relative flex items-stretch gap-0 min-w-0">
        <button
          onClick={() => switchSide("SELL")}
          disabled={locked}
          className={cn(
            "flex-1 min-w-0 h-[56px] flex flex-col items-start justify-center pl-3.5 pr-9 rounded-l-xl rounded-r-none leading-tight active:scale-[0.99] transition-all",
            !isBuy ? "bg-[#FF1744]/18 text-[#FF1744]" : "bg-zinc-900/85 text-zinc-400 hover:bg-zinc-900"
          )}
        >
          <span className="text-[11px] font-semibold tracking-wide opacity-90">Sell</span>
          <span className="text-[15px] font-semibold tabular-nums mt-0.5 truncate max-w-full">{priceLabel}</span>
        </button>

        <button
          type="button"
          onClick={getSignal}
          disabled={aiLoading || locked || !email}
          aria-label="Get AI trade signal"
          className="w-10 h-7 shrink-0 rounded-lg bg-white text-black text-xs font-bold tracking-wider shadow-sm flex items-center justify-center active:scale-95 transition disabled:bg-zinc-400 -mx-5 self-center z-10"
        >
          {aiLoading ? <LoaderCircle size={14} className="animate-spin" strokeWidth={2.5} /> : "AI"}
        </button>

        <button
          onClick={() => switchSide("BUY")}
          disabled={locked}
          className={cn(
            "flex-1 min-w-0 h-[56px] flex flex-col items-end justify-center pr-3.5 pl-9 rounded-r-xl rounded-l-none leading-tight active:scale-[0.99] transition-all",
            isBuy ? "bg-blue-500/18 text-blue-400" : "bg-zinc-900/85 text-zinc-400 hover:bg-zinc-900"
          )}
        >
          <span className="text-[11px] font-semibold tracking-wide opacity-90">Buy</span>
          <span className="text-[15px] font-semibold tabular-nums mt-0.5 truncate max-w-full">{priceLabel}</span>
        </button>
      </div>

      {/* AI reason */}
      {note && (
        <div className="mt-2 rounded-xl bg-zinc-900/85 overflow-hidden">
          <button
            onClick={() => setWhy((v) => !v)}
            className="w-full h-9 px-3.5 flex items-center justify-between text-xs text-zinc-300"
          >
            <span className="font-medium">Why AI chose {note.side}</span>
            <span className="flex items-center gap-1.5">
              <span className="text-zinc-100 font-semibold tabular-nums">Win Rate {note.confidence}%</span>
              <ChevronDown size={14} className={cn("text-zinc-500 transition-transform duration-200", why && "rotate-180")} />
            </span>
          </button>
          <AnimatePresence initial={false}>
            {why && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                className="overflow-hidden"
              >
                <div className="px-3.5 pb-3 pt-0.5 text-xs leading-relaxed">
                  <p className="text-zinc-300">{note.reason}</p>
                  <p className="mt-1.5 text-[11px] text-zinc-500">Based on {note.basis}</p>
                  {!locked && (
                    <button
                      onClick={clearSignal}
                      className="mt-2 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
                    >
                      Clear signal
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* amount + leverage */}
      <div className="flex items-center gap-2 mt-2 min-w-0">
        <div className="flex-1 min-w-0 h-11 flex items-center gap-1.5 px-3 rounded-xl bg-zinc-900/85 focus-within:bg-zinc-900 transition-colors">
          <span className="text-zinc-500 text-base font-medium shrink-0">$</span>
          <input
            disabled={locked}
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setChip(null);
              setAmount(e.target.value.replace(/[^0-9.]/g, ""));
            }}
            placeholder="Amount"
            className="select-text flex-1 min-w-0 w-full bg-transparent outline-none text-zinc-100 placeholder:text-zinc-600 text-base font-semibold tabular-nums p-0 focus:ring-0 disabled:opacity-50"
          />
          <span className="text-[11px] text-zinc-500 tabular-nums shrink-0 whitespace-nowrap">
            Avail {fmtMoney(balance)}
          </span>
        </div>

        <button
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "h-11 shrink-0 whitespace-nowrap flex items-center gap-1 px-3 rounded-xl text-sm font-semibold tabular-nums transition-colors",
            open ? "bg-zinc-800 text-white" : "bg-zinc-900/85 text-zinc-200 hover:bg-zinc-900"
          )}
        >
          <span>{leverage}x</span>
          <ChevronDown size={14} className={cn("text-zinc-500 transition-transform duration-200", open && "rotate-180")} />
        </button>
      </div>

      {/* helper */}
      {!locked &&
        (!hasBalance ? (
          <p className="mt-1.5 px-1 text-[11px] font-medium text-zinc-400">Add funds to start trading ($100 min position)</p>
        ) : trulyInsufficient ? (
          <p className="mt-1.5 px-1 text-[11px] font-medium text-[#FF1744]">
            Insufficient balance · Need at least ${minPossibleMargin.toFixed(2)} at {MAX_LEV}x for $100 min
          </p>
        ) : lowNotional || exceedsBalance ? (
          <div className="mt-1.5 px-1 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium text-[#FF1744] min-w-0">
              {exceedsBalance
                ? `Exceeds available balance ($${fmtMoney(balance)})`
                : `Need $100 min position · $${minMarginAtLev.toFixed(2)} at ${lev}x`}
            </span>
            {canFix && (
              <button
                type="button"
                onClick={handleAutoFix}
                className="shrink-0 px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 font-semibold transition-colors"
              >
                Auto fix
              </button>
            )}
          </div>
        ) : null)}

      {/* chips */}
      <div className="grid grid-cols-5 gap-1.5 mt-2 p-1 rounded-xl bg-zinc-950">
        {CHIPS.map((c) => (
          <button
            key={c.id}
            disabled={locked || (c.id !== "min" && !hasBalance)}
            onClick={() => handleChipClick(c.id)}
            className={cn(
              "h-7 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-30",
              chip === c.id ? "bg-zinc-800 text-zinc-100 shadow-sm" : "text-zinc-500 hover:text-zinc-300"
            )}
          >
            {c.label}
          </button>
        ))}
      </div>

      {/* leverage track + TP / SL */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="overflow-hidden"
          >
            <div className="pt-2.5 space-y-2">
              <div className="px-3.5 py-2.5 rounded-xl bg-zinc-900/85 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span>Leverage</span>
                </div>

                <div className="relative px-1 py-2">
                  <div className="relative h-[3px] rounded-full bg-white/15 mx-1">
                    <div className="absolute left-0 top-0 h-full rounded-full bg-white transition-all" style={{ width: `${levPct}%` }} />
                    <div
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-white border-2 border-black shadow transition-all"
                      style={{ left: `${levPct}%` }}
                    />
                    {LEV_MARKS.map((v) => (
                      <div
                        key={v}
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full border border-white/30"
                        style={{ left: `${((v - 1) / (MAX_LEV - 1)) * 100}%`, background: "#ffffff" }}
                      />
                    ))}
                  </div>

                  <input
                    disabled={locked}
                    type="range"
                    min={1}
                    max={MAX_LEV}
                    step={1}
                    value={lev}
                    onChange={(e) => setLeverage(parseInt(e.target.value, 10))}
                    aria-label="Leverage"
                    className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                  />
                </div>

                <div className="flex justify-between text-[9px] text-white/25 px-1 tabular-nums">
                  {LEV_MARKS.map((v) => (
                    <span key={v}>{v}x</span>
                  ))}
                </div>
              </div>

              {(
                [
                  { k: "tp", label: "Take profit", val: tp },
                  { k: "sl", label: "Stop loss", val: sl },
                ] as const
              ).map((r) => (
                <div key={r.k} className="h-10 flex items-center gap-2.5 px-3.5 rounded-xl bg-zinc-900/85">
                  <span className="text-xs font-medium w-[70px] shrink-0 text-zinc-400">{r.label}</span>
                  <input
                    disabled={locked}
                    type="number"
                    inputMode="decimal"
                    value={r.val}
                    onChange={(e) => editLevel(r.k, e.target.value)}
                    placeholder="Required"
                    className="select-text flex-1 min-w-0 bg-transparent outline-none text-right text-zinc-100 placeholder:text-zinc-600 text-sm font-medium tabular-nums p-0 focus:ring-0 disabled:opacity-30"
                  />
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* trade */}
      <button
        onClick={trade}
        disabled={busy || !canTrade}
        className={cn(
          "mt-3 w-full h-12 flex items-center justify-center rounded-xl text-[15px] font-semibold tracking-wide text-white active:scale-[0.985] transition-all disabled:opacity-35 disabled:pointer-events-none",
          isExecuted
            ? "bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
            : isBuy
            ? "bg-blue-500 hover:bg-blue-400"
            : "bg-[#FF1744] hover:bg-[#ff2b54]"
        )}
      >
        {busy ? <LoaderCircle size={18} className="animate-spin" /> : isExecuted ? "Close position" : side}
      </button>
    </div>
  );
}