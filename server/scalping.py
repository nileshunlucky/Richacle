import asyncio
import os
from typing import Literal, Optional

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
MIN_SL_PCT, MAX_SL_PCT = 0.0015, 0.012   # tight scalp stop limits (% of price)

public = ccxt.binance({"enableRateLimit": True, "options": {"defaultType": "future"}})


async def close_scalp_exchange():  # call on app shutdown
    await public.close()


# ------------------------------ AI schema ------------------------------

class Signal(BaseModel):
    side: Literal["BUY", "SELL"]
    stop_loss: float
    confidence: int
    reason: str      # 1-2 crisp sentences: setup + why SL is placed there
    basis: str       # under 6 words (e.g. "VWAP reclaim + EMA9/21")


SYSTEM = (
    "You are a fast, disciplined crypto futures scalper. From the live price action, VWAP, "
    "EMAs, volume, orderbook pressure, and nearby swing highs/lows, pick BUY or SELL. "
    "stop_loss is a price: just beyond the nearest micro swing low (for BUY) or swing high "
    "(for SELL), roughly 0.8-1.5x ATR away. confidence is 0-100 (lower it in flat/choppy markets). "
    "reason must be 1 to 2 short, direct sentences explaining the price/VWAP/EMA edge and stop "
    "placement—no fluff. basis must be under 6 words."
)


# ------------------------------ helpers ------------------------------

def rp(x: float) -> float:
    return round(x, 2 if x >= 1000 else 4 if x >= 1 else 8)


def norm_symbol(raw: str) -> str:
    s = raw.strip().upper().replace("-", "/").replace(" ", "").split(":")[0]
    if "/" not in s:
        s = f"{s[:-4]}/USDT" if s.endswith("USDT") else f"{s}/USDT"
    return s


def ema(v: list[float], p: int) -> float:
    k, e = 2 / (p + 1), v[0]
    for x in v[1:]:
        e = x * k + e * (1 - k)
    return e


def atr(h: list[float], l: list[float], c: list[float], p: int = 14) -> float:
    tr = [max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, len(c))]
    a = sum(tr[:p]) / p
    for x in tr[p:]:
        a = (a * (p - 1) + x) / p
    return a


def daily_vwap(h: list[float], l: list[float], c: list[float], v: list[float], t: list[int]) -> float:
    cur_day = t[-1] // 86400
    pv = vv = 0.0
    for hi, lo, cl, vol, ts in zip(h, l, c, v, t):
        if ts // 86400 == cur_day:
            pv += ((hi + lo + cl) / 3) * vol
            vv += vol
    return pv / vv if vv > 0 else c[-1]


def micro_pivots(vals: list[float], k: int = 2, high: bool = True) -> list[float]:
    out = []
    for i in range(k, len(vals) - k):
        win = vals[i - k : i + k + 1]
        if vals[i] == (max(win) if high else min(win)):
            out.append(vals[i])
    return out


async def fetch_market(sym: str, tf: str) -> tuple[dict, Optional[float]]:
    ohlcv_task = asyncio.wait_for(public.fetch_ohlcv(f"{sym}:USDT", tf, limit=100), timeout=6)
    ob_task = asyncio.wait_for(public.fetch_order_book(f"{sym}:USDT", limit=10), timeout=3)
    rows, ob = await asyncio.gather(ohlcv_task, ob_task, return_exceptions=True)

    if isinstance(rows, Exception) or not isinstance(rows, list) or len(rows) < 60:
        raise ValueError("Not enough candles")

    t = [int(r[0] // 1000) for r in rows]
    o = [r[1] for r in rows]
    h = [r[2] for r in rows]
    l = [r[3] for r in rows]
    c = [r[4] for r in rows]
    v = [r[5] for r in rows]

    e9, e21, e50 = ema(c, 9), ema(c, 21), ema(c, 50)
    vw = daily_vwap(h, l, c, v, t)
    avg_vol = sum(v[-23:-3]) / 20 or 1.0
    rel_vol = round((sum(v[-3:]) / 3) / avg_vol, 2)
    momentum = "up" if c[-2] > o[-4] else "down"

    ob_bid_pct = None
    if not isinstance(ob, Exception) and isinstance(ob, dict):
        bids = sum(q for _, q in (ob.get("bids") or [])[:10])
        asks = sum(q for _, q in (ob.get("asks") or [])[:10])
        if bids + asks > 0:
            ob_bid_pct = round(100 * bids / (bids + asks), 1)

    data = {
        "h": h,
        "l": l,
        "last": c[-1],
        "ema9": e9,
        "ema21": e21,
        "ema50": e50,
        "vwap": vw,
        "atr": atr(h, l, c),
        "rel_vol": rel_vol,
        "momentum": momentum,
        "trend": "bullish" if c[-1] > e9 > e21 > e50 else "bearish" if c[-1] < e9 < e21 < e50 else "mixed",
    }
    return data, ob_bid_pct


def nearest_swings(ind: dict, live: float) -> tuple[Optional[float], Optional[float]]:
    """Nearest swing high above price and swing low below price (used only for SL placement)."""
    a = ind["atr"]
    highs = [p for p in micro_pivots(ind["h"][-50:], k=2, high=True) if p > live + 0.15 * a]
    lows = [p for p in micro_pivots(ind["l"][-50:], k=2, high=False) if p < live - 0.15 * a]
    near_res = min(highs, key=lambda p: p - live) if highs else None
    near_sup = min(lows, key=lambda p: live - p) if lows else None
    return near_res, near_sup


def pick_stop_risk(
    is_buy: bool,
    live: float,
    ai_sl: float,
    a: float,
    near_res: Optional[float],
    near_sup: Optional[float],
) -> float:
    lo, hi = live * MIN_SL_PCT, live * MAX_SL_PCT
    swing = near_sup if is_buy else near_res
    if swing is not None:
        swing_risk = (live - (swing - 0.1 * a)) if is_buy else ((swing + 0.1 * a) - live)
        if lo <= swing_risk <= hi:
            return swing_risk

    risk = (live - ai_sl) if is_buy else (ai_sl - live)
    if risk <= 0:
        risk = 1.2 * a
    return max(lo, min(risk, hi))


def clean_chart() -> dict:
    """Clears extra overlays/indicators so only the Long/Short position box is shown."""
    return {
        "version": 1,
        "replace_source": "ai",
        "indicators": {"ema": [], "sma": [], "rsi": False, "macd": False, "bb": False, "vwap": False, "vol": False},
        "drawings": [],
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
        ind, ob_bid_pct = await fetch_market(sym, tf)
        try:
            live = float(price) if price not in (None, "", "null") else ind["last"]
        except ValueError:
            live = ind["last"]

        near_res, near_sup = nearest_swings(ind, live)
        ob_txt = f"{ob_bid_pct}% bids" if ob_bid_pct is not None else "n/a"

        prompt = (
            f"{sym} {tf} | price {rp(live)} | VWAP {rp(ind['vwap'])} "
            f"({'above' if live >= ind['vwap'] else 'below'}) | "
            f"EMA9 {rp(ind['ema9'])} | EMA21 {rp(ind['ema21'])} | EMA50 {rp(ind['ema50'])} | "
            f"trend {ind['trend']} | 3-bar momentum {ind['momentum']} | relVol {ind['rel_vol']}x | "
            f"orderbook {ob_txt} | ATR14 {rp(ind['atr'])} | "
            f"swing high {rp(near_res) if near_res else 'n/a'} | "
            f"swing low {rp(near_sup) if near_sup else 'n/a'}"
        )

        r = await asyncio.wait_for(
            openai_client.beta.chat.completions.parse(
                model=MODEL_SCALP,
                temperature=0,
                max_tokens=140,
                messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
                response_format=Signal,
            ),
            timeout=8,
        )
        s = r.choices[0].message.parsed
        is_buy = s.side == "BUY"

        risk = pick_stop_risk(is_buy, live, s.stop_loss, ind["atr"], near_res, near_sup)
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
                "chart": clean_chart(),
            },
        }
    except Exception as e:
        print(f"[scalp] {e}")
        await asyncio.to_thread(users_collection.update_one, {"email": email}, {"$inc": {"credits": SCALP_COST}})
        raise HTTPException(502, "Couldn't generate a signal. Try again.")
