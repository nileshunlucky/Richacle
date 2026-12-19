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
TF_SECS = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}
MIN_SL_PCT, MAX_SL_PCT = 0.0015, 0.012   # tight scalp stop limits (% of price)
FUTURE_BARS = 30

# chart colors (match the frontend toolbar palette)
GREEN, RED, ORANGE, BLUE = "#00E676", "#FF1744", "#FF9100", "#2962FF"

public = ccxt.binance({"enableRateLimit": True, "options": {"defaultType": "future"}})


async def close_scalp_exchange():  # call on app shutdown
    await public.close()


# ------------------------------ AI schema ------------------------------

class Signal(BaseModel):
    side: Literal["BUY", "SELL"]
    stop_loss: float
    confidence: int
    reason: str      # 1-2 crisp sentences: setup + key level + SL placement
    basis: str       # under 6 words (e.g. "EMA 9/21 + support bounce")
    use_vwap: bool   # true only if VWAP is a key part of the setup


SYSTEM = (
    "You are a fast, disciplined crypto futures scalper. From the live price action, VWAP, "
    "EMA 9/21/50, volume, orderbook pressure, and the listed support/resistance, pick BUY or SELL. "
    "stop_loss is a price: just beyond the listed support (for BUY) or resistance (for SELL), "
    "roughly 0.8-1.5x ATR away. confidence is 0-100 (lower it in flat/choppy markets). "
    "reason must be 1 to 2 short, direct sentences referencing the setup and level—no fluff. "
    "basis must be under 6 words. Set use_vwap=true only if VWAP directly supports your entry."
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
        "t": t,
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


# ------------------------------ market structure ------------------------------

def pivots(vals: list[float], k: int = 2, high: bool = True) -> list[tuple[int, float]]:
    out = []
    for i in range(k, len(vals) - k):
        win = vals[i - k : i + k + 1]
        if vals[i] == (max(win) if high else min(win)):
            out.append((i, vals[i]))
    return out


def cluster(points: list[tuple[int, float]], tol: float) -> list[dict]:
    groups: list[dict] = []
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
    hi_piv = pivots(h, k=2, high=True)
    lo_piv = pivots(l, k=2, high=False)

    res_list = sorted(
        [g for g in cluster(hi_piv, tol) if g["price"] > live + 0.15 * a],
        key=lambda g: (g["price"] - live) / (1 + 0.4 * (g["n"] - 1)),
    )
    sup_list = sorted(
        [g for g in cluster(lo_piv, tol) if g["price"] < live - 0.15 * a],
        key=lambda g: (live - g["price"]) / (1 + 0.4 * (g["n"] - 1)),
    )

    # Fallback to 30-bar high/low if no pivot exists beyond price
    res = res_list[0] if res_list else None
    if res is None:
        hi30 = max(h[-30:])
        if hi30 > live + 0.15 * a:
            res = {"price": hi30, "n": 1, "first": len(h) - 30 + h[-30:].index(hi30)}

    sup = sup_list[0] if sup_list else None
    if sup is None:
        lo30 = min(l[-30:])
        if lo30 < live - 0.15 * a:
            sup = {"price": lo30, "n": 1, "first": len(l) - 30 + l[-30:].index(lo30)}

    # Multi-touch liquidity pools (used for 1 clean liquidity box)
    liq_buy = next((g for g in res_list if g["n"] >= 2), None)
    liq_sell = next((g for g in sup_list if g["n"] >= 2), None)

    # Clean swing trendline (rising lows for BUY, falling highs for SELL)
    bull_trend = None
    if len(lo_piv) >= 2:
        (i0, p0), (i1, p1) = lo_piv[-2], lo_piv[-1]
        if i1 - i0 >= 4 and p1 > p0 and p1 < live:
            bull_trend = ((i0, p0), (i1, p1))

    bear_trend = None
    if len(hi_piv) >= 2:
        (i0, p0), (i1, p1) = hi_piv[-2], hi_piv[-1]
        if i1 - i0 >= 4 and p1 < p0 and p1 > live:
            bear_trend = ((i0, p0), (i1, p1))

    return {
        "res": res,
        "sup": sup,
        "liq_buy": liq_buy,
        "liq_sell": liq_sell,
        "bull_trend": bull_trend,
        "bear_trend": bear_trend,
    }


def pick_stop_risk(is_buy: bool, live: float, ai_sl: float, a: float, st: dict) -> float:
    lo, hi = live * MIN_SL_PCT, live * MAX_SL_PCT
    lv = st["sup"] if is_buy else st["res"]
    if lv is not None:
        swing_risk = (live - (lv["price"] - 0.12 * a)) if is_buy else ((lv["price"] + 0.12 * a) - live)
        if lo <= swing_risk <= hi:
            return swing_risk

    risk = (live - ai_sl) if is_buy else (ai_sl - live)
    if risk <= 0:
        risk = 1.2 * a
    return max(lo, min(risk, hi))


# ------------------------------ chart payload ------------------------------

def drawing(id_: str, type_: str, pts: list[tuple[int, float]], color: str, text: Optional[str] = None, width: int = 1) -> dict:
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


def build_chart(ind: dict, tf: str, st: dict, is_buy: bool, use_vwap: bool) -> dict:
    t, a = ind["t"], ind["atr"]
    last_t = t[-1]
    end_t = last_t + TF_SECS[tf] * FUTURE_BARS
    drawings: list[dict] = []

    # 1 Resistance + 1 Support line
    if st["res"]:
        p = st["res"]["price"]
        drawings.append(drawing("res0", "hline", [(last_t, p)], RED, f"Resistance {rp(p)}"))
    if st["sup"]:
        p = st["sup"]["price"]
        drawings.append(drawing("sup0", "hline", [(last_t, p)], GREEN, f"Support {rp(p)}"))

    # 1 Liquidity zone (in the target direction if available, else the opposite pool)
    liq = (st["liq_buy"] or st["liq_sell"]) if is_buy else (st["liq_sell"] or st["liq_buy"])
    if liq:
        band = 0.15 * a
        name = "Buy-side liquidity" if liq is st["liq_buy"] else "Sell-side liquidity"
        drawings.append(
            drawing(
                "liq0",
                "liquidity",
                [(t[liq["first"]], liq["price"] + band), (end_t, liq["price"] - band)],
                ORANGE,
                name,
                2,
            )
        )

    # 1 Trendline from toolbar (if structure forms a clean slope)
    trend = st["bull_trend"] if is_buy else st["bear_trend"]
    if trend:
        (i0, p0), (i1, p1) = trend
        drawings.append(drawing("trend0", "trend", [(t[i0], p0), (t[i1], p1)], BLUE, None, 2))

    return {
        "version": 1,
        "replace_source": "ai",
        "indicators": {
            "ema": [9, 21],
            "sma": [],
            "rsi": False,
            "macd": False,
            "bb": False,
            "vwap": bool(use_vwap),
            "vol": False,
        },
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
        ind, ob_bid_pct = await fetch_market(sym, tf)
        try:
            live = float(price) if price not in (None, "", "null") else ind["last"]
        except ValueError:
            live = ind["last"]

        st = structure(ind, live)
        res_txt = f"{rp(st['res']['price'])} (x{st['res']['n']})" if st["res"] else "none"
        sup_txt = f"{rp(st['sup']['price'])} (x{st['sup']['n']})" if st["sup"] else "none"
        ob_txt = f"{ob_bid_pct}% bids" if ob_bid_pct is not None else "n/a"

        prompt = (
            f"{sym} {tf} | price {rp(live)} | VWAP {rp(ind['vwap'])} "
            f"({'above' if live >= ind['vwap'] else 'below'}) | "
            f"EMA9 {rp(ind['ema9'])} | EMA21 {rp(ind['ema21'])} | EMA50 {rp(ind['ema50'])} | "
            f"trend {ind['trend']} | 3-bar momentum {ind['momentum']} | relVol {ind['rel_vol']}x | "
            f"orderbook {ob_txt} | ATR14 {rp(ind['atr'])} | "
            f"resistance: {res_txt} | support: {sup_txt}"
        )

        r = await asyncio.wait_for(
            openai_client.beta.chat.completions.parse(
                model=MODEL_SCALP,
                temperature=0,
                max_tokens=150,
                messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
                response_format=Signal,
            ),
            timeout=8,
        )
        s = r.choices[0].message.parsed
        is_buy = s.side == "BUY"

        risk = pick_stop_risk(is_buy, live, s.stop_loss, ind["atr"], st)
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
                "chart": build_chart(ind, tf, st, is_buy, s.use_vwap),
            },
        }
    except Exception as e:
        print(f"[scalp] {e}")
        await asyncio.to_thread(users_collection.update_one, {"email": email}, {"$inc": {"credits": SCALP_COST}})
        raise HTTPException(502, "Couldn't generate a signal. Try again.")