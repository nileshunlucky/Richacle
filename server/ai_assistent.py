import asyncio
from collections import defaultdict
from contextlib import asynccontextmanager
import logging
import os
import re
import traceback

from dotenv import load_dotenv

load_dotenv()  # must run BEFORE any os.getenv() below

import boto3
import ccxt.async_support as ccxt
from cryptography.fernet import Fernet
from fastapi import APIRouter, Form, HTTPException
from openai import OpenAI
from pydantic import BaseModel, Field

from db import users_collection

logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
log = logging.getLogger("trade")

# ----------------------------------------------------------------------------
# Clients / config
# ----------------------------------------------------------------------------
s3_client = boto3.client(
    "s3",
    aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"),
    aws_secret_access_key=os.getenv("AWS_SECRET_ACCESS_KEY"),
    region_name=os.getenv("AWS_REGION", "us-east-1"),
)
AWS_BUCKET_NAME = os.getenv("AWS_BUCKET_NAME")

router = APIRouter()
openai_client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))

MASTER_KEY = os.getenv("MASTER_KEY")
if not MASTER_KEY:
    raise RuntimeError("MASTER_KEY is not set in environment variables.")
fernet = Fernet(MASTER_KEY.encode() if isinstance(MASTER_KEY, str) else MASTER_KEY)

REQUEST_TIMEOUT_MS = 15000
ASYNC_STEP_TIMEOUT_SEC = 25.0

TP = "TAKE_PROFIT_MARKET"
SL = "STOP_MARKET"


class CryptoPrediction(BaseModel):
    symbol: str = Field(description="Trading pair in capital, e.g., 'BTC/USDT'.")
    side: str = Field(description="Prediction based on market condition: 'BUY' or 'SELL'.")
    leverage: int = Field(description="Leverage value between 1 and 125.")
    take_profit: float = Field(description="Target price calculated with 1:3 Risk-to-Reward.")
    stop_loss: float = Field(description="Stop loss price calculated to protect capital.")
    confidence: int = Field(description="Accuracy score between 0 and 100 representing prediction certainty.")
    research_summary: str = Field(
        description="Short 3-4 sentence research summary of the asset: current trend, key support/resistance, momentum, and why this setup was chosen."
    )


# ----------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------
BINANCE_ERRORS = {
    "-1021": "Server clock is out of sync with Binance. Sync the server time (NTP).",
    "-1121": "Invalid symbol.",
    "-2014": "API key format is invalid. Reconnect your Binance keys.",
    "-2015": "API key rejected. Enable Futures trading on the key and whitelist your server IP.",
    "-2019": "Not enough USDT in your Futures wallet for the margin.",
    "-2021": "TP/SL would trigger immediately. Check it is on the correct side of the price.",
    "-2027": "Position too large for this leverage. Lower the leverage or amount.",
    "-4028": "This leverage is not valid for this coin.",
    "-4061": "Your account is in Hedge Mode. Switch to One-way Mode on Binance.",
    "-4130": "A TP/SL of this type already exists. Modify or cancel it.",
    "-4164": "Order value is below this coin's minimum. Increase amount or leverage.",
    "-4131": "Counterparty price too far from market. Try again.",
}


def explain_binance_error(e: Exception) -> str:
    """Turns a raw ccxt/Binance error into a readable message."""
    raw = str(e)
    m = re.search(r'"code"\s*:\s*(-?\d+)', raw)
    if not m:
        return raw
    code = m.group(1)
    if code in BINANCE_ERRORS:
        return f"{BINANCE_ERRORS[code]} (Binance {code})"
    msg = re.search(r'"msg"\s*:\s*"([^"]+)"', raw)
    return f"{msg.group(1) if msg else raw} (Binance {code})"


async def _run_step(coro, step_name: str, timeout: float = ASYNC_STEP_TIMEOUT_SEC):
    """Runs an async exchange step with a hard timeout so requests never hang."""
    try:
        return await asyncio.wait_for(coro, timeout=timeout)
    except asyncio.TimeoutError:
        raise TimeoutError(f"Timed out during '{step_name}' after {timeout:.0f}s. Check Binance before retrying.")


def _build_exchange(api_key: str | None = None, secret: str | None = None) -> ccxt.binance:
    config = {
        "enableRateLimit": True,
        "timeout": REQUEST_TIMEOUT_MS,
        "options": {"defaultType": "future", "adjustForTimeDifference": True},
    }
    if api_key and secret:
        config["apiKey"] = api_key
        config["secret"] = secret
    return ccxt.binance(config)


def to_futures_symbol(symbol: str) -> str:
    """BTC/USDT -> BTC/USDT:USDT (ccxt linear futures format)."""
    s = symbol.strip().upper().replace("-", "/")
    if ":" in s:
        return s
    if "/" not in s:
        if not s.endswith("USDT"):
            raise ValueError(f"Invalid symbol: {symbol}")
        s = f"{s[:-4]}/USDT"
    return f"{s}:{s.split('/')[1]}"


async def get_live_price(symbol: str):
    """Real-time price from Binance (public client)."""
    pub = _build_exchange()
    try:
        ticker = await _run_step(pub.fetch_ticker(to_futures_symbol(symbol)), "fetch_ticker", timeout=10.0)
        return ticker.get("last")
    except Exception as e:
        log.error("CCXT error fetching price for %s: %s", symbol, e)
        return None
    finally:
        await pub.close()


async def get_user_client(email: str) -> ccxt.binance:
    """Authenticated Binance futures client for a user."""
    user = await asyncio.to_thread(users_collection.find_one, {"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    binance_data = user.get("binance", {}) or {}
    api_key = binance_data.get("apiKey")
    encrypted_secret = binance_data.get("apiSecret")
    if not api_key or not encrypted_secret:
        raise HTTPException(status_code=400, detail="Connect your Binance.")

    try:
        secret = fernet.decrypt(encrypted_secret.encode()).decode()
    except Exception:
        log.error("Failed to decrypt API secret for %s", email)
        raise HTTPException(status_code=500, detail="Failed to decrypt API secret.")

    return _build_exchange(api_key=api_key, secret=secret)


# One lock per user, so two actions never run on the same account at once
_user_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


@asynccontextmanager
async def trading_session(email: str, symbol: str, action: str):
    """Locks the user, opens the client, loads the market, maps errors, closes the client."""
    async with _user_locks[email]:
        client = None
        try:
            client = await get_user_client(email)
            await _run_step(client.load_markets(), "load_markets")
            formatted = to_futures_symbol(symbol)
            if formatted not in client.markets:
                raise ValueError(f"{formatted} is not a Binance USDT-M futures market.")
            yield client, formatted, client.market(formatted)["id"]
        except HTTPException:
            raise
        except Exception as e:
            log.error("[%s] %s %s ERROR: %s\n%s", action, email, symbol, e, traceback.format_exc())
            raise HTTPException(status_code=400, detail=explain_binance_error(e))
        finally:
            if client:
                try:
                    await asyncio.wait_for(client.close(), timeout=5.0)
                except Exception as close_err:
                    log.warning("[%s] client.close() warning: %s", action, close_err)


async def get_position(client, formatted: str) -> tuple[float, float]:
    """Returns (signed amount, entry price). Amount is positive for long, negative for short, 0 if flat."""
    positions = await _run_step(client.fetch_positions([formatted]), "fetch_positions", timeout=10.0)
    for pos in positions or []:
        info = pos.get("info") or {}
        amt = float(info.get("positionAmt") or 0)
        if amt != 0:
            return amt, float(pos.get("entryPrice") or info.get("entryPrice") or 0)
    return 0.0, 0.0


async def get_exit_orders(client, binance_symbol: str, order_type: str | None = None) -> list:
    """Open TP/SL (algo) orders for a symbol. order_type None returns both."""
    resp = await _run_step(
        client.fapiPrivateGetOpenAlgoOrders({"symbol": binance_symbol}),
        "get_open_algo_orders",
        timeout=10.0,
    )
    orders = resp if isinstance(resp, list) else (resp or {}).get("orders", [])
    wanted = (order_type,) if order_type else (TP, SL)
    return [o for o in orders if (o.get("orderType") or o.get("type")) in wanted]


async def cancel_orders(client, orders: list) -> int:
    for o in orders:
        await _run_step(
            client.fapiPrivateDeleteAlgoOrder({"algoId": o["algoId"]}),
            "cancel_algo_order",
            timeout=10.0,
        )
    return len(orders)


async def place_exit(client, binance_symbol: str, exit_side: str, order_type: str, trigger_price: str):
    """closePosition='true' closes the whole position, so no quantity is needed."""
    res = await _run_step(
        client.fapiPrivatePostAlgoOrder({
            "algoType": "CONDITIONAL",
            "symbol": binance_symbol,
            "side": exit_side,
            "type": order_type,
            "triggerPrice": trigger_price,
            "closePosition": "true",
            "workingType": "MARK_PRICE",
        }),
        f"place_exit:{order_type}",
    )
    algo_id = res.get("algoId") if isinstance(res, dict) else None
    if not algo_id:
        raise RuntimeError(f"Algo order returned no id: {res}")
    return algo_id


async def check_trigger(client, formatted: str, binance_symbol: str, order_type: str, price: float):
    """Validates a TP/SL price against the open position. Returns (exit_side, precise_price)."""
    amt, _ = await get_position(client, formatted)
    if amt == 0:
        raise ValueError("No open position. Open a trade first.")

    data = await _run_step(
        client.fapiPublicGetPremiumIndex({"symbol": binance_symbol}), "mark_price", timeout=10.0
    )
    mark = float(data["markPrice"])
    is_long = amt > 0
    # long TP and short SL sit above the price; long SL and short TP sit below it
    must_be_above = is_long == (order_type == TP)
    label = "Take profit" if order_type == TP else "Stop loss"

    if price <= 0 or (must_be_above and price <= mark) or (not must_be_above and price >= mark):
        where = "above" if must_be_above else "below"
        raise ValueError(f"{label} must be {where} the current price ({mark}).")

    return ("SELL" if is_long else "BUY"), client.price_to_precision(formatted, price)


# ----------------------------------------------------------------------------
# Shared TP / SL logic
# ----------------------------------------------------------------------------
async def create_exit(email: str, symbol: str, price: float, order_type: str):
    async with trading_session(email, symbol, f"create:{order_type}") as (client, formatted, bsym):
        exit_side, trigger = await check_trigger(client, formatted, bsym, order_type, price)
        if await get_exit_orders(client, bsym, order_type):
            raise ValueError("It already exists. Use modify.")
        order_id = await place_exit(client, bsym, exit_side, order_type, trigger)
        return {"status": "success", "orderId": order_id, "price": float(trigger)}


async def modify_exit(email: str, symbol: str, price: float, order_type: str):
    async with trading_session(email, symbol, f"modify:{order_type}") as (client, formatted, bsym):
        # validate BEFORE cancelling, so a bad drag never removes the old order
        exit_side, trigger = await check_trigger(client, formatted, bsym, order_type, price)
        old = await get_exit_orders(client, bsym, order_type)
        if not old:
            raise ValueError("Nothing to modify. Use create.")

        await cancel_orders(client, old)
        try:
            order_id = await place_exit(client, bsym, exit_side, order_type, trigger)
        except Exception as place_err:
            reason = explain_binance_error(place_err)
            try:
                await place_exit(client, bsym, exit_side, order_type, str(old[0]["triggerPrice"]))
            except Exception as restore_err:
                log.critical("[modify] RESTORE FAILED %s %s: %s", formatted, order_type, restore_err)
                raise RuntimeError(
                    f"Modify failed ({reason}) and the old order could not be restored. "
                    f"Check {formatted} on Binance now."
                )
            raise RuntimeError(f"Modify failed: {reason} The old order was restored.")

        return {"status": "success", "orderId": order_id, "price": float(trigger)}


async def cancel_exit(email: str, symbol: str, order_type: str):
    async with trading_session(email, symbol, f"cancel:{order_type}") as (client, _, bsym):
        orders = await get_exit_orders(client, bsym, order_type)
        if not orders:
            raise HTTPException(status_code=404, detail="No open order to cancel.")
        return {"status": "success", "cancelled": await cancel_orders(client, orders)}


# ----------------------------------------------------------------------------
# 1. Entry open
# ----------------------------------------------------------------------------
@router.post("/api/entry/open")
async def entry_open(
    email: str = Form(...),
    symbol: str = Form(...),
    side: str = Form(...),
    leverage: int = Form(...),
    amount: float = Form(...),
):
    # reject a double click instead of queueing a second market order
    if _user_locks[email].locked():
        raise HTTPException(status_code=429, detail="Another action is in progress. Please wait.")

    async with trading_session(email, symbol, "entry:open") as (client, formatted, bsym):
        side = side.upper()
        if side not in ("BUY", "SELL"):
            raise ValueError("Side must be BUY or SELL.")
        if amount <= 0:
            raise ValueError("Amount must be greater than 0.")
        if not 1 <= leverage <= 125:
            raise ValueError("Leverage must be between 1 and 125.")

        amt, _ = await get_position(client, formatted)
        if amt != 0:
            raise ValueError("You already have an open position on this coin. Close it first.")

        ticker = await _run_step(client.fetch_ticker(formatted), "fetch_ticker")
        price = ticker.get("last")
        if not price or price <= 0:
            raise ValueError("Could not fetch valid live price.")

        quantity = float(client.amount_to_precision(formatted, amount * leverage / price))
        limits = client.market(formatted).get("limits", {})
        min_qty = (limits.get("amount") or {}).get("min") or 0
        min_cost = (limits.get("cost") or {}).get("min") or 0
        if quantity <= 0 or quantity < min_qty:
            raise ValueError(f"Quantity {quantity} is below minimum {min_qty}. Increase amount or leverage.")
        if quantity * price < min_cost:
            raise ValueError(f"Order value is below minimum ${min_cost:.2f}. Increase amount or leverage.")

        # remove TP/SL left over from an earlier trade, or they would act on this one
        await cancel_orders(client, await get_exit_orders(client, bsym))
        await _run_step(client.set_leverage(leverage, formatted), "set_leverage")
        order = await _run_step(
            client.create_market_order(formatted, side.lower(), quantity), "create_market_order"
        )

        entry_price = float(order.get("average") or 0)
        if entry_price <= 0:
            try:
                await asyncio.sleep(0.4)
                _, entry_price = await get_position(client, formatted)
            except Exception as e:
                log.warning("[entry:open] could not read entry price: %s", e)

        return {
            "status": "success",
            "orderId": order.get("id"),
            "entryPrice": entry_price or float(price),
            "quantity": quantity,
        }


# ----------------------------------------------------------------------------
# 2. Entry close
# ----------------------------------------------------------------------------
@router.post("/api/entry/close")
async def entry_close(email: str = Form(...), symbol: str = Form(...)):
    async with trading_session(email, symbol, "entry:close") as (client, formatted, bsym):
        amt, _ = await get_position(client, formatted)
        if amt == 0:
            # still clear any leftover TP/SL
            await cancel_orders(client, await get_exit_orders(client, bsym))
            raise HTTPException(status_code=404, detail=f"No open position for {formatted}.")

        # close first: if this fails, TP/SL are still protecting the position
        order = await _run_step(
            client.create_market_order(
                formatted, "sell" if amt > 0 else "buy", abs(amt), params={"reduceOnly": True}
            ),
            "close_position",
        )

        warning = None
        try:
            await cancel_orders(client, await get_exit_orders(client, bsym))
        except Exception as e:
            log.warning("[entry:close] TP/SL cleanup failed: %s", e)
            warning = "Position closed, but TP/SL could not be cancelled. Check Binance."

        return {"status": "success", "orderId": order.get("id"), "warning": warning}


# ----------------------------------------------------------------------------
# 3-5. Take profit
# ----------------------------------------------------------------------------
@router.post("/api/tp/create")
async def tp_create(email: str = Form(...), symbol: str = Form(...), price: float = Form(...)):
    return await create_exit(email, symbol, price, TP)


@router.post("/api/tp/modify")
async def tp_modify(email: str = Form(...), symbol: str = Form(...), price: float = Form(...)):
    return await modify_exit(email, symbol, price, TP)


@router.post("/api/tp/cancel")
async def tp_cancel(email: str = Form(...), symbol: str = Form(...)):
    return await cancel_exit(email, symbol, TP)


# ----------------------------------------------------------------------------
# 6-8. Stop loss
# ----------------------------------------------------------------------------
@router.post("/api/sl/create")
async def sl_create(email: str = Form(...), symbol: str = Form(...), price: float = Form(...)):
    return await create_exit(email, symbol, price, SL)


@router.post("/api/sl/modify")
async def sl_modify(email: str = Form(...), symbol: str = Form(...), price: float = Form(...)):
    return await modify_exit(email, symbol, price, SL)


@router.post("/api/sl/cancel")
async def sl_cancel(email: str = Form(...), symbol: str = Form(...)):
    return await cancel_exit(email, symbol, SL)