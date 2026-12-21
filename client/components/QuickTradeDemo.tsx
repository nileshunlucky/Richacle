"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, LoaderCircle } from "lucide-react";
import { toast } from "sonner";

type Side = "BUY" | "SELL";

export interface QuickLines {
  entry: number;
  tp: number; // 0 = not used
  sl: number; // 0 = not used
  side: string;
  amount?: number;
  leverage?: number;
  confidence?: number; // only set for AI signals
  reason?: string; // only set for AI signals
}

interface QuickTradeProps {
  email: string;
  symbol: string;
  timeframe: string;
  price: string | null;
  isExecuted: boolean;
  isTrading: boolean;
  isClosing: boolean;
  onSignal: (lines: QuickLines) => void;
  onLinesChange: (patch: Partial<QuickLines>) => void;
  onClear: () => void;
  onChart?: (chart: any) => void;   // AI chart payload from /api/scalp
  chartActive?: boolean;            // false when the trade box was removed from the chart
  demoBalance?: number;             // paper balance: skips the Binance balance request
  onTrade: (p: {
    symbol: string;
    side: string;
    leverage: string;
    amount: string;
    entry: number;
  }) => Promise<number | boolean | void>;
  onClose: () => void;
  onOutOfCredits: () => void;
  setup?: {
    symbol: string;
    side: string;
    tp: number;
    sl: number;
    leverage?: number;
    entry?: number;
    seq: number;
  } | null;
}

const API = "https://api.richacle.com";
const MIN_NOTIONAL = 100;
const MIN_TARGET = 100;
const MAX_SHARE = 0.95;
const MAX_LEV = 125;
const LEV_OPTIONS = Array.from({ length: MAX_LEV }, (_, i) => i + 1);
const WHEEL_ITEM_H = 44; // matches h-11 (44px) amount input

const cn = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
const num = (v: string) => {
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : 0;
};
const fmtPrice = (p: number) => {
  const d = p >= 100 ? 2 : p >= 1 ? 3 : p >= 0.1 ? 4 : 6;
  return p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtMoney = (v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------------- Smooth, zero-lag 1-125x scroll picker ---------------- */
function LeverageWheel({
  value,
  onChange,
  disabled,
  wheelRef,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  wheelRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const localRef = useRef<HTMLDivElement>(null);
  const ref = wheelRef ?? localRef;
  const rafRef = useRef<number | null>(null);
  const isScrollingFromUser = useRef(false);
  const scrollEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep scroll position in sync when leverage changes programmatically (auto-fix / setup)
  useEffect(() => {
    const el = ref.current;
    if (!el || isScrollingFromUser.current) return;
    const targetTop = (Math.min(MAX_LEV, Math.max(1, value)) - 1) * WHEEL_ITEM_H;
    if (Math.abs(el.scrollTop - targetTop) > 1) {
      el.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }, [value, ref]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
    };
  }, []);

  const handleScroll = () => {
    const el = ref.current;
    if (!el || disabled) return;

    isScrollingFromUser.current = true;
    if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
    scrollEndTimer.current = setTimeout(() => {
      isScrollingFromUser.current = false;
    }, 150);

    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const idx = Math.round(el.scrollTop / WHEEL_ITEM_H);
      const next = Math.min(MAX_LEV, Math.max(1, idx + 1));
      if (next !== value) onChange(next);
    });
  };

  return (
    <div
      className={cn(
        "relative h-11 w-[78px] shrink-0 rounded-xl bg-zinc-900/85 overflow-hidden",
        disabled && "opacity-50 pointer-events-none"
      )}
    >
      {/* Top/bottom fade + subtle up/down scroll hints */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-3.5 bg-gradient-to-b from-zinc-950/90 to-transparent flex items-start justify-center pt-0.5 z-10">
        <ChevronUp size={10} className="text-zinc-500/80" strokeWidth={2.5} />
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3.5 bg-gradient-to-t from-zinc-950/90 to-transparent flex items-end justify-center pb-0.5 z-10">
        <ChevronDown size={10} className="text-zinc-500/80" strokeWidth={2.5} />
      </div>

      <div
        ref={ref}
        onScroll={handleScroll}
        aria-label="Leverage (scroll up or down 1x to 125x)"
        title="Scroll up or down (1x–125x)"
        className="h-full w-full overflow-y-scroll snap-y snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden overscroll-contain touch-pan-y"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        {LEV_OPTIONS.map((v) => (
          <div
            key={v}
            className="h-11 w-full snap-center flex items-center justify-center text-base font-semibold tabular-nums text-zinc-100"
          >
            {v}x
          </div>
        ))}
      </div>
    </div>
  );
}

export default function QuickTrade({
  email,
  symbol,
  timeframe,
  price,
  isExecuted,
  isTrading,
  isClosing,
  onSignal,
  onLinesChange,
  onClear,
  onTrade,
  onClose,
  onOutOfCredits,
  setup,
  onChart,
  chartActive = true,
  demoBalance,
}: QuickTradeProps) {
  const [side, setSide] = useState<Side>("BUY");
  const [amount, setAmount] = useState("");
  const [leverage, setLeverage] = useState(1);
  const [balance, setBalance] = useState<number | null>(demoBalance ?? null);

  const [aiLoading, setAiLoading] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [entry, setEntry] = useState(0);
  const [aiEntry, setAiEntry] = useState(0); // > 0 while an AI signal is shown (fixed entry)

  const tradeInFlightRef = useRef(false);
  const autoSetupDoneRef = useRef(false);
  const symbolRef = useRef(symbol);
  const wheelRef = useRef<HTMLDivElement>(null);
  symbolRef.current = symbol;

  const live = parseFloat(price || "") || 0;
  const locked = isExecuted || isTrading || isClosing;
  const busy = isTrading || isClosing;
  const isBuy = side === "BUY";
  const amt = num(amount);

  const lev = Math.max(1, leverage);
  const notional = amt * lev;
  const minMarginAtLev = Math.ceil((MIN_TARGET / lev) * 100) / 100;
  const minPossibleMargin = Math.ceil((MIN_TARGET / MAX_LEV) * 100) / 100;

  const hasConnectedBalance = balance !== null && balance > 0;
  const maxAffordable =
    balance !== null ? Math.max(0, Math.floor(balance * MAX_SHARE * 100) / 100) : null;
  const trulyInsufficientBalance =
    maxAffordable !== null && maxAffordable * MAX_LEV < MIN_NOTIONAL;

  const exceedsBalance = balance !== null && amt > balance + 1e-9;
  const lowNotional = notional < MIN_NOTIONAL;
  const activeEntry = aiEntry || (!locked && live > 0 ? live : entry || live);

  const buildAutoSetup = (avail: number | null): { nextAmt: string; nextLev: number } => {
    const capMargin =
      avail !== null ? Math.max(0, Math.floor(avail * MAX_SHARE * 100) / 100) : null;
    if (capMargin !== null && capMargin <= 0) return { nextAmt: "", nextLev: 1 };

    if (capMargin !== null) {
      const targetMargin = Math.min(MIN_TARGET, capMargin);
      const neededLev = Math.ceil(MIN_TARGET / Math.max(targetMargin, 0.01));
      const nextLev = Math.min(MAX_LEV, Math.max(1, neededLev));
      let nextAmt = targetMargin;
      if (nextAmt * nextLev < MIN_TARGET) {
        nextAmt = Math.min(capMargin, Math.ceil((MIN_TARGET / nextLev) * 100) / 100);
      }
      return { nextAmt: String(Number(nextAmt.toFixed(2))), nextLev };
    }
    return { nextAmt: String(MIN_TARGET), nextLev: 1 };
  };

  const applyMinWithLeverage = (currentAmt: number, avail: number | null) => {
    const capMargin =
      avail !== null ? Math.max(0, Math.floor(avail * MAX_SHARE * 100) / 100) : null;
    if (capMargin !== null && capMargin <= 0) {
      setAmount("");
      return;
    }

    const usableAmt =
      capMargin !== null && currentAmt > capMargin
        ? capMargin
        : currentAmt > 0
        ? currentAmt
        : capMargin !== null
        ? Math.min(MIN_TARGET, capMargin)
        : MIN_TARGET;

    const neededLev = Math.ceil(MIN_TARGET / Math.max(usableAmt, 0.01));
    const nextLev = Math.min(MAX_LEV, Math.max(1, neededLev));

    let nextAmt = usableAmt;
    if (nextAmt * nextLev < MIN_TARGET) {
      const targetAmt = Math.ceil((MIN_TARGET / nextLev) * 100) / 100;
      nextAmt = capMargin !== null ? Math.min(targetAmt, capMargin) : targetAmt;
    }

    setLeverage(nextLev);
    setAmount(String(Number(nextAmt.toFixed(2))));
  };

  /* ---------------- auto-fix margin/leverage ---------------- */
  useEffect(() => {
    if (locked || !hasConnectedBalance || trulyInsufficientBalance) return;
    if (exceedsBalance && maxAffordable !== null && maxAffordable > 0) {
      applyMinWithLeverage(maxAffordable, balance);
      return;
    }
    if (amt > 0 && lowNotional) {
      const neededLev = Math.ceil(MIN_TARGET / amt);
      if (neededLev >= 1 && neededLev <= MAX_LEV) setLeverage(neededLev);
      else if (maxAffordable !== null && maxAffordable > 0) {
        applyMinWithLeverage(maxAffordable, balance);
      }
    }
  }, [amt, lev, balance, hasConnectedBalance, trulyInsufficientBalance, exceedsBalance, lowNotional, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- initial auto-setup ---------------- */
  useEffect(() => {
    if (locked) return;
    if (!autoSetupDoneRef.current && balance === null) {
      autoSetupDoneRef.current = true;
      const { nextAmt, nextLev } = buildAutoSetup(null);
      setLeverage(nextLev);
      setAmount(nextAmt);
      return;
    }
    if (balance !== null && balance > 0 && !autoSetupDoneRef.current) {
      const { nextAmt, nextLev } = buildAutoSetup(balance);
      autoSetupDoneRef.current = true;
      setLeverage(nextLev);
      setAmount(nextAmt);
    }
  }, [balance, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- real Binance / demo balance ---------------- */
  useEffect(() => {
    if (demoBalance !== undefined) {
      setBalance(demoBalance);
      return;
    }
    if (!email) {
      setBalance(null);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const fd = new FormData();
        fd.append("email", email);
        const res = await fetch(`${API}/api/balance`, { method: "POST", body: fd });
        const json = await res.json();
        if (!alive) return;
        if (res.ok && json && json.available_balance !== undefined && json.available_balance !== null) {
          const parsed = Number(json.available_balance);
          setBalance(Number.isFinite(parsed) ? parsed : 0);
        } else {
          setBalance(0);
        }
      } catch {
        if (alive) setBalance(0);
      }
    })();
    return () => {
      alive = false;
    };
  }, [email, isExecuted, demoBalance]);

  /* ---------------- entry follows the live price (not for AI signals) ---------------- */
  useEffect(() => {
    if (locked || !live || aiEntry) return;
    setEntry(live);
    if (drawn) onLinesChange({ entry: live });
  }, [live, locked, aiEntry]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetSignal = () => {
    setDrawn(false);
    setAiEntry(0);
  };

  const prevSymbol = useRef(symbol);
  useEffect(() => {
    if (prevSymbol.current === symbol) return;
    prevSymbol.current = symbol;
    if (isExecuted) return;
    if (drawn) onClear();
    resetSignal();
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!setup || locked) return;
    const next: Side = String(setup.side).toUpperCase() === "SELL" ? "SELL" : "BUY";
    const entryPx = live > 0 ? live : setup.entry || 0;
    setAiEntry(0);
    setSide(next);
    if (setup.leverage) setLeverage(Math.min(MAX_LEV, Math.max(1, Math.round(setup.leverage))));
    setEntry(entryPx);
    setDrawn(true);
    onSignal({ entry: entryPx, tp: setup.tp, sl: setup.sl, side: next, amount: amt, leverage: lev });
  }, [setup?.seq]); // eslint-disable-line react-hooks/exhaustive-deps

  const wasExecuted = useRef(false);
  useEffect(() => {
    if (wasExecuted.current && !isExecuted) resetSignal();
    wasExecuted.current = isExecuted;
  }, [isExecuted]);

  // trade box was removed from the chart (trash / Del): drop the pending signal here too
  useEffect(() => {
    if (!chartActive && drawn && !locked) resetSignal();
  }, [chartActive]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!drawn || locked) return;
    onLinesChange({ amount: amt, leverage: lev });
  }, [amt, lev]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- actions ---------------- */
  const getSignal = async () => {
    if (!email || aiLoading || locked) return;
    setAiLoading(true);
    const askedSymbol = symbol;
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
      if (symbolRef.current !== askedSymbol) return; // coin changed while waiting

      const d = json.trade_data;
      const next: Side = String(d?.side).toUpperCase() === "SELL" ? "SELL" : "BUY";
      const signalEntry = Number(d?.entry_price) || live;
      const nextTp = Number(d?.tp);
      const nextSl = Number(d?.sl);
      if (!(signalEntry > 0) || !(nextTp > 0) || !(nextSl > 0)) {
        throw new Error("The signal was incomplete. Try again.");
      }

      setSide(next);
      setEntry(signalEntry);
      setAiEntry(signalEntry);
      setDrawn(true);
      onSignal({
        entry: signalEntry,
        tp: nextTp,
        sl: nextSl,
        side: next,
        amount: amt,
        leverage: lev,
        confidence: Number(d.confidence) || 0,
        reason: String(d.reason ?? ""),
      });
      onChart?.(d.chart);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't get a signal. Try again.");
    } finally {
      setAiLoading(false);
    }
  };

  const switchSide = (next: Side) => {
    if (next === side || locked) return;
    setSide(next);
    // flipping the side discards any signal: entry follows the market, no suggested TP / SL
    setAiEntry(0);
    if (drawn) {
      onLinesChange({ side: next, entry: live || activeEntry, tp: 0, sl: 0, confidence: undefined, reason: undefined });
    }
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

    // Show connection / balance / TP-SL messages only when placing an order
    if (!hasConnectedBalance) {
      toast.error("Connect Binance or add funds to trade ($100 min position)");
      return;
    }
    if (trulyInsufficientBalance) {
      toast.error(
        `Insufficient balance. Need at least $${minPossibleMargin.toFixed(2)} at ${MAX_LEV}x for $100 min.`
      );
      return;
    }
    if (!(amt > 0)) {
      toast.error("Enter an amount");
      return;
    }
    if (exceedsBalance) {
      toast.error(`Insufficient balance. Available: $${fmtMoney(balance ?? 0)}`);
      return;
    }
    if (notional < MIN_NOTIONAL) {
      toast.error(
        `Min position is $${MIN_NOTIONAL}. Need $${minMarginAtLev.toFixed(2)} at ${lev}x or raise leverage.`
      );
      wheelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    tradeInFlightRef.current = true;
    const entryPrice = live || entry;
    setEntry(entryPrice);
    let drewHere = false;
    if (!drawn) {
      setDrawn(true);
      drewHere = true;
      onSignal({
        entry: entryPrice,
        tp: 0,
        sl: 0,
        side,
        amount: amt,
        leverage: lev,
      });
    } else if (!aiEntry) {
      onLinesChange({ entry: entryPrice });
    }

    try {
      const res = await onTrade({
        symbol,
        side,
        leverage: String(lev),
        amount: String(amt),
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
      className="w-full max-w-full overflow-x-hidden bg-black px-3.5 text-zinc-100 select-none md:w-[300px] md:shrink-0 md:h-full md:overflow-y-auto md:pt-4"
      style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}
    >
      {/* Row 1: connected SELL / BUY split button with AI centered */}
      <div className="relative flex items-stretch gap-0 min-w-0">
        <button
          type="button"
          onClick={() => switchSide("SELL")}
          disabled={locked}
          className={cn(
            "flex-1 min-w-0 h-[56px] flex flex-col items-start justify-center pl-3.5 pr-9 rounded-l-xl rounded-r-none leading-tight active:scale-[0.99] transition-all cursor-pointer disabled:cursor-not-allowed",
            !isBuy
              ? "bg-[#FF1744]/18 text-[#FF1744]"
              : "bg-zinc-900/85 text-zinc-400 hover:bg-zinc-900"
          )}
        >
          <span className="text-[11px] font-semibold tracking-wide opacity-90">Sell</span>
          <span className="text-[15px] font-semibold tabular-nums mt-0.5 truncate max-w-full">
            {priceLabel}
          </span>
        </button>

        <button
          type="button"
          onClick={getSignal}
          disabled={aiLoading || locked || !email}
          aria-label="Get AI trade signal"
          className="w-10 h-7 shrink-0 rounded-lg bg-white text-black text-xs font-bold tracking-wider shadow-sm flex items-center justify-center active:scale-95 transition cursor-pointer disabled:bg-zinc-400 disabled:cursor-not-allowed -mx-5 self-center z-10"
        >
          {aiLoading ? <LoaderCircle size={14} className="animate-spin" strokeWidth={2.5} /> : "AI"}
        </button>

        <button
          type="button"
          onClick={() => switchSide("BUY")}
          disabled={locked}
          className={cn(
            "flex-1 min-w-0 h-[56px] flex flex-col items-end justify-center pr-3.5 pl-9 rounded-r-xl rounded-l-none leading-tight active:scale-[0.99] transition-all cursor-pointer disabled:cursor-not-allowed",
            isBuy
              ? "bg-blue-500/18 text-blue-400"
              : "bg-zinc-900/85 text-zinc-400 hover:bg-zinc-900"
          )}
        >
          <span className="text-[11px] font-semibold tracking-wide opacity-90">Buy</span>
          <span className="text-[15px] font-semibold tabular-nums mt-0.5 truncate max-w-full">
            {priceLabel}
          </span>
        </button>
      </div>

      {/* Row 2: Amount + smooth scroll Leverage picker (1-125x) */}
      <div className="flex items-center gap-2 mt-2.5 min-w-0">
        <div className="flex-1 min-w-0 h-11 flex items-center gap-1.5 px-3 rounded-xl bg-zinc-900/85 focus-within:bg-zinc-900 transition-colors">
          <span className="text-zinc-500 text-base font-medium shrink-0">$</span>
          <input
            disabled={locked}
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value.replace(/[^0-9.]/g, ""));
            }}
            placeholder="0"
            className="flex-1 min-w-0 w-full bg-transparent outline-none text-zinc-100 placeholder:text-zinc-600 text-base font-semibold tabular-nums p-0 focus:ring-0 disabled:opacity-50"
          />
          {balance !== null && (
            <span className="text-[11px] text-zinc-500 tabular-nums shrink-0 whitespace-nowrap">
              Avail {fmtMoney(balance)}
            </span>
          )}
        </div>

        <LeverageWheel
          value={lev}
          onChange={setLeverage}
          disabled={locked}
          wheelRef={wheelRef}
        />
      </div>

      {/* Separate full-width Place Order / Close button at bottom */}
      <button
        type="button"
        onClick={trade}
        disabled={busy}
        className={cn(
          "mt-3 w-full h-12 flex items-center justify-center rounded-xl text-[15px] font-semibold tracking-wide text-white active:scale-[0.985] transition-all cursor-pointer disabled:opacity-35 disabled:pointer-events-none",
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