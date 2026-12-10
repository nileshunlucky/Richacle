"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { toast } from "sonner";

type Side = "BUY" | "SELL";
type Chip = "min" | "10" | "25" | "50" | "max";

export interface QuickLines {
  entry: number;
  tp: number; // 0 = not used
  sl: number; // 0 = not used
  side: string;
  amount?: number;
  leverage?: number;
}

interface QuickTradeProps {
  email: string;
  symbol: string;
  timeframe: string;
  price: string | null;
  isExecuted: boolean;
  isTrading: boolean;
  isClosing: boolean;
  externalTpSl?: { tp?: string; sl?: string; seq: number } | null;
  onSignal: (lines: QuickLines) => void;
  onLinesChange: (patch: Partial<QuickLines>) => void;
  onClear: () => void;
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
  onOutOfCredits: () => void;
}

const API = "https://api.richacle.com";
const MIN_NOTIONAL = 100; // Binance minimum position value
const MIN_TARGET = 101; // small buffer so rounding never lands under $100
const MAX_SHARE = 0.95; // "Max" keeps 5% free for fees
const RR = 3; // default take profit = 3x the stop distance

// default stop distance (% of price) per chart timeframe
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

export default function QuickTrade({
  email,
  symbol,
  timeframe,
  price,
  isExecuted,
  isTrading,
  isClosing,
  externalTpSl,
  onSignal,
  onLinesChange,
  onClear,
  onTrade,
  onClose,
  onOutOfCredits,
}: QuickTradeProps) {
  const [side, setSide] = useState<Side>("BUY");
  const [amount, setAmount] = useState("");
  const [chip, setChip] = useState<Chip | null>("min");
  const [leverage, setLeverage] = useState(1);
  const [balance, setBalance] = useState<number | null>(null);

  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [mode, setMode] = useState<"auto" | "custom">("auto");

  const [open, setOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [entry, setEntry] = useState(0);
  const [note, setNote] = useState<{
    side: Side;
    reason: string;
    basis: string;
    confidence: number;
  } | null>(null);
  const [why, setWhy] = useState(false);

  const live = parseFloat(price || "") || 0;
  const locked = isExecuted || isTrading || isClosing;
  const busy = isTrading || isClosing;
  const isBuy = side === "BUY";
  const amt = num(amount);
  const notional = amt * leverage;

  const lev = Math.max(1, leverage);
  const minMargin = Math.ceil((MIN_TARGET / lev) * 100) / 100;
  const maxAffordable =
    balance !== null ? Math.max(0, Math.floor(balance * MAX_SHARE * 100) / 100) : null;
  const minShortfall = maxAffordable !== null && minMargin > maxAffordable;
  const exceedsBalance = balance !== null && amt > balance + 1e-9;

  const lowNotional = notional < MIN_NOTIONAL;
  const hasTpSl = num(tp) > 0 && num(sl) > 0;
  const canTrade = isExecuted || (!locked && !lowNotional && !exceedsBalance && hasTpSl);

  /* ---------------- real Binance balance ---------------- */
  useEffect(() => {
    if (!email) return;
    let alive = true;
    (async () => {
      try {
        const fd = new FormData();
        fd.append("email", email);
        const res = await fetch(`${API}/api/balance`, { method: "POST", body: fd });
        const json = await res.json();
        if (alive && res.ok) setBalance(Number(json.available_balance) || 0);
      } catch {
        /* no keys connected, chips stay disabled */
      }
    })();
    return () => {
      alive = false;
    };
  }, [email, isExecuted]);

  /* ---------------- amount chips (follow leverage + real balance) ---------------- */
  useEffect(() => {
    if (!chip || locked) return;
    if (chip === "min") {
      if (maxAffordable !== null) {
        if (maxAffordable <= 0) {
          setAmount("");
          return;
        }
        const chosen = Math.min(minMargin, maxAffordable);
        setAmount(String(Number(chosen.toFixed(2))));
      } else {
        setAmount(String(minMargin));
      }
      return;
    }

    if (balance && balance > 0) {
      const share = chip === "max" ? MAX_SHARE : Number(chip) / 100;
      const v = Math.floor(balance * share * 100) / 100;
      if (v > 0) setAmount(String(v));
      else setAmount("");
    }
  }, [chip, lev, balance, maxAffordable, minMargin, locked]);

  /* ---------------- default 1:3 TP/SL on the live price ---------------- */
  useEffect(() => {
    if (mode !== "auto" || locked || !live) return;
    const risk = live * (SL_PCT[timeframe] ?? 0.005);
    setSl(fmt(isBuy ? live - risk : live + risk));
    setTp(fmt(isBuy ? live + RR * risk : live - RR * risk));
  }, [live, side, timeframe, mode, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- resets ---------------- */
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

  const wasExecuted = useRef(false);
  useEffect(() => {
    if (wasExecuted.current && !isExecuted) resetSignal();
    wasExecuted.current = isExecuted;
  }, [isExecuted]);

  /* ---------------- chart <-> fields sync ---------------- */
  useEffect(() => {
    if (!externalTpSl || locked) return;
    if (externalTpSl.tp !== undefined) setTp(externalTpSl.tp);
    if (externalTpSl.sl !== undefined) setSl(externalTpSl.sl);
    setMode("custom");
  }, [externalTpSl?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!drawn || locked) return;
    onLinesChange({ amount: amt, leverage: lev });
  }, [amt, lev]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- actions ---------------- */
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
      setSide(next);
      setTp(fmt(d.tp));
      setSl(fmt(d.sl));
      setMode("custom");
      setEntry(d.entry_price);
      setDrawn(true);
      setWhy(false);
      setNote({ side: next, reason: d.reason, basis: d.basis, confidence: d.confidence });
      onSignal({
        entry: d.entry_price,
        tp: d.tp,
        sl: d.sl,
        side: next,
        amount: amt,
        leverage: lev,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't get a signal. Try again.");
    } finally {
      setAiLoading(false);
    }
  };

  const switchSide = (next: Side) => {
    if (next === side || locked) return;
    setSide(next);
    if (mode === "auto") return; // defaults recalculate on their own

    // custom levels: mirror around entry so they stay on the right side
    const ref = drawn && entry > 0 ? entry : live;
    const t = num(tp);
    const s = num(sl);
    const nt = t > 0 && ref > 0 ? Number(fmt(2 * ref - t)) : t;
    const ns = s > 0 && ref > 0 ? Number(fmt(2 * ref - s)) : s;
    if (t > 0) setTp(fmt(nt));
    if (s > 0) setSl(fmt(ns));
    if (drawn) onLinesChange({ side: next, tp: nt, sl: ns });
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
    if (isExecuted) return onClose();
    if (!canTrade) return;

    if (!(amt > 0)) return void toast("Enter an amount");
    if (exceedsBalance) {
      return void toast(`Insufficient balance. Available: $${fmtMoney(balance ?? 0)}`);
    }
    if (notional < MIN_NOTIONAL) {
      return void toast(
        `Position is $${notional.toFixed(2)}. Binance needs at least $${MIN_NOTIONAL}. Tap Min or raise leverage.`
      );
    }
    if (!(num(tp) > 0)) return void toast("Enter a take profit");
    if (!(num(sl) > 0)) return void toast("Enter a stop loss");

    const entryPrice = live || entry;
    let drewHere = false;
    if (!drawn) {
      // put the position box on the chart so it is tracked after the order
      setEntry(entryPrice);
      setDrawn(true);
      drewHere = true;
      onSignal({
        entry: entryPrice,
        tp: num(tp),
        sl: num(sl),
        side,
        amount: amt,
        leverage: lev,
      });
    }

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
  };

  const priceLabel = live ? fmtPrice(live) : "-";

  return (
    <div
      className="md:hidden bg-black px-3.5 pt-3 text-zinc-100 select-none"
      style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}
    >
      {/* Row 1: AI + connected SELL / BUY with live market price */}
      <div className="flex items-stretch gap-2">
        <button
  onClick={getSignal}
  disabled={aiLoading || locked || !email}
  className="relative w-12 h-[54px] shrink-0 flex items-center justify-center
    rounded-xl overflow-hidden
    bg-gradient-to-br from-[#FFFFFF] via-[#E4E4E7] to-[#A1A1AA]
    text-[#18181B] font-extrabold tracking-wide
    
    shadow-[0_3px_14px_rgba(255,255,255,0.12)]
    hover:shadow-[0_0_22px_rgba(228,228,231,0.3)]
    hover:brightness-105
    active:scale-95
    transition-all duration-300
    disabled:opacity-35 disabled:cursor-not-allowed"
>
  {aiLoading ? (
    <LoaderCircle
      size={18}
      className="animate-spin"
      strokeWidth={2.5}
    />
  ) : (
    "AI"
  )}
</button>

        <div className="flex-1 flex items-stretch gap-0">
          <button
            onClick={() => switchSide("SELL")}
            disabled={locked}
            className={cn(
              "flex-1 h-[54px] flex flex-col items-center justify-center rounded-l-xl rounded-r-none leading-tight active:scale-[0.99] transition-all",
              !isBuy
                ? "bg-[#FF1744]/18 text-[#FF1744]"
                : "bg-zinc-900/85 text-zinc-400 hover:bg-zinc-900"
            )}
          >
            <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80">SELL</span>
            <span className="text-[15px] font-semibold tabular-nums mt-0.5">{priceLabel}</span>
          </button>

          <button
            onClick={() => switchSide("BUY")}
            disabled={locked}
            className={cn(
              "flex-1 h-[54px] flex flex-col items-center justify-center rounded-r-xl rounded-l-none leading-tight active:scale-[0.99] transition-all",
              isBuy
                ? "bg-blue-500/18 text-blue-400"
                : "bg-zinc-900/85 text-zinc-400 hover:bg-zinc-900"
            )}
          >
            <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80">BUY</span>
            <span className="text-[15px] font-semibold tabular-nums mt-0.5">{priceLabel}</span>
          </button>
        </div>
      </div>

      {/* AI reason dropdown */}
      {note && (
        <div className="mt-2 rounded-xl bg-zinc-900/85 overflow-hidden">
          <button
            onClick={() => setWhy((v) => !v)}
            className="w-full h-9 px-3.5 flex items-center justify-between text-xs text-zinc-300"
          >
            <span className="font-medium">Why AI chose {note.side}</span>
            <span className="flex items-center gap-1.5">
              <span className="text-zinc-100 font-semibold tabular-nums">Win rate {note.confidence}%</span>
              <ChevronDown
                size={14}
                className={cn("text-zinc-500 transition-transform duration-200", why && "rotate-180")}
              />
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
                      className="mt-2 text-[11px] font-medium underline text-zinc-400 hover:text-zinc-200 transition-colors"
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

      {/* Row 2: amount + leverage */}
      <div className="flex items-center gap-2 mt-2">
        <div className="flex-1 h-11 flex items-center gap-1.5 px-3.5 rounded-xl bg-zinc-900/85 focus-within:bg-zinc-900 transition-colors">
          <span className="text-zinc-500 text-base font-medium">$</span>
          <input
            disabled={locked}
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setChip(null);
              setAmount(e.target.value.replace(/[^0-9.]/g, ""));
            }}
            placeholder="Amount"
            className="flex-1 min-w-0 bg-transparent outline-none text-zinc-100 placeholder:text-zinc-600 text-base font-semibold tabular-nums p-0 focus:ring-0 disabled:opacity-50"
          />
          {balance !== null && (
            <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
              Avail {fmtMoney(balance)}
            </span>
          )}
        </div>

        <button
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "h-11 shrink-0 flex items-center gap-1 px-3.5 rounded-xl text-base font-semibold tabular-nums transition-colors",
            open ? "bg-zinc-800 text-white" : "bg-zinc-900/85 text-zinc-200 hover:bg-zinc-900"
          )}
        >
          {leverage}x
          <ChevronDown
            size={14}
            className={cn("text-zinc-500 transition-transform duration-200", open && "rotate-180")}
          />
        </button>
      </div>

      {/* Low amount / insufficient balance message under Amount */}
      {!locked && (lowNotional || exceedsBalance || minShortfall) && (
        <p className="mt-1.5 px-1 text-[11px] font-medium text-[#FF1744]">
          {minShortfall || exceedsBalance
            ? `Insufficient balance · Need $${minMargin.toFixed(2)} at ${lev}x for $100 min`
            : "Need $100 min position · Tap Min or raise leverage"}
        </p>
      )}

      {/* Amount chips */}
      <div className="grid grid-cols-5 gap-1.5 mt-2 p-1 rounded-xl bg-zinc-950">
        {CHIPS.map((c) => {
          const active = chip === c.id;
          return (
            <button
              key={c.id}
              disabled={locked || (c.id !== "min" && !balance)}
              onClick={() => setChip(c.id)}
              className={cn(
                "h-7 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-30",
                active
                  ? "bg-zinc-800 text-zinc-100 shadow-sm"
                  : "text-zinc-500 hover:text-zinc-300"
              )}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {/* Leverage + required TP / SL */}
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="overflow-hidden"
          >
            <div className="pt-2.5 space-y-2">
              <div className="h-10 flex items-center gap-3 px-3.5 rounded-xl bg-zinc-900/85">
                <span className="text-xs text-zinc-400 w-[70px]">Leverage</span>
                <input
                  disabled={locked}
                  type="range"
                  min={1}
                  max={125}
                  step={1}
                  value={leverage}
                  onChange={(e) => setLeverage(parseInt(e.target.value))}
                  className="flex-1 accent-zinc-200 cursor-pointer"
                />
              </div>

              {(
                [
                  { k: "tp", label: "Take profit", val: tp },
                  { k: "sl", label: "Stop loss", val: sl },
                ] as const
              ).map((r) => (
                <div
                  key={r.k}
                  className="h-10 flex items-center gap-2.5 px-3.5 rounded-xl bg-zinc-900/85"
                >
                  <span className="text-xs font-medium w-[70px] shrink-0 text-zinc-400">
                    {r.label}
                  </span>
                  <input
                    disabled={locked}
                    type="number"
                    inputMode="decimal"
                    value={r.val}
                    onChange={(e) => editLevel(r.k, e.target.value)}
                    placeholder="Required"
                    className="flex-1 min-w-0 bg-transparent outline-none text-right text-zinc-100 placeholder:text-zinc-600 text-sm font-medium tabular-nums p-0 focus:ring-0 disabled:opacity-30"
                  />
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Trade */}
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
        {busy ? (
          <LoaderCircle size={18} className="animate-spin" />
        ) : isExecuted ? (
          "Close position"
        ) : (
          side
        )}
      </button>
    </div>
  );
}