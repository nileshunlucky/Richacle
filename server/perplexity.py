import asyncio
import json
import os
import re
from typing import Any, AsyncIterator, Optional
from urllib.parse import urlparse

import ccxt.async_support as ccxt
from dotenv import load_dotenv
from fastapi import APIRouter, Form, HTTPException
from fastapi.responses import StreamingResponse
from openai import AsyncOpenAI
from pydantic import BaseModel, Field

from db import users_collection

load_dotenv()

router = APIRouter()
openai_client = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))

MODEL_FAST = os.getenv("OPENAI_MODEL_FAST", "gpt-4o-mini")
MODEL_SEARCH = os.getenv("OPENAI_MODEL_SEARCH", "gpt-4o-mini")
MODEL_AGENT = os.getenv("OPENAI_MODEL_AGENT", "gpt-4o-mini")

# Standard web search tool ($10 / 1k calls). If your account rejects it, use
# {"type": "web_search_preview"} instead.
WEB_SEARCH_TOOL = {"type": "web_search"}

# Credits per request type
CREDIT_COST = {"chat": 1, "price": 1, "chart": 1, "research": 25, "trade": 50}

# Hard caps on web searches per request (this is what protects your Rs 100 limit)
MAX_SEARCHES = {"research": 2, "trade": 3}

# Public market-data client (no keys needed)
exchange = ccxt.binance(
    {"enableRateLimit": True, "options": {"defaultType": "future"}}
)


async def close_exchange() -> None:
    await exchange.close()


# --------------------------------------------------------------------------
# Constants
# --------------------------------------------------------------------------

AGENT_CMD_RE = re.compile(
    r"(?:^|\s)/(?:trade-agent|agent-trade|trade-setup-agent)\b", re.IGNORECASE
)
QUESTION_RE = re.compile(r"\b(what|who|explain|about|tell me)\b", re.IGNORECASE)

# chart-related prompt detection
ANALYSIS_RE = re.compile(
    r"\b(analy[sz]e|an[ae]ly[sz]?[ei]s|outlook|technicals?|levels?|support|resistance|chart|prediction|forecast|trend|bullish|bearish|bias|structure|setup|indicators?|price\s*action)\b",
    re.IGNORECASE,
)
COMPLEX_RE = re.compile(
    r"\b(detailed|in[- ]?depth|deep|full|thorough|complete|comprehensive|advanced)\b", re.IGNORECASE
)
CHART_VERB_RE = re.compile(
    r"\b(show|add|draw|plot|put|display|mark|overlay|apply|enable|set\s*up|setup|turn\s+on)\b",
    re.IGNORECASE,
)
EXTRA_RE = re.compile(
    r"\b(rsi|macd|ema|sma|bollinger|bb|vwap|volume|support|resistance|levels?|fib(?:onacci)?|liquidity)\b",
    re.IGNORECASE,
)

STABLE_BASES = {"USDC", "BUSD", "FDUSD", "TUSD", "USDP", "DAI"}
SCAN_SIZE = 8
MAX_PROMPT_CHARS = 500
HISTORY_LIMIT = 10
HISTORY_CONTEXT = 6
HISTORY_CONTENT_CAP = 4000

DEFAULT_SL_PCT = {"1m": 0.0025, "5m": 0.004, "15m": 0.006, "1h": 0.01, "4h": 0.018, "1d": 0.03}
MAX_SL_PCT = {"1m": 0.006, "5m": 0.01, "15m": 0.015, "1h": 0.025, "4h": 0.04, "1d": 0.07}
MIN_SL_PCT = 0.001

# Timeframe defaults: (target_rr, max_atr_multiplier_for_sl)
TF_PROFILE = {
    "1m": (1.6, 1.8),
    "3m": (1.8, 1.9),
    "5m": (1.8, 2.0),
    "15m": (2.0, 2.2),
    "30m": (2.1, 2.4),
    "1h": (2.2, 2.5),
    "4h": (2.5, 2.8),
    "1d": (2.5, 3.0),
}

TF_SECS = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}
FUTURE_BARS = 30  # how far right zones extend

# chart colors (match the frontend palette)
GREEN, RED, ORANGE, GOLD = "#00E676", "#FF1744", "#FF9100", "#FFB300"


# --------------------------------------------------------------------------
# Prompts
# --------------------------------------------------------------------------

IDENTITY = (
    "You are Richacle AI, built into the Richacle trading app. If asked which underlying "
    "model powers you, say you run on OpenAI models. Never claim to be a different AI or "
    "model than that. "
)

FORMAT_RULES = (
    "Formatting rules: reply in clean GitHub-flavoured Markdown. Use short paragraphs, "
    "**bold** for key terms, bullet lists for multiple points, tables only for comparisons, "
    "and fenced code blocks only for code. Use `##` headings only for longer answers. "
    "Be concise and direct. Never write raw URLs or a 'Sources' section; sources are "
    "displayed separately by the app."
)

CLASSIFIER_PROMPT = """Classify the user's latest message for a crypto trading assistant.
Return JSON: {"intent": "...", "symbol": "BASE/USDT" or null}

intent must be exactly one of:
- "price": only asks for the current price of a coin.
- "trade": wants to open/enter/set up a trade, wants a trade signal, long/short call, or a trade setup.
- "research": needs fresh or real-time information: news, sentiment, market outlook, why a coin is moving, analysis or prediction of a coin/market, recent events, regulations.
- "chat": greetings, general concepts, how-to, explanations answerable from general knowledge, help with the app.

symbol: the coin the user means, as its exact Binance USDT-M futures ticker in BASE/USDT format.
Understand full names, nicknames and typos: "solana", "solna", "sol" -> "SOL/USDT"; "bitcoin", "bitcon" -> "BTC/USDT"; "pepe" -> "1000PEPE/USDT"; "shiba" -> "1000SHIB/USDT".
Use null if no coin is clearly meant.
Use earlier messages only to resolve follow-ups like "and ETH?"."""

CHAT_SYSTEM = (
    IDENTITY
    + "A friendly crypto trading assistant.\n"
    "The user is viewing {symbol} on the {tf} timeframe{price_part}.\n"
    "Answer simply and accurately from general knowledge. If something needs live data you "
    "don't have, say so briefly. " + FORMAT_RULES
)

RESEARCH_SYSTEM = (
    IDENTITY
    + "You are a real-time crypto research assistant. Use web search to get "
    "current, reliable information (news, X/Reddit sentiment, on-chain/market data).\n"
    "The user is viewing {symbol} on the {tf} timeframe{price_part}.\n"
    "{levels_block}"
    "Structure: start with a 1-2 sentence direct answer, then the key findings as bullets. "
    "If the question is about a specific coin or market, end with a short "
    "**Research summary** (3-4 sentences: trend, key levels, catalysts, risks). "
    "Keep it tight. " + FORMAT_RULES
)

AGENT_SYSTEM = (
    IDENTITY
    + "You are the Richacle Trade Agent, a professional crypto futures analyst. You MUST use "
    "web search for current news and social sentiment (X/Twitter, Reddit, news) on the coin "
    "you pick.\n\n"
    "Timeframe: {tf} | Setup style: {style_note} | Target R:R: ~1:{target_rr}.\n"
    "{market_block}\n"
    "CRITICAL RULES FOR LEVELS & RISK:\n"
    "- Base entry, stop-loss, and take-profit STRICTLY on the live Binance price, ATR14, and "
    "support/resistance levels in the table above. NEVER copy stale prices from news articles.\n"
    "- Place the stop-loss cleanly just beyond the nearest real support (BUY) or resistance "
    "(SELL) within ~0.8x to {max_atr}x ATR14 from current price.\n"
    "- Place the take-profit around 1:{target_rr} R:R (snapped near opposing support/resistance "
    "when sensible, without creating unrealistic targets).\n\n"
    "Process: (1) scan the market data above and pick the single best setup, "
    "(2) research the coin with web search, (3) technical analysis using the real indicators, "
    "(4) risk management, (5) verdict.\n\n"
    "Write the report in exactly this Markdown structure:\n"
    "## Setup: <SYMBOL> — <BUY or SELL>\n"
    "> one-sentence thesis\n\n"
    "### Market scan\n(1-3 bullets: why this coin over the others)\n"
    "### Research\n(2-4 bullets: news, sentiment, catalysts)\n"
    "### Technical analysis\n(3-4 bullets using the real indicators: trend, RSI, EMA, support/resistance)\n"
    "### Risk management\n(entry price, exact stop-loss price with reason, exact take-profit price "
    "and R:R ratio, suggested leverage, what invalidates the trade)\n"
    "### Why <BUY or SELL>\n(2-3 sentences)\n\n"
    "Be honest: if the setup is weak, say so and give a low confidence. "
    "Finish with one short line noting this is not financial advice. " + FORMAT_RULES
)

EXTRACT_SYSTEM = (
    "Extract the final trade decision from the analyst report below.\n"
    "Candidate symbols and their live prices:\n{candidates}\n\n"
    "Rules:\n"
    "- symbol: must be one of the candidates, BASE/USDT format.\n"
    "- side: BUY or SELL exactly as the report's verdict.\n"
    "- stop_loss: the exact stop-loss PRICE from the report (below entry for BUY, above for SELL).\n"
    "- take_profit: the exact take-profit PRICE from the report (above entry for BUY, below for SELL).\n"
    "- leverage: integer 1-125 suggested by the report, based on volatility.\n"
    "- confidence: integer 0-100 reflecting how strong the setup is.\n"
    "- research_summary: 3-4 plain sentences (no markdown): trend, key levels, sentiment, "
    "and why this side was chosen."
)


# --------------------------------------------------------------------------
# Schemas
# --------------------------------------------------------------------------

class TradeSetup(BaseModel):
    symbol: str = Field(description="Trading pair, e.g. 'BTC/USDT'.")
    side: str = Field(description="'BUY' or 'SELL'.")
    leverage: int = Field(description="Leverage between 1 and 125.")
    stop_loss: float = Field(description="Stop loss price.")
    take_profit: float = Field(description="Take profit price.")
    confidence: int = Field(description="Setup strength 0-100.")
    research_summary: str = Field(description="3-4 sentence plain-text summary and reason for the side.")


# --------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------

def sse(event: dict) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


def normalize_symbol(raw: Optional[str], fallback: str = "BTC/USDT") -> str:
    if not raw:
        return fallback
    s = raw.strip().upper().replace("-", "/").replace("_", "/").replace(" ", "")
    base = s.split("/")[0]
    if "/" not in s and s.endswith("USDT") and len(s) > 4:
        base = s[:-4]
    return f"{base}/USDT"


def fmt_price(x: float) -> str:
    return f"{x:,.2f}" if x >= 1 else f"{x:.6f}"


def round_price(x: float) -> float:
    return round(x, 2 if x >= 1000 else 4 if x >= 1 else 8)


def clean_url(url: str) -> str:
    return re.sub(r"[?&]utm_source=openai", "", url or "")


def sanitize_history(history: list) -> list[dict]:
    out = []
    for m in history[-HISTORY_CONTEXT:]:
        if isinstance(m, dict) and m.get("role") in ("user", "assistant") and m.get("content"):
            out.append({"role": m["role"], "content": str(m["content"])})
    return out


async def db(fn, *args, **kwargs):
    """Run blocking pymongo calls off the event loop."""
    return await asyncio.to_thread(fn, *args, **kwargs)


def parse_trade_prefs(prompt: str, tf: str) -> dict:
    """Derives target R:R, max ATR stop width, and style from the user prompt + timeframe."""
    p = prompt.lower()
    base_rr, max_atr = TF_PROFILE.get(tf, (2.0, 2.2))

    # Check explicit R:R in prompt: "1:2", "1:1.5", "2:1", "rr 2", "2.5r"
    explicit_rr: Optional[float] = None
    for pat in (
        r"\b1\s*:\s*(\d+(?:\.\d+)?)\b",
        r"\b(\d+(?:\.\d+)?)\s*:\s*1\b",
        r"\br[:/]?r\b[\s:=]*(\d+(?:\.\d+)?)\b",
        r"\b(\d+(?:\.\d+)?)\s*r\b",
    ):
        m = re.search(pat, p)
        if m:
            val = float(m.group(1))
            if 1.0 <= val <= 5.0:
                explicit_rr = val
                break

    style = "standard"
    if re.search(r"\b(scalp|quick|tight|short[- ]?term|intraday)\b", p):
        style = "scalp"
        if explicit_rr is None:
            base_rr = min(base_rr, 1.8)
        max_atr = min(max_atr, 1.8)
    elif re.search(r"\b(swing|position|long[- ]?term|wide)\b", p):
        style = "swing"
        if explicit_rr is None:
            base_rr = max(base_rr, 2.5)
        max_atr = max(max_atr, 2.8)

    target_rr = explicit_rr if explicit_rr is not None else base_rr
    return {
        "target_rr": round(target_rr, 2),
        "explicit_rr": explicit_rr is not None,
        "max_atr": round(max_atr, 1),
        "style": style,
    }


# --------------------------------------------------------------------------
# Market data + indicators (real, from Binance)
# --------------------------------------------------------------------------

def _ema(values: list[float], period: int) -> float:
    k = 2 / (period + 1)
    e = values[0]
    for v in values[1:]:
        e = v * k + e * (1 - k)
    return e


def _rsi(closes: list[float], period: int = 14) -> float:
    if len(closes) <= period:
        return 50.0
    gains = losses = 0.0
    for i in range(1, period + 1):
        d = closes[i] - closes[i - 1]
        gains += max(d, 0)
        losses += max(-d, 0)
    ag, al = gains / period, losses / period
    for i in range(period + 1, len(closes)):
        d = closes[i] - closes[i - 1]
        ag = (ag * (period - 1) + max(d, 0)) / period
        al = (al * (period - 1) + max(-d, 0)) / period
    return 100.0 if al == 0 else 100 - 100 / (1 + ag / al)


def _atr(highs: list[float], lows: list[float], closes: list[float], period: int = 14) -> float:
    trs = [
        max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
        for i in range(1, len(closes))
    ]
    if len(trs) < period:
        return sum(trs) / max(len(trs), 1)
    a = sum(trs[:period]) / period
    for tr in trs[period:]:
        a = (a * (period - 1) + tr) / period
    return a


# ---- market structure: real support / resistance from swing pivots ----

def _pivots(vals: list[float], k: int = 3, high: bool = True) -> list[tuple[int, float]]:
    """Fractal pivots: (index, price) where the bar is the extreme of its +-k neighbours."""
    out = []
    for i in range(k, len(vals) - k):
        window = vals[i - k:i + k + 1]
        if vals[i] == (max(window) if high else min(window)):
            out.append((i, vals[i]))
    return out


def _cluster(points: list[tuple[int, float]], tol: float) -> list[dict]:
    """Group pivots within tol. Repeated touches = a real level."""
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


def structure(a: dict, live: float) -> dict:
    """Nearest strong supports / resistances (proximity-first with mild touch bonus) + swing leg."""
    h, l, atr = a["h"], a["l"], a["atr"]
    tol = 0.35 * atr
    hi_piv, lo_piv = _pivots(h, k=2, high=True), _pivots(l, k=2, high=False)

    def rank(groups: list[dict]) -> list[dict]:
        return sorted(
            groups,
            key=lambda g: abs(g["price"] - live) / (1 + 0.2 * min(g["n"] - 1, 3)),
        )

    res = rank([g for g in _cluster(hi_piv, tol) if g["price"] > live + 0.15 * atr])
    sup = rank([g for g in _cluster(lo_piv, tol) if g["price"] < live - 0.15 * atr])

    fib = None
    if hi_piv and lo_piv:
        start, end = sorted([hi_piv[-1], lo_piv[-1]], key=lambda p: p[0])
        if abs(start[1] - end[1]) >= 2 * atr:
            fib = (start, end)

    return {"res": res[:3], "sup": sup[:3], "fib": fib}


async def get_ticker(symbol: str) -> Optional[dict]:
    try:
        return await asyncio.wait_for(exchange.fetch_ticker(symbol), timeout=8)
    except Exception as e:
        print(f"[ticker] {symbol}: {e}")
        return None


async def analyse_symbol(symbol: str, tf: str) -> Optional[dict]:
    try:
        rows = await asyncio.wait_for(exchange.fetch_ohlcv(symbol, tf, limit=200), timeout=10)
    except Exception as e:
        print(f"[ohlcv] {symbol}: {e}")
        return None
    if len(rows) < 60:
        return None

    times = [int(r[0] // 1000) for r in rows]
    highs = [r[2] for r in rows]
    lows = [r[3] for r in rows]
    closes = [r[4] for r in rows]
    last = closes[-1]
    e20, e50 = _ema(closes, 20), _ema(closes, 50)
    trend = "bullish" if last > e20 > e50 else "bearish" if last < e20 < e50 else "mixed"
    a = {
        "symbol": symbol,
        "last": last,
        "trend": trend,
        "rsi": _rsi(closes),
        "ema20": e20,
        "ema50": e50,
        "atr": _atr(highs, lows, closes),
        "high50": max(highs[-50:]),
        "low50": min(lows[-50:]),
        "change24h": None,
        "t": times,
        "h": highs,
        "l": lows,
    }
    a["st"] = structure(a, last)
    return a


async def top_symbols(n: int) -> dict[str, float]:
    """Top USDT-M perpetuals by 24h volume -> {symbol: 24h change %}."""
    try:
        tickers = await asyncio.wait_for(exchange.fetch_tickers(), timeout=10)
    except Exception as e:
        print(f"[tickers] {e}")
        return {}
    rows = []
    for t in tickers.values():
        sym = t.get("symbol", "")
        if not sym.endswith("/USDT:USDT"):
            continue
        base = sym.split("/")[0]
        if base in STABLE_BASES or not t.get("quoteVolume"):
            continue
        rows.append((f"{base}/USDT", float(t["quoteVolume"]), t.get("percentage")))
    rows.sort(key=lambda r: r[1], reverse=True)
    return {s: c for s, _, c in rows[:n]}


async def scan_market(named: Optional[str], default_symbol: str, tf: str) -> list[dict]:
    """Real scan: one coin if the user named it, otherwise the top coins by volume."""
    if named:
        a, t = await asyncio.gather(analyse_symbol(named, tf), get_ticker(named))
        if a:
            a["change24h"] = (t or {}).get("percentage")
        return [a] if a else []

    movers = await top_symbols(SCAN_SIZE)
    symbols = list(movers.keys())
    if default_symbol not in symbols:
        symbols = [default_symbol] + symbols[: SCAN_SIZE - 1]
    results = await asyncio.gather(*(analyse_symbol(s, tf) for s in symbols))
    out = []
    for a in results:
        if a:
            a["change24h"] = movers.get(a["symbol"])
            out.append(a)
    return out


def _lvl(groups: list[dict]) -> str:
    if not groups:
        return "n/a"
    return " / ".join(fmt_price(g["price"]) for g in groups[:2])


def market_block(analyses: list[dict], tf: str) -> str:
    if not analyses:
        return "LIVE MARKET DATA: unavailable. Use web search for current price and levels."
    lines = [
        f"LIVE MARKET DATA (Binance USDT-M futures, {tf} candles, real indicators):",
        "| Symbol | Price | 24h % | Trend | RSI14 | EMA20 | EMA50 | ATR14 | Supports | Resistances |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for a in analyses:
        ch = f"{a['change24h']:+.2f}" if a["change24h"] is not None else "n/a"
        lines.append(
            f"| {a['symbol']} | {fmt_price(a['last'])} | {ch} | {a['trend']} | {a['rsi']:.1f} | "
            f"{fmt_price(a['ema20'])} | {fmt_price(a['ema50'])} | {fmt_price(a['atr'])} | "
            f"{_lvl(a['st']['sup'])} | {_lvl(a['st']['res'])} |"
        )
    return "\n".join(lines)


def levels_block(a: Optional[dict]) -> str:
    if not a:
        return ""
    return (
        f"Real levels ({a['symbol']}): trend {a['trend']}, RSI14 {a['rsi']:.1f}, "
        f"EMA20 {fmt_price(a['ema20'])}, EMA50 {fmt_price(a['ema50'])}, "
        f"support {_lvl(a['st']['sup'])}, resistance {_lvl(a['st']['res'])}.\n"
    )


# --------------------------------------------------------------------------
# Chart payload (what the frontend draws). Small by default, grows with the prompt.
# pts are {t: unix seconds, p: price}; ids start with "ai-" and source is "ai" so the
# frontend can replace them as a group on every new answer.
# --------------------------------------------------------------------------

def parse_extras(prompt: str) -> dict:
    """What the user explicitly asked to see."""
    p = prompt.lower()
    ex = {"ema": [], "sma": [], "rsi": False, "macd": False, "bb": False,
          "vwap": False, "vol": False, "levels": False, "liquidity": False, "fib": False}

    def periods(kind: str, default: list[int]) -> list[int]:
        nums: list[int] = []
        for m in re.finditer(rf"\b{kind}[\s:\-]*((?:\d{{1,3}}[\s,/&]*)*)", p):
            nums += [int(n) for n in re.findall(r"\d{1,3}", m.group(1))]
        nums = sorted({n for n in nums if 2 <= n <= 400})[:3]
        return nums or default

    if re.search(r"\bema", p):
        ex["ema"] = periods("ema", [20, 50])
    if re.search(r"\bsma\b|moving average", p):
        ex["sma"] = periods("sma", [20])
    ex["rsi"] = bool(re.search(r"\brsi\b", p))
    ex["macd"] = bool(re.search(r"\bmacd\b", p))
    ex["bb"] = bool(re.search(r"\bbollinger|\bbb\b", p))
    ex["vwap"] = bool(re.search(r"\bvwap\b", p))
    ex["vol"] = bool(re.search(r"\bvolume\b", p))
    ex["levels"] = bool(re.search(r"\bsupport|\bresistance|\blevels?\b|\bs/r\b", p))
    ex["liquidity"] = bool(re.search(r"\bliquidity\b", p))
    ex["fib"] = bool(re.search(r"\bfib", p))
    return ex


def plan_overlays(intent: str, prompt: str) -> tuple[dict, int]:
    """Returns (what to draw, how many S/R levels per side)."""
    ex = parse_extras(prompt)
    asked = any([ex["ema"], ex["sma"], ex["rsi"], ex["macd"], ex["bb"], ex["vwap"], ex["vol"],
                 ex["levels"], ex["liquidity"], ex["fib"]])
    complex_ = bool(COMPLEX_RE.search(prompt)) or len(prompt) > 160

    if intent in ("trade", "research"):
        ex["levels"] = True
        if not ex["ema"]:
            ex["ema"] = [20, 50]
        if complex_:
            ex["rsi"] = True
            if intent == "trade":
                ex["liquidity"] = True
            else:
                ex["fib"] = True
    elif intent == "chart" and not asked:
        ex["levels"] = True
        ex["ema"] = [20, 50]

    n_levels = 2 if (intent == "research" or complex_ or parse_extras(prompt)["levels"]) else 1
    return ex, n_levels


def _drawing(id_: str, type_: str, pts: list[tuple[int, float]], color: str, text: Optional[str] = None, width: int = 1) -> dict:
    d = {
        "id": f"ai-{id_}",
        "type": type_,
        "pts": [{"t": int(t), "p": round_price(p)} for t, p in pts],
        "color": color,
        "width": width,
        "source": "ai",
    }
    if text:
        d["text"] = text
    return d


def build_chart(a: dict, tf: str, live: float, plan: dict, n_levels: int) -> dict:
    st = structure(a, live)
    t = a["t"]
    last_t = t[-1]
    end_t = last_t + TF_SECS.get(tf, 900) * FUTURE_BARS
    band = 0.15 * a["atr"]
    drawings: list[dict] = []

    if plan["levels"]:
        for i, g in enumerate(st["res"][:n_levels]):
            touches = f" ({g['n']} touches)" if g["n"] >= 2 else ""
            drawings.append(_drawing(f"res{i}", "hline", [(last_t, g["price"])], RED,
                                     f"Resistance {fmt_price(g['price'])}{touches}"))
        for i, g in enumerate(st["sup"][:n_levels]):
            touches = f" ({g['n']} touches)" if g["n"] >= 2 else ""
            drawings.append(_drawing(f"sup{i}", "hline", [(last_t, g["price"])], GREEN,
                                     f"Support {fmt_price(g['price'])}{touches}"))

    if plan["liquidity"]:
        for key, name in (("res", "Buy-side liquidity"), ("sup", "Sell-side liquidity")):
            pool = [g for g in st[key] if g["n"] >= 2]
            if pool:
                g = pool[0]
                drawings.append(_drawing(f"liq-{key}", "liquidity",
                                         [(t[g["first"]], g["price"] + band), (end_t, g["price"] - band)],
                                         ORANGE, name, 2))

    if plan["fib"] and st["fib"]:
        (i0, p0), (i1, p1) = st["fib"]
        drawings.append(_drawing("fib", "fib", [(t[i0], p0), (t[i1], p1)], GOLD, "Fib retracement"))

    return {
        "version": 1,
        "symbol": a["symbol"],
        "replace_source": "ai",
        "indicators": {
            "ema": plan["ema"], "sma": plan["sma"], "rsi": plan["rsi"], "macd": plan["macd"],
            "bb": plan["bb"], "vwap": plan["vwap"], "vol": plan["vol"],
        },
        "drawings": drawings,
    }


def describe_plan(plan: dict, n_levels: int) -> str:
    parts = []
    if plan["levels"]:
        parts.append("support and resistance levels")
    if plan["ema"]:
        parts.append("EMA " + "/".join(map(str, plan["ema"])))
    if plan["sma"]:
        parts.append("SMA " + "/".join(map(str, plan["sma"])))
    for key, name in (("rsi", "RSI"), ("macd", "MACD"), ("bb", "Bollinger Bands"), ("vwap", "VWAP"), ("vol", "volume")):
        if plan[key]:
            parts.append(name)
    if plan["liquidity"]:
        parts.append("liquidity zones")
    if plan["fib"]:
        parts.append("a fib retracement")
    return ", ".join(parts) if parts else "the key levels"


# --------------------------------------------------------------------------
# Intent routing
# --------------------------------------------------------------------------

async def classify(prompt: str, history: list[dict]) -> tuple[str, Optional[str]]:
    try:
        r = await openai_client.chat.completions.create(
            model=MODEL_FAST,
            response_format={"type": "json_object"},
            max_tokens=60,
            temperature=0,
            messages=[
                {"role": "system", "content": CLASSIFIER_PROMPT},
                *history[-4:],
                {"role": "user", "content": prompt},
            ],
        )
        data = json.loads(r.choices[0].message.content)
        intent = data.get("intent")
        if intent not in CREDIT_COST:
            intent = "chat"
        return intent, data.get("symbol")
    except Exception as e:
        print(f"[classify] {e}")
        return "chat", None


async def valid_symbol(raw: Optional[str]) -> Optional[str]:
    """Return BASE/USDT only if it exists on Binance futures, else None."""
    if not raw:
        return None
    sym = normalize_symbol(raw)
    try:
        if not exchange.markets:
            await asyncio.wait_for(exchange.load_markets(), timeout=15)
        return sym if f"{sym}:USDT" in exchange.markets else None
    except Exception as e:
        print(f"[markets] {e}")
        return sym  # can't verify, trust the AI


async def route(prompt: str, history: list[dict]) -> tuple[str, Optional[str]]:
    """Returns (intent, named_symbol). Slash command skips the classifier for intent."""
    if AGENT_CMD_RE.search(prompt) and not QUESTION_RE.search(prompt):
        named = None
        if re.sub(AGENT_CMD_RE, "", prompt).strip():  # e.g. "/trade-agent solna"
            _, raw = await classify(prompt, history)
            named = await valid_symbol(raw)
        return "trade", named

    # "show me RSI and EMA 20", "add support and resistance": cheap chart-only request
    if CHART_VERB_RE.search(prompt) and EXTRA_RE.search(prompt) and not QUESTION_RE.search(prompt):
        _, raw = await classify(prompt, history)
        return "chart", await valid_symbol(raw)

    intent, raw = await classify(prompt, history)
    if intent == "chat":
        if CHART_VERB_RE.search(prompt) and EXTRA_RE.search(prompt):
            intent = "chart"
        elif ANALYSIS_RE.search(prompt) or EXTRA_RE.search(prompt):
            intent = "research"
    return intent, await valid_symbol(raw)


# --------------------------------------------------------------------------
# Streaming model call (Responses API)
# --------------------------------------------------------------------------

async def stream_model(
    *,
    model: str,
    instructions: str,
    messages: list[dict],
    web_search: bool,
    max_tokens: int,
    max_searches: Optional[int] = None,
) -> AsyncIterator[dict]:
    kwargs: dict[str, Any] = dict(
        model=model,
        instructions=instructions,
        input=messages,
        stream=True,
        max_output_tokens=max_tokens,
    )
    if web_search:
        kwargs["tools"] = [WEB_SEARCH_TOOL]
        if max_searches:
            kwargs["max_tool_calls"] = max_searches

    stream = await openai_client.responses.create(**kwargs)

    async for ev in stream:
        t = ev.type

        if t == "response.output_text.delta":
            yield {"type": "token", "text": ev.delta}

        elif t in ("response.web_search_call.in_progress", "response.web_search_call.searching"):
            yield {"type": "status", "stage": "searching", "label": "Searching the web"}

        elif t == "response.output_item.done":
            item = ev.item
            if getattr(item, "type", None) == "web_search_call":
                action = getattr(item, "action", None)
                q = getattr(action, "query", None) if action else None
                if q:
                    yield {"type": "search", "query": q}

        elif t == "response.output_text.annotation.added":
            a = ev.annotation
            get = (lambda k: a.get(k)) if isinstance(a, dict) else (lambda k: getattr(a, k, None))
            if get("type") == "url_citation" and get("url"):
                url = clean_url(get("url"))
                yield {
                    "type": "source",
                    "url": url,
                    "title": get("title") or urlparse(url).netloc,
                    "domain": urlparse(url).netloc.replace("www.", ""),
                }

        elif t in ("response.failed", "error"):
            msg = getattr(ev, "message", None) or "Model request failed"
            raise RuntimeError(msg)


# --------------------------------------------------------------------------
# Trade building (ATR + structure + timeframe + prompt R:R aware)
# --------------------------------------------------------------------------

async def extract_setup(report: str, analyses: list[dict], fallback_symbol: str) -> TradeSetup:
    cands = "\n".join(f"- {a['symbol']}: {fmt_price(a['last'])}" for a in analyses) or f"- {fallback_symbol}"
    completion = await openai_client.beta.chat.completions.parse(
        model=MODEL_FAST,
        temperature=0,
        messages=[
            {"role": "system", "content": EXTRACT_SYSTEM.format(candidates=cands)},
            {"role": "user", "content": report},
        ],
        response_format=TradeSetup,
    )
    return completion.choices[0].message.parsed


def build_trade(setup: TradeSetup, live: float, tf: str, chosen: Optional[dict], prefs: dict) -> dict:
    """Entry = live price. SL snapped to ATR + structure bounds; TP honours structure & R:R."""
    is_buy = setup.side.strip().upper() != "SELL"
    side = "BUY" if is_buy else "SELL"
    atr = (chosen or {}).get("atr")
    st = structure(chosen, live) if chosen else {"sup": [], "res": []}

    # Tight, realistic SL bounds for the timeframe & ATR
    min_risk = max(live * MIN_SL_PCT, (0.7 * atr) if atr else 0.0)
    pct_cap = live * MAX_SL_PCT.get(tf, 0.025)
    atr_cap = (prefs["max_atr"] * atr) if atr else live * DEFAULT_SL_PCT.get(tf, 0.01)
    max_risk = max(min_risk * 1.2, min(pct_cap, atr_cap))

    # 1. Start from AI's SL if it's within realistic ATR bounds
    ai_risk = (live - setup.stop_loss) if is_buy else (setup.stop_loss - live)
    if min_risk <= ai_risk <= max_risk:
        risk = ai_risk
    else:
        # 2. Otherwise snap just beyond nearest real support (BUY) / resistance (SELL) inside bounds
        snapped = None
        buf = 0.15 * atr if atr else live * 0.0005
        for lv in (st["sup"] if is_buy else st["res"]):
            cand = (live - (lv["price"] - buf)) if is_buy else ((lv["price"] + buf) - live)
            if min_risk <= cand <= max_risk:
                snapped = cand
                break
        if snapped is not None:
            risk = snapped
        else:
            fallback = (1.3 * atr) if atr else live * DEFAULT_SL_PCT.get(tf, 0.008)
            risk = max(min_risk, min(fallback, max_risk))

    sl = live - risk if is_buy else live + risk

    # 3. Compute TP: honour explicit prompt R:R, else keep AI/structure TP if sensible, else target R:R
    target_rr = prefs["target_rr"]
    if prefs["explicit_rr"]:
        reward = target_rr * risk
    else:
        ai_reward = (setup.take_profit - live) if is_buy else (live - setup.take_profit)
        ai_rr = ai_reward / risk if risk > 0 else 0.0
        min_rr, max_rr = max(1.2, target_rr * 0.65), min(3.5, target_rr * 1.4)
        if min_rr <= ai_rr <= max_rr:
            reward = ai_reward
        else:
            # Check if an opposing structure level sits cleanly in [min_rr * risk, max_rr * risk]
            opp_reward = None
            for lv in (st["res"] if is_buy else st["sup"]):
                cand = (lv["price"] - live) if is_buy else (live - lv["price"])
                if min_rr * risk <= cand <= max_rr * risk:
                    opp_reward = cand
                    break
            reward = opp_reward if opp_reward is not None else target_rr * risk

    tp = live + reward if is_buy else live - reward

    max_lev = max(1, int(0.8 / (risk / live)))  # liquidation stays beyond the stop
    leverage = max(1, min(125, int(setup.leverage), max_lev))

    return {
        "symbol": normalize_symbol(setup.symbol),
        "side": side,
        "leverage": leverage,
        "entry_price": round_price(live),
        "take_profit": round_price(tp),
        "stop_loss": round_price(sl),
        "confidence": max(0, min(100, int(setup.confidence))),
        "research_summary": setup.research_summary.strip(),
    }


# --------------------------------------------------------------------------
# Orchestrator
# --------------------------------------------------------------------------

async def run_chat(
    *,
    intent: str,
    named: Optional[str],
    prompt: str,
    history: list[dict],
    default_symbol: str,
    tf: str,
    current_price: Optional[float],
) -> AsyncIterator[dict]:
    """Yields events. 'token' events carry the final assistant text."""
    price_part = f", live price {current_price}" if current_price else ""
    messages = [*history, {"role": "user", "content": prompt}]
    named_symbol = normalize_symbol(named) if named else None

    # ---- price: no LLM ----------------------------------------------------
    if intent == "price":
        sym = named_symbol or default_symbol
        t = await get_ticker(sym)
        last, change = (t or {}).get("last"), (t or {}).get("percentage")
        if not last and sym == default_symbol and current_price:
            last = current_price
        if last:
            text = f"**{sym}** is trading at **${fmt_price(float(last))}**"
            text += f" ({change:+.2f}% in 24h)." if change is not None else "."
        else:
            text = f"Sorry, I couldn't fetch the live price for {sym} right now."
        yield {"type": "token", "text": text}
        yield {"type": "done", "intent": "price", "wants_to_trade": False, "trade_data": None}
        return

    # ---- chart: "show RSI / EMA / levels", no LLM text ---------------------
    if intent == "chart":
        sym = named_symbol or default_symbol
        a = await analyse_symbol(sym, tf)
        if not a:
            yield {"type": "token", "text": f"Sorry, I couldn't load chart data for {sym} right now."}
        else:
            plan, n_levels = plan_overlays("chart", prompt)
            yield {"type": "token", "text": f"Added {describe_plan(plan, n_levels)} on **{sym}** ({tf})."}
            yield {"type": "chart", "chart": build_chart(a, tf, float(a["last"]), plan, n_levels)}
        yield {"type": "done", "intent": "chart", "wants_to_trade": False, "trade_data": None}
        return

    # ---- chat: cheap model, no search -------------------------------------
    if intent == "chat":
        async for ev in stream_model(
            model=MODEL_FAST,
            instructions=CHAT_SYSTEM.format(symbol=default_symbol, tf=tf, price_part=price_part),
            messages=messages,
            web_search=False,
            max_tokens=800,
        ):
            yield ev
        yield {"type": "done", "intent": "chat", "wants_to_trade": False, "trade_data": None}
        return

    # ---- research: web search (+ chart when it is about a coin / analysis) --
    if intent == "research":
        yield {"type": "status", "stage": "searching", "label": "Researching"}
        sym = named_symbol or default_symbol
        pp = price_part
        if named_symbol and named_symbol != default_symbol:
            t = await get_ticker(named_symbol)
            pp = f", live price of {named_symbol} is {t['last']}" if t and t.get("last") else ""

        wants_chart = bool(named_symbol) or bool(ANALYSIS_RE.search(prompt)) or bool(EXTRA_RE.search(prompt))
        a_task = asyncio.create_task(analyse_symbol(sym, tf)) if wants_chart else None
        try:
            a = await a_task if a_task else None
            async for ev in stream_model(
                model=MODEL_SEARCH,
                instructions=RESEARCH_SYSTEM.format(
                    symbol=sym, tf=tf, price_part=pp, levels_block=levels_block(a)
                ),
                messages=messages,
                web_search=True,
                max_tokens=1200,
                max_searches=MAX_SEARCHES["research"],
            ):
                yield ev
        finally:
            if a_task and not a_task.done():
                a_task.cancel()

        if a:
            plan, n_levels = plan_overlays("research", prompt)
            yield {"type": "chart", "chart": build_chart(a, tf, float(a["last"]), plan, n_levels)}
        yield {"type": "done", "intent": "research", "wants_to_trade": False, "trade_data": None}
        return

    # ---- trade agent ------------------------------------------------------
    yield {"type": "status", "stage": "scanning", "label": "Scanning the market"}
    analyses = await scan_market(named_symbol, default_symbol, tf)
    prefs = parse_trade_prefs(prompt, tf)

    yield {"type": "status", "stage": "searching", "label": "Researching"}
    instructions = AGENT_SYSTEM.format(
        tf=tf,
        style_note=prefs["style"],
        target_rr=prefs["target_rr"],
        max_atr=prefs["max_atr"],
        market_block=market_block(analyses, tf),
    )

    report_parts: list[str] = []
    analysing_sent = False
    async for ev in stream_model(
        model=MODEL_AGENT,
        instructions=instructions,
        messages=messages,
        web_search=True,
        max_tokens=1800,
        max_searches=MAX_SEARCHES["trade"],
    ):
        if ev["type"] == "token":
            if not analysing_sent:
                analysing_sent = True
                yield {"type": "status", "stage": "analysing", "label": "Analysing"}
            report_parts.append(ev["text"])
        yield ev

    report = "".join(report_parts).strip()
    trade_data = None

    if report:
        yield {"type": "status", "stage": "risk", "label": "Building trade setup"}
        try:
            fallback = named_symbol or default_symbol
            setup = await extract_setup(report, analyses, fallback)
            symbol = normalize_symbol(setup.symbol, fallback)
            by_symbol = {a["symbol"]: a for a in analyses}
            if by_symbol and symbol not in by_symbol:
                symbol = next(iter(by_symbol))
            setup.symbol = symbol

            t = await get_ticker(symbol)
            chosen = by_symbol.get(symbol)
            live = (t or {}).get("last") or (chosen or {}).get("last") or (
                current_price if symbol == default_symbol else None
            )

            if live:
                if chosen is None:
                    chosen = await analyse_symbol(symbol, tf)
                trade_data = build_trade(setup, float(live), tf, chosen, prefs)

                if chosen:
                    plan, n_levels = plan_overlays("trade", prompt)
                    yield {"type": "chart", "chart": build_chart(chosen, tf, float(live), plan, n_levels)}

                yield {"type": "trade", "trade_data": trade_data}
            else:
                yield {"type": "error", "message": "Couldn't fetch a live price to build the trade."}
        except Exception as e:
            print(f"[trade] extraction failed: {e}")
            yield {"type": "error", "message": "Couldn't build the trade setup. Try again."}

    yield {
        "type": "done",
        "intent": "trade",
        "wants_to_trade": trade_data is not None,
        "trade_data": trade_data,
    }


# --------------------------------------------------------------------------
# Endpoints
# --------------------------------------------------------------------------

@router.post("/api/chat")
async def chat(
    email: str = Form(...),
    prompt: str = Form(...),
    price: str = Form(None),
    timeframe: str = Form(None),
    model: str = Form(None),   # accepted for frontend compatibility; routing picks the model
    symbol: str = Form(None),
):
    prompt = prompt.strip()[:MAX_PROMPT_CHARS]
    if not prompt:
        raise HTTPException(status_code=400, detail="Empty prompt")

    user = await db(users_collection.find_one, {"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    history = user.get("history", [])
    context = sanitize_history(history)

    # decide request type first, then charge the matching number of credits
    intent, named = await route(prompt, context)
    cost = CREDIT_COST[intent]

    reserved = await db(
        users_collection.find_one_and_update,
        {"email": email, "credits": {"$gte": cost}},
        {"$inc": {"credits": -cost}},
    )
    if not reserved:
        raise HTTPException(status_code=403, detail="Credits exhausted")

    default_symbol = normalize_symbol(symbol)
    tf = (timeframe or "15m").strip()
    try:
        current_price = float(price) if price not in (None, "", "null") else None
    except ValueError:
        current_price = None

    async def event_stream() -> AsyncIterator[str]:
        text_parts: list[str] = []
        failed = False
        try:
            async for ev in run_chat(
                intent=intent,
                named=named,
                prompt=prompt,
                history=context,
                default_symbol=default_symbol,
                tf=tf,
                current_price=current_price,
            ):
                if ev["type"] == "token":
                    text_parts.append(ev["text"])
                yield sse(ev)
        except asyncio.CancelledError:
            failed = not text_parts
            raise
        except Exception as e:
            failed = True
            print(f"[chat] {e}")
            yield sse({"type": "error", "message": "Something went wrong. Please try again."})
            yield sse({"type": "done", "intent": "error", "wants_to_trade": False, "trade_data": None})
        finally:
            answer = "".join(text_parts).strip()
            if answer:
                new_history = [
                    *history,
                    {"role": "user", "content": prompt},
                    {"role": "assistant", "content": answer[:HISTORY_CONTENT_CAP]},
                ][-HISTORY_LIMIT:]
                await asyncio.shield(
                    db(users_collection.update_one, {"email": email}, {"$set": {"history": new_history}})
                )
            elif failed:
                await asyncio.shield(
                    db(users_collection.update_one, {"email": email}, {"$inc": {"credits": cost}})
                )

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )