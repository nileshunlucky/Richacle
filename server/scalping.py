import asyncio
import os
from typing import Optional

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
MIN_SL_PCT, MAX_SL_PCT = 0.001, 0.015   # stop distance limits (% of price)

public = ccxt.binance({"enableRateLimit": True, "options": {"defaultType": "future"}})


async def close_scalp_exchange():  # call on app shutdown
    await public.close()


class Signal(BaseModel):
    side: str        # BUY or SELL
    stop_loss: float
    confidence: int
    reason: str      # 2-3 short sentences with specific indicator context
    basis: str       # indicators used, a few words


SYSTEM = (
    "You are a crypto futures scalping engine. From the live indicators pick BUY or SELL "
    "for a quick trade. Always pick a side. stop_loss is a price: below price for BUY, above "
    "for SELL, about 1-1.5x ATR away. confidence is 0-100. reason must be 2 to 3 short, "
    "clear sentences explaining the trend, momentum (RSI/EMAs), and key levels (20-bar high/low "
    "or ATR)—avoid vague filler. basis names the indicators used in under 8 words."
)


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
    h, l, c = [r[2] for r in rows], [r[3] for r in rows], [r[4] for r in rows]
    e9, e21 = ema(c, 9), ema(c, 21)
    return {
        "last": c[-1], "ema9": e9, "ema21": e21,
        "trend": "bullish" if c[-1] > e9 > e21 else "bearish" if c[-1] < e9 < e21 else "mixed",
        "rsi": round(rsi(c), 1), "atr": atr(h, l, c),
        "high20": max(h[-20:]), "low20": min(l[-20:]),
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

        prompt = (
            f"{sym} {tf} | price {rp(live)} | trend {ind['trend']} | RSI14 {ind['rsi']} | "
            f"EMA9 {rp(ind['ema9'])} | EMA21 {rp(ind['ema21'])} | ATR14 {rp(ind['atr'])} | "
            f"20-bar high {rp(ind['high20'])} | 20-bar low {rp(ind['low20'])}"
        )
        r = await asyncio.wait_for(
            openai_client.beta.chat.completions.parse(
                model=MODEL_SCALP, temperature=0, max_tokens=120,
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
            },
        }
    except Exception as e:
        print(f"[scalp] {e}")
        await asyncio.to_thread(users_collection.update_one, {"email": email}, {"$inc": {"credits": SCALP_COST}})
        raise HTTPException(502, "Couldn't generate a signal. Try again.")