import asyncio
import os
from typing import Literal

import ccxt.async_support as ccxt
from dotenv import load_dotenv
from fastapi import APIRouter, Form, HTTPException
from openai import AsyncOpenAI
from pydantic import BaseModel

from db import users_collection

load_dotenv()

router = APIRouter()
openai_client = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))
MODEL_SCALP = os.getenv("OPENAI_MODEL_SCALP", "gpt-4o-mini")

SCALP_COST = 1   # credits per signal
RR = 2.0         # TP = 2x the stop distance
TIMEFRAMES = {"1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"}
TF_SECS = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}
MIN_SL_PCT, MAX_SL_PCT = 0.001, 0.015   # stop distance limits (% of price)
FUTURE_BARS = 30                        # how far right zones / levels extend

# chart colors (match the frontend toolbar palette)
GREEN, RED, ORANGE, GOLD, BLUE = "#00E676", "#FF1744", "#FF9100", "#FFB300", "#2962FF"

public = ccxt.binance({"enableRateLimit": True, "options": {"defaultType": "future"}})


async def close_scalp_exchange():  # call on app shutdown
    await public.close()


# ------------------------------ AI schema ------------------------------

IndicatorKey = Literal["ema9", "ema21", "ema50", "ema200", "sma20", "rsi", "macd", "bb", "vwap", "vol"]
OverlayKey = Literal["support_resistance", "liquidity", "fib"]


class Signal(BaseModel):
    side: str        # BUY or SELL
    stop_loss: float
    confidence: int
    reason: str      # 2-3 short sentences with specific indicator context
    basis: str       # indicators used, a few words
    indicators: list[IndicatorKey]   # 2-4 indicators worth showing on the chart
    overlays: list[OverlayKey]       # structure overlays that support the reason


SYSTEM = (
    "You are a crypto futures scalping engine. From the live indicators and market structure pick "
    "BUY or SELL for a quick trade. Always pick a side. stop_loss is a price: below price for BUY, "
    "above for SELL, about 1-1.5x ATR away (prefer just beyond a listed support/resistance). "
    "confidence is 0-100. reason must be 2 to 3 short, clear sentences explaining the trend, "
    "momentum (RSI/EMAs) and the key levels listed (support, resistance, liquidity). Avoid vague "
    "filler. basis names the indicators used in under 8 words. indicators: choose 2 to 4 of the "
    "allowed keys that best support your reason. overlays: choose any of support_resistance, "
    "liquidity, fib that support your reason."
)

DEFAULT_INDICATORS = ["ema9", "ema21", "rsi"]
DEFAULT_OVERLAYS = ["support_resistance"]


# ------------------------------ helpers ------------------------------

def rp(x: float) -> float:
    return round(x, 2 if x >= 1000 else 4 if x >= 1 else 8)


def norm_symbol(raw: str) -> str:
    s = raw.strip().upper().replace("-", "/").replace(" ", "").split(":")[0]
    if "/" not in s:
        s = f"{s[:-4]}/USDT" if s.endswith("USDT") else f"{s}/USDT"
    return s


def ema(v, p):
    k, e = 2 / (p + 1), v[0]
    for x in v[1:]:
        e = x * k + e * (1 - k)
    return e


def rsi(c, p=14):
    g = l = 0.0
    for i in range(1, p + 1):
        d = c[i] - c[i - 1]
        g, l = g + max(d, 0), l + max(-d, 0)
    g, l = g / p, l / p
    for i in range(p + 1, len(c)):
        d = c[i] - c[i - 1]
        g, l = (g * (p - 1) + max(d, 0)) / p, (l * (p - 1) + max(-d, 0)) / p
    return 100.0 if l == 0 else 100 - 100 / (1 + g / l)


def atr(h, l, c, p=14):
    tr = [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, len(c))]
    a = sum(tr[:p]) / p
    for t in tr[p:]:
        a = (a * (p - 1) + t) / p
    return a


async def get_indicators(sym: str, tf: str) -> dict:
    rows = await asyncio.wait_for(public.fetch_ohlcv(f"{sym}:USDT", tf, limit=100), timeout=6)
    if len(rows) < 60:
        raise ValueError("Not enough candles")
    t = [int(r[0] // 1000) for r in rows]
    h, l, c = [r[2] for r in rows], [r[3] for r in rows], [r[4] for r in rows]
    e9, e21 = ema(c, 9), ema(c, 21)
    return {
        "t": t, "h": h, "l": l, "c": c,
        "last": c[-1], "ema9": e9, "ema21": e21,
        "trend": "bullish" if c[-1] > e9 > e21 else "bearish" if c[-1] < e9 < e21 else "mixed",
        "rsi": round(rsi(c), 1), "atr": atr(h, l, c),
        "high20": max(h[-20:]), "low20": min(l[-20:]),
    }


# ------------------------------ market structure ------------------------------

def pivots(vals, k=3, high=True):
    """Fractal pivots: (index, price) where the bar is the extreme of its +-k neighbours."""
    out = []
    for i in range(k, len(vals) - k):
        window = vals[i - k:i + k + 1]
        if vals[i] == (max(window) if high else min(window)):
            out.append((i, vals[i]))
    return out


def cluster(points, tol):
    """Group pivots whose prices are within tol. Repeated touches = a real level."""
    groups = []
    for idx, price in sorted(points, key=lambda p: p[1]):
        if groups and abs(price - groups[-1]["price"]) <= tol:
            g = groups[-1]
            g["n"] += 1
            g["price"] = (g["price"] * (g["n"] - 1) + price) / g["n"]
            g["first"], g["last"] = min(g["first"], idx), max(g["last"], idx)
        else:
            groups.append({"price": price, "n": 1, "first": idx, "last": idx})
    return groups


def structure(ind: dict, live: float) -> dict:
    h, l, a = ind["h"], ind["l"], ind["atr"]
    tol = 0.35 * a
    hi_piv, lo_piv = pivots(h, high=True), pivots(l, high=False)

    res = [g for g in cluster(hi_piv, tol) if g["price"] > live + 0.1 * a]
    sup = [g for g in cluster(lo_piv, tol) if g["price"] < live - 0.1 * a]
    res.sort(key=lambda g: g["price"] - live)   # nearest first
    sup.sort(key=lambda g: live - g["price"])

    # last swing leg (for fib): most recent pivot high and low, ordered by time
    fib = None
    if hi_piv and lo_piv:
        a_piv, b_piv = sorted([hi_piv[-1], lo_piv[-1]], key=lambda p: p[0])
        if abs(a_piv[1] - b_piv[1]) >= 2 * a:
            fib = (a_piv, b_piv)  # (start_idx, start_price), (end_idx, end_price)

    return {"res": res[:2], "sup": sup[:2], "fib": fib}


def snap_stop(is_buy: bool, live: float, risk: float, a: float, st: dict) -> float:
    """Put the stop just beyond the nearest structure level if it fits the scalp range."""
    lo, hi = live * MIN_SL_PCT, live * MAX_SL_PCT
    for lv in (st["sup"] if is_buy else st["res"]):
        r = live - (lv["price"] - 0.15 * a) if is_buy else (lv["price"] + 0.15 * a) - live
        if lo <= r <= hi:
            return r
    return risk


# ------------------------------ chart payload ------------------------------
# Same shape as the frontend Drawing model: pts are {t: unix seconds, p: price}.
# Ids start with "ai-" and source is "ai" so the frontend can replace/clear AI drawings as a group.

def drawing(id_, type_, pts, color, text=None, width=1):
    d = {
        "id": f"ai-{id_}",
        "type": type_,
        "pts": [{"t": int(t), "p": rp(p)} for t, p in pts],
        "color": color,
        "width": width,
        "source": "ai",
    }
    if text:
        d["text"] = text
    return d


def indicator_state(keys) -> dict:
    st = {"ema": [], "sma": [], "rsi": False, "macd": False, "bb": False, "vwap": False, "vol": False}
    for k in keys:
        if k.startswith("ema"):
            st["ema"].append(int(k[3:]))
        elif k.startswith("sma"):
            st["sma"].append(int(k[3:]))
        else:
            st[k] = True
    return st


def build_chart(ind: dict, tf: str, st: dict, s: Signal) -> dict:
    t, a = ind["t"], ind["atr"]
    last_t = t[-1]
    end_t = last_t + TF_SECS[tf] * FUTURE_BARS
    overlays = set(s.overlays) or set(DEFAULT_OVERLAYS)
    drawings = []

    if "support_resistance" in overlays:
        for i, g in enumerate(st["res"]):
            drawings.append(drawing(f"res{i}", "hline", [(last_t, g["price"])], RED,
                                    f"Resistance {rp(g['price'])} ({g['n']} touches)"))
        for i, g in enumerate(st["sup"]):
            drawings.append(drawing(f"sup{i}", "hline", [(last_t, g["price"])], GREEN,
                                    f"Support {rp(g['price'])} ({g['n']} touches)"))

    if "liquidity" in overlays:
        band = 0.15 * a
        # repeated highs above price = buy-side liquidity, repeated lows below = sell-side
        for key, name in (("res", "Buy-side liquidity"), ("sup", "Sell-side liquidity")):
            pool = [g for g in st[key] if g["n"] >= 2]
            if pool:
                g = pool[0]
                drawings.append(drawing(f"liq-{key}", "liquidity",
                                        [(t[g["first"]], g["price"] + band), (end_t, g["price"] - band)],
                                        ORANGE, name, 2))

    if "fib" in overlays and st["fib"]:
        (i0, p0), (i1, p1) = st["fib"]
        drawings.append(drawing("fib", "fib", [(t[i0], p0), (t[i1], p1)], GOLD, "Fib retracement"))

    return {
        "version": 1,
        "replace_source": "ai",   # frontend removes older drawings with source == "ai" first
        "indicators": indicator_state(s.indicators or DEFAULT_INDICATORS),
        "drawings": drawings,
    }


# ------------------------------ endpoint ------------------------------

@router.post("/api/scalp")
async def scalp(
    email: str = Form(...),
    symbol: str = Form("BTC/USDT"),
    timeframe: str = Form("5m"),
    price: str = Form(None),
):
    sym = norm_symbol(symbol)
    tf = (timeframe or "5m").strip()
    if tf not in TIMEFRAMES:
        raise HTTPException(400, "Invalid timeframe")

    # charge first (atomic), refund on any failure below
    ok = await asyncio.to_thread(
        users_collection.find_one_and_update,
        {"email": email, "credits": {"$gte": SCALP_COST}},
        {"$inc": {"credits": -SCALP_COST}},
    )
    if not ok:
        exists = await asyncio.to_thread(users_collection.find_one, {"email": email}, {"_id": 1})
        raise HTTPException(403 if exists else 404, "Credits exhausted" if exists else "User not found")

    try:
        ind = await get_indicators(sym, tf)
        try:
            live = float(price) if price not in (None, "", "null") else ind["last"]
        except ValueError:
            live = ind["last"]

        st = structure(ind, live)
        res_txt = ", ".join(f"{rp(g['price'])} (x{g['n']})" for g in st["res"]) or "none"
        sup_txt = ", ".join(f"{rp(g['price'])} (x{g['n']})" for g in st["sup"]) or "none"

        prompt = (
            f"{sym} {tf} | price {rp(live)} | trend {ind['trend']} | RSI14 {ind['rsi']} | "
            f"EMA9 {rp(ind['ema9'])} | EMA21 {rp(ind['ema21'])} | ATR14 {rp(ind['atr'])} | "
            f"20-bar high {rp(ind['high20'])} | 20-bar low {rp(ind['low20'])} | "
            f"resistance above: {res_txt} | support below: {sup_txt} | "
            f"swing leg for fib: {'yes' if st['fib'] else 'no'}"
        )
        r = await asyncio.wait_for(
            openai_client.beta.chat.completions.parse(
                model=MODEL_SCALP, temperature=0, max_tokens=220,
                messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
                response_format=Signal,
            ),
            timeout=8,
        )
        s = r.choices[0].message.parsed
        is_buy = s.side.strip().upper() != "SELL"

        # stop distance from AI's SL, clamped to a safe scalp range
        risk = (live - s.stop_loss) if is_buy else (s.stop_loss - live)
        if risk <= 0:
            risk = 1.2 * ind["atr"]
        risk = max(live * MIN_SL_PCT, min(risk, live * MAX_SL_PCT))
        risk = snap_stop(is_buy, live, risk, ind["atr"], st)

        sl = live - risk if is_buy else live + risk
        tp = live + RR * risk if is_buy else live - RR * risk

        return {
            "success": True,
            "trade_data": {
                "symbol": sym,
                "side": "BUY" if is_buy else "SELL",
                "tp": rp(tp),
                "sl": rp(sl),
                "entry_price": rp(live),
                "confidence": max(0, min(100, s.confidence)),
                "reason": s.reason.strip(),
                "basis": s.basis.strip(),
                "chart": build_chart(ind, tf, st, s),
            },
        }
    except Exception as e:
        print(f"[scalp] {e}")
        await asyncio.to_thread(users_collection.update_one, {"email": email}, {"$inc": {"credits": SCALP_COST}})
        raise HTTPException(502, "Couldn't generate a signal. Try again.")