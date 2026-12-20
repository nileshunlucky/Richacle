import asyncio
import os
import re
import time
from typing import Literal, Optional

import aiohttp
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
MODEL_NEWS = os.getenv("OPENAI_MODEL_NEWS", "gpt-4o-mini")

SCALP_COST = 1          # credits charged to the user per signal
RR = 2.0                # TP = 2x the stop distance
MIN_CANDLES = 55

TIMEFRAMES = {"30s", "1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"}
SL_LIMITS = {"30s": (0.0008, 0.006), "1m": (0.0008, 0.006)}  # (min, max) stop as % of price
DEFAULT_SL_LIMITS = (0.0015, 0.012)

# ---- cost control: web search is the only expensive part (about Rs 1 per search) ----
NEWS_TTL = 1800         # reuse a coin's news for 30 min
SEARCH_EARN = 0.05      # search budget earned per request (1 search costs 1.0)
SEARCH_MAX = 5.0        # budget can never pile up beyond this
_budget = {"credits": 1.0}

public = ccxt.binance({"enableRateLimit": True, "options": {"defaultType": "future"}})


async def close_scalp_exchange():  # call on app shutdown
    await public.close()


# ------------------------------ AI schema ------------------------------

class Signal(BaseModel):
    side: Literal["BUY", "SELL"]
    stop_loss: float
    confidence: int
    summary: str  # ONE sentence: market condition + key news


SYSTEM = (
    "You are a disciplined crypto futures scalper. Use the price action, EMA 9/21/50, VWAP, "
    "volume, orderbook, support/resistance and the news line to pick BUY or SELL. "
    "stop_loss is a price just beyond support (BUY) or resistance (SELL), about 0.8-1.5x ATR away. "
    "confidence is 0-100; keep it low in choppy markets or when trading against the trend. "
    "summary is exactly ONE sentence under 25 words that combines the market condition and the key "
    "news. No links, no fluff."
)


# ------------------------------ helpers ------------------------------

def rp(x: float) -> float:
    return round(x, 2 if x >= 1000 else 4 if x >= 1 else 8)


def norm_symbol(raw: str) -> str:
    s = raw.strip().upper().replace("-", "/").replace(" ", "").split(":")[0]
    if "/" not in s:
        s = f"{s[:-4]}/USDT" if s.endswith("USDT") else f"{s}/USDT"
    return s


def clean_text(s: str) -> str:
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)  # markdown links -> text
    s = re.sub(r"\(?https?://\S+\)?", "", s)         # bare urls
    s = re.sub(r"[*_`#]", "", s)
    return re.sub(r"\s+", " ", s).strip()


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


def vwap(h: list[float], l: list[float], c: list[float], v: list[float], t: list[int]) -> float:
    day = t[-1] // 86400
    pv = vv = 0.0
    for hi, lo, cl, vol, ts in zip(h, l, c, v, t):
        if ts // 86400 == day:
            pv += ((hi + lo + cl) / 3) * vol
            vv += vol
    return pv / vv if vv > 0 else c[-1]


# ------------------------------ market data ------------------------------

async def fetch_30s(sym: str) -> list[list[float]]:
    """Binance futures has no 30s candles: build them from spot 1s klines."""
    pair = sym.replace("/", "")
    now = int(time.time() * 1000)

    async def page(session: aiohttp.ClientSession, end: int) -> list:
        url = f"https://api.binance.com/api/v3/klines?symbol={pair}&interval=1s&limit=1000&endTime={end}"
        async with session.get(url, timeout=aiohttp.ClientTimeout(total=5)) as r:
            data = await r.json()
            return data if isinstance(data, list) else []

    async with aiohttp.ClientSession() as session:
        newer, older = await asyncio.gather(page(session, now), page(session, now - 1_000_000))

    by_ts = {int(k[0]): k for k in older + newer}
    out: list[list[float]] = []
    for ts in sorted(by_ts):
        k = by_ts[ts]
        bucket = (ts // 1000 // 30) * 30
        o, h, l, c, v = float(k[1]), float(k[2]), float(k[3]), float(k[4]), float(k[5])
        if out and out[-1][0] == bucket:
            row = out[-1]
            row[2], row[3], row[4], row[5] = max(row[2], h), min(row[3], l), c, row[5] + v
        else:
            out.append([bucket, o, h, l, c, v])
    return out


async def fetch_bid_pct(sym: str) -> Optional[float]:
    try:
        ob = await asyncio.wait_for(public.fetch_order_book(f"{sym}:USDT", limit=10), timeout=3)
        bids = sum(q for _, q in (ob.get("bids") or [])[:10])
        asks = sum(q for _, q in (ob.get("asks") or [])[:10])
        return round(100 * bids / (bids + asks), 1) if bids + asks > 0 else None
    except Exception:
        return None


async def fetch_market(sym: str, tf: str) -> tuple[dict, Optional[float]]:
    ob_task = asyncio.create_task(fetch_bid_pct(sym))

    rows: list[list[float]] = []
    if tf == "30s":
        try:
            rows = await fetch_30s(sym)
        except Exception:
            rows = []

    if len(rows) < MIN_CANDLES:  # not 30s, or coin not on spot -> futures candles (1m for 30s)
        raw = await asyncio.wait_for(
            public.fetch_ohlcv(f"{sym}:USDT", "1m" if tf == "30s" else tf, limit=100), timeout=6
        )
        rows = [[int(r[0] // 1000), r[1], r[2], r[3], r[4], r[5]] for r in raw]

    if len(rows) < MIN_CANDLES:
        raise ValueError("Not enough candles")

    t = [int(r[0]) for r in rows]
    o = [r[1] for r in rows]
    h = [r[2] for r in rows]
    l = [r[3] for r in rows]
    c = [r[4] for r in rows]
    v = [r[5] for r in rows]

    e9, e21, e50 = ema(c, 9), ema(c, 21), ema(c, 50)
    avg_vol = sum(v[-23:-3]) / 20 or 1.0

    data = {
        "h": h,
        "l": l,
        "last": c[-1],
        "ema9": e9,
        "ema21": e21,
        "ema50": e50,
        "vwap": vwap(h, l, c, v, t),
        "atr": atr(h, l, c),
        "rel_vol": round((sum(v[-3:]) / 3) / avg_vol, 2),
        "momentum": "up" if c[-2] > o[-4] else "down",
        "trend": "bullish" if c[-1] > e9 > e21 > e50 else "bearish" if c[-1] < e9 < e21 < e50 else "mixed",
    }
    return data, await ob_task


# ------------------------------ support / resistance ------------------------------

def pivots(vals: list[float], k: int = 2, high: bool = True) -> list[tuple[int, float]]:
    out = []
    for i in range(k, len(vals) - k):
        win = vals[i - k : i + k + 1]
        if vals[i] == (max(win) if high else min(win)):
            out.append((i, vals[i]))
    return out


def cluster(points: list[tuple[int, float]], tol: float) -> list[dict]:
    groups: list[dict] = []
    for _, price in sorted(points, key=lambda p: p[1]):
        if groups and abs(price - groups[-1]["price"]) <= tol:
            g = groups[-1]
            g["n"] += 1
            g["price"] = (g["price"] * (g["n"] - 1) + price) / g["n"]
        else:
            groups.append({"price": price, "n": 1})
    return groups


def levels(ind: dict, live: float) -> tuple[Optional[dict], Optional[dict]]:
    h, l, a = ind["h"], ind["l"], ind["atr"]
    tol = 0.35 * a

    res_list = sorted(
        [g for g in cluster(pivots(h, 2, True), tol) if g["price"] > live + 0.15 * a],
        key=lambda g: (g["price"] - live) / (1 + 0.4 * (g["n"] - 1)),
    )
    sup_list = sorted(
        [g for g in cluster(pivots(l, 2, False), tol) if g["price"] < live - 0.15 * a],
        key=lambda g: (live - g["price"]) / (1 + 0.4 * (g["n"] - 1)),
    )

    res = res_list[0] if res_list else None
    if res is None and max(h[-30:]) > live + 0.15 * a:
        res = {"price": max(h[-30:]), "n": 1}

    sup = sup_list[0] if sup_list else None
    if sup is None and min(l[-30:]) < live - 0.15 * a:
        sup = {"price": min(l[-30:]), "n": 1}

    return res, sup


def pick_stop_risk(
    is_buy: bool, live: float, ai_sl: float, a: float, res: Optional[dict], sup: Optional[dict], tf: str
) -> float:
    lo_pct, hi_pct = SL_LIMITS.get(tf, DEFAULT_SL_LIMITS)
    lo, hi = live * lo_pct, live * hi_pct

    lv = sup if is_buy else res
    if lv is not None:
        swing = (live - (lv["price"] - 0.12 * a)) if is_buy else ((lv["price"] + 0.12 * a) - live)
        if lo <= swing <= hi:
            return swing

    risk = (live - ai_sl) if is_buy else (ai_sl - live)
    if risk <= 0:
        risk = 1.2 * a
    return max(lo, min(risk, hi))


# ------------------------------ web research (cached + budgeted) ------------------------------

_news_cache: dict[str, tuple[float, str]] = {}
_news_locks: dict[str, asyncio.Lock] = {}


async def get_news(base: str) -> str:
    hit = _news_cache.get(base)
    if hit and time.time() - hit[0] < NEWS_TTL:
        return hit[1]

    lock = _news_locks.setdefault(base, asyncio.Lock())
    async with lock:
        hit = _news_cache.get(base)  # another request may have just filled it
        if hit and time.time() - hit[0] < NEWS_TTL:
            return hit[1]

        stale = hit[1] if hit else ""

        # budget used up: reuse older news (or none), never pay
        if _budget["credits"] < 1:
            return stale
        _budget["credits"] -= 1

        try:
            r = await asyncio.wait_for(
                openai_client.responses.create(
                    model=MODEL_NEWS,
                    tools=[{"type": "web_search", "search_context_size": "low"}],
                    input=(
                        f"Search the web once for the latest news and market sentiment on the crypto {base} "
                        f"from the last 24 hours. Reply with ONE sentence under 25 words and no links. "
                        f"If nothing notable, say there is no major news."
                    ),
                    max_output_tokens=80,
                    extra_body={"max_tool_calls": 1},
                ),
                timeout=14,
            )
            text = clean_text(r.output_text or "")
        except Exception as e:
            print(f"[scalp news] {e}")
            return stale

        if text:
            _news_cache[base] = (time.time(), text)
        return text or stale


# ------------------------------ endpoint ------------------------------

@router.post("/api/scalp")
async def scalp(
    email: str = Form(...),
    symbol: str = Form("BTC/USDT"),
    timeframe: str = Form("30s"),
    price: str = Form(None),
):
    sym = norm_symbol(symbol)
    base = sym.split("/")[0].replace("1000000", "").replace("1000", "")
    tf = (timeframe or "30s").strip().lower()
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

    # every request earns a little search budget
    _budget["credits"] = min(SEARCH_MAX, _budget["credits"] + SEARCH_EARN)

    try:
        # market data and news run at the same time
        (ind, ob_bid_pct), news = await asyncio.gather(fetch_market(sym, tf), get_news(base))

        try:
            live = float(price) if price not in (None, "", "null") else ind["last"]
        except ValueError:
            live = ind["last"]

        res, sup = levels(ind, live)
        res_txt = f"{rp(res['price'])} (x{res['n']})" if res else "none"
        sup_txt = f"{rp(sup['price'])} (x{sup['n']})" if sup else "none"
        ob_txt = f"{ob_bid_pct}% bids" if ob_bid_pct is not None else "n/a"

        prompt = (
            f"{sym} {tf} | price {rp(live)} | VWAP {rp(ind['vwap'])} "
            f"({'above' if live >= ind['vwap'] else 'below'}) | "
            f"EMA9 {rp(ind['ema9'])} EMA21 {rp(ind['ema21'])} EMA50 {rp(ind['ema50'])} | "
            f"trend {ind['trend']} | momentum {ind['momentum']} | relVol {ind['rel_vol']}x | "
            f"orderbook {ob_txt} | ATR {rp(ind['atr'])} | resistance {res_txt} | support {sup_txt} | "
            f"news: {news or 'no major news found'}"
        )

        r = await asyncio.wait_for(
            openai_client.beta.chat.completions.parse(
                model=MODEL_SCALP,
                temperature=0,
                max_tokens=120,
                messages=[{"role": "system", "content": SYSTEM}, {"role": "user", "content": prompt}],
                response_format=Signal,
            ),
            timeout=10,
        )
        s = r.choices[0].message.parsed
        is_buy = s.side == "BUY"

        risk = pick_stop_risk(is_buy, live, s.stop_loss, ind["atr"], res, sup, tf)
        sl = live - risk if is_buy else live + risk
        tp = live + RR * risk if is_buy else live - RR * risk

        # trading against a clear trend gets capped confidence
        conf = max(0, min(100, s.confidence))
        if (is_buy and ind["trend"] == "bearish") or (not is_buy and ind["trend"] == "bullish"):
            conf = min(conf, 55)

        return {
            "success": True,
            "trade_data": {
                "symbol": sym,
                "side": s.side,
                "tp": rp(tp),
                "sl": rp(sl),
                "entry_price": rp(live),
                "confidence": conf,
                "reason": clean_text(s.summary),
                "basis": f"{tf} {ind['trend']}",
            },
        }
    except Exception as e:
        print(f"[scalp] {e}")
        await asyncio.to_thread(users_collection.update_one, {"email": email}, {"$inc": {"credits": SCALP_COST}})
        raise HTTPException(502, "Couldn't generate a signal. Try again.")