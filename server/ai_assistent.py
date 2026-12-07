import asyncio
from collections import defaultdict
import logging
import os
import re
import time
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

# ----------------------------------------------------------------------------
# Logging (shows in: docker logs -f --tail 100 <container>)
# ----------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)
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


async def _run_step(coro, step_name: str, timeout: float = ASYNC_STEP_TIMEOUT_SEC):
    """Runs an async exchange step with a hard timeout so requests never hang."""
    try:
        return await asyncio.wait_for(coro, timeout=timeout)
    except asyncio.TimeoutError:
        raise TimeoutError(f"Timed out during '{step_name}' after {timeout:.0f}s.")


def _build_exchange(api_key: str | None = None, secret: str | None = None) -> ccxt.binance:
    """Creates a CCXT Binance USDT-M futures async client with safe timeouts."""
    config = {
        "enableRateLimit": True,
        "timeout": REQUEST_TIMEOUT_MS,
        "options": {
            "defaultType": "future",
            "adjustForTimeDifference": True,
        },
    }
    if api_key and secret:
        config["apiKey"] = api_key
        config["secret"] = secret
    return ccxt.binance(config)


async def get_live_price(symbol: str):
    """Fetches real-time price from Binance using CCXT (public client)."""
    pub = _build_exchange()
    try:
        ticker = await _run_step(pub.fetch_ticker(to_futures_symbol(symbol)), "fetch_ticker", timeout=10.0)
        return ticker.get("last")
    except Exception as e:
        log.error("CCXT error fetching price for %s: %s", symbol, e)
        return None
    finally:
        await pub.close()


# ----------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------
BINANCE_ERRORS = {
    "-1021": "Server clock is out of sync with Binance. Sync the server time (NTP).",
    "-1121": "Invalid symbol.",
    "-2014": "API key format is invalid. Reconnect your Binance keys.",
    "-2015": "API key rejected. Enable Futures trading on the key and whitelist your server IP.",
    "-2019": "Not enough USDT in your Futures wallet for the margin.",
    "-2021": "TP/SL would trigger immediately. Check they are on the correct side of the price.",
    "-2027": "Position too large for this leverage. Lower the leverage or amount.",
    "-4028": "This leverage is not valid for this coin.",
    "-4061": "Your account is in Hedge Mode. Switch to One-way Mode on Binance.",
    "-4120": "TP/SL must use the Algo Order API.",
    "-4164": "Order value is below this coin's minimum. Increase amount or leverage.",
    "-4131": "Counterparty price too far from market. Try again.",
}


def explain_binance_error(e: Exception) -> str:
    """Turns a raw ccxt/Binance error into a readable message."""
    raw = str(e)
    m = re.search(r'"code"\s*:\s*(-?\d+)', raw)
    code = m.group(1) if m else None
    if code and code in BINANCE_ERRORS:
        return f"{BINANCE_ERRORS[code]} (Binance {code})"
    if code:
        msg = re.search(r'"msg"\s*:\s*"([^"]+)"', raw)
        return f"{msg.group(1) if msg else raw} (Binance {code})"
    return raw


def to_futures_symbol(symbol: str) -> str:
    """BTC/USDT -> BTC/USDT:USDT (ccxt linear futures format)."""
    s = symbol.strip().upper().replace("-", "/")
    if ":" in s:
        return s
    if "/" not in s:
        if s.endswith("USDT"):
            s = f"{s[:-4]}/USDT"
        else:
            raise ValueError(f"Invalid symbol: {symbol}")
    return f"{s}:{s.split('/')[1]}"


async def get_user_client(email: str) -> ccxt.binance:
    """Builds an authenticated Binance futures client for a user without blocking the event loop."""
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


async def place_algo_exit(
    client: ccxt.binance,
    binance_symbol: str,
    side: str,
    order_type: str,
    trigger_price: str,
):
    """
    Places TP / SL through Binance's Algo Order API.
    closePosition='true' closes the full position without needing a quantity.
    """
    res = await _run_step(
        client.fapiPrivatePostAlgoOrder({
            "algoType": "CONDITIONAL",
            "symbol": binance_symbol,
            "side": side.upper(),
            "type": order_type,
            "triggerPrice": str(trigger_price),
            "closePosition": "true",
            "workingType": "MARK_PRICE",
        }),
        f"place_algo_exit:{order_type}",
    )
    algo_id = res.get("algoId") if isinstance(res, dict) else None
    if not algo_id:
        raise RuntimeError(f"Algo order returned no id: {res}")
    return algo_id


async def cancel_algo_orders(client: ccxt.binance, binance_symbol: str, only_ids=None) -> int:
    """Cancels open algo (TP/SL) orders for a symbol. Never raises."""
    cancelled = 0
    try:
        if only_ids is not None:
            ids = list(only_ids)
        else:
            resp = await _run_step(
                client.fapiPrivateGetOpenAlgoOrders({"symbol": binance_symbol}),
                "get_open_algo_orders",
                timeout=10.0,
            )
            orders = resp if isinstance(resp, list) else (resp or {}).get("orders", [])
            ids = [o.get("algoId") for o in orders if o.get("algoId")]

        for algo_id in ids:
            try:
                await _run_step(
                    client.fapiPrivateDeleteAlgoOrder({"algoId": algo_id}),
                    f"cancel_algo_order:{algo_id}",
                    timeout=10.0,
                )
                cancelled += 1
                log.info("[algo] cancelled algoId=%s", algo_id)
            except Exception as e:
                log.warning("[algo] could not cancel %s: %s", algo_id, e)
    except Exception as e:
        log.warning("[algo] cancel lookup failed: %s", e)
    return cancelled


# Per-user locks prevent duplicate simultaneous trades per account
_user_locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)


# ----------------------------------------------------------------------------
# Routes
# ----------------------------------------------------------------------------
@router.post("/api/clear-memory")
async def clear_memory(email: str = Form(...)):
    user = await asyncio.to_thread(users_collection.find_one, {"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    await asyncio.to_thread(
        users_collection.update_one,
        {"email": email},
        {"$set": {"history": []}},
    )
    return {"status": "success", "message": "Memory cleared."}


async def _get_actual_entry_price(
    client: ccxt.binance,
    formatted_symbol: str,
    main_order: dict,
    fallback_price: float,
) -> float:
    """Returns the real fill/position entry price from Binance when available."""
    for field in ("average", "price"):
        val = main_order.get(field)
        if val is not None and float(val) > 0:
            return float(val)

    # Brief pause so Binance updates the position entry price
    await asyncio.sleep(0.4)
    try:
        positions = await _run_step(
            client.fetch_positions([formatted_symbol]),
            "fetch_positions_entry_price",
            timeout=10.0,
        )
        for pos in positions or []:
            info = pos.get("info") or {}
            pos_amt = float(pos.get("contracts") or info.get("positionAmt") or 0)
            entry = pos.get("entryPrice") or info.get("entryPrice")
            if abs(pos_amt) > 0 and entry is not None and float(entry) > 0:
                return float(entry)
    except Exception as e:
        log.warning("[execute-trade] could not fetch exact entryPrice from position: %s", e)

    return float(fallback_price)


@router.post("/api/execute-trade")
async def execute_trade(
    email: str = Form(...),
    symbol: str = Form(...),
    side: str = Form(...),
    leverage: int = Form(...),
    amount: float = Form(...),
    tp: float = Form(...),
    sl: float = Form(...),
):
    t0 = time.time()
    log.info(
        "[execute-trade] START email=%s symbol=%s side=%s lev=%s amount=%s tp=%s sl=%s",
        email, symbol, side, leverage, amount, tp, sl,
    )

    lock = _user_locks[email]
    if lock.locked():
        raise HTTPException(status_code=429, detail="A trade is already being processed. Please wait.")

    async with lock:
        client = None
        try:
            client = await get_user_client(email)

            if amount <= 0:
                raise ValueError("Amount must be greater than 0.")
            if not 1 <= leverage <= 125:
                raise ValueError("Leverage must be between 1 and 125.")
            if side.upper() not in ("BUY", "SELL"):
                raise ValueError("Side must be BUY or SELL.")
            if tp <= 0 or sl <= 0:
                raise ValueError("Take profit and stop loss must be greater than 0.")

            await _run_step(client.load_markets(), "load_markets")

            formatted_symbol = to_futures_symbol(symbol)
            if formatted_symbol not in client.markets:
                raise ValueError(f"{formatted_symbol} is not a Binance USDT-M futures market.")

            market = client.market(formatted_symbol)
            binance_symbol = market["id"]
            is_buy = side.upper() == "BUY"
            order_side = "buy" if is_buy else "sell"
            exit_side = "sell" if is_buy else "buy"

            ticker = await _run_step(client.fetch_ticker(formatted_symbol), "fetch_ticker")
            price = ticker.get("last")
            if not price or price <= 0:
                raise ValueError("Could not fetch valid live price.")

            if is_buy and not (sl < price < tp):
                raise ValueError(f"For BUY: stop loss ({sl}) < price ({price}) < take profit ({tp}).")
            if not is_buy and not (tp < price < sl):
                raise ValueError(f"For SELL: take profit ({tp}) < price ({price}) < stop loss ({sl}).")

            raw_qty = (amount * leverage) / price
            quantity = float(client.amount_to_precision(formatted_symbol, raw_qty))
            limits = market.get("limits", {})
            min_qty = (limits.get("amount", {}) or {}).get("min") or 0
            min_cost = (limits.get("cost", {}) or {}).get("min") or 0
            notional = quantity * price

            log.info(
                "[execute-trade] %s price=%s raw_qty=%s qty=%s notional=%.2f min_qty=%s min_cost=%s",
                formatted_symbol, price, raw_qty, quantity, notional, min_qty, min_cost,
            )

            if quantity <= 0 or quantity < min_qty:
                raise ValueError(f"Quantity {quantity} is below minimum {min_qty}. Increase amount or leverage.")
            if notional < min_cost:
                raise ValueError(f"Order value ${notional:.2f} is below minimum ${min_cost:.2f}. Increase amount or leverage.")

            tp_price = client.price_to_precision(formatted_symbol, tp)
            sl_price = client.price_to_precision(formatted_symbol, sl)

            await _run_step(client.set_leverage(leverage, formatted_symbol), "set_leverage")
            log.info("[execute-trade] leverage set to %sx", leverage)

            main_order = await _run_step(
                client.create_market_order(formatted_symbol, order_side, quantity),
                "create_market_order",
            )
            fill_price = await _get_actual_entry_price(client, formatted_symbol, main_order, float(price))
            log.info(
                "[execute-trade] entry filled id=%s ticker_price=%s actual_entry=%s",
                main_order.get("id"), price, fill_price,
            )

            algo_ids = []
            try:
                algo_ids.append(
                    await place_algo_exit(client, binance_symbol, exit_side, "TAKE_PROFIT_MARKET", tp_price)
                )
                algo_ids.append(
                    await place_algo_exit(client, binance_symbol, exit_side, "STOP_MARKET", sl_price)
                )
                log.info("[execute-trade] TP/SL placed algoIds=%s", algo_ids)
            except Exception as exit_err:
                log.error("[execute-trade] TP/SL FAILED: %s\n%s", exit_err, traceback.format_exc())
                reason = explain_binance_error(exit_err)

                await cancel_algo_orders(client, binance_symbol, only_ids=algo_ids)
                try:
                    await _run_step(
                        client.create_market_order(
                            formatted_symbol, exit_side, quantity, params={"reduceOnly": True}
                        ),
                        "rollback_close_position",
                    )
                except Exception as close_err:
                    log.critical("[execute-trade] AUTO-CLOSE FAILED for %s: %s", formatted_symbol, close_err)
                    raise RuntimeError(
                        f"TP/SL failed ({reason}) AND auto-close failed. "
                        f"Close {formatted_symbol} manually on Binance."
                    )
                raise RuntimeError(f"TP/SL failed: {reason} Entry position was closed for safety.")

            elapsed = round(time.time() - t0, 2)
            log.info("[execute-trade] DONE in %.2fs", elapsed)
            return {
                "status": "success",
                "tickerPrice": float(price),
                "entryPrice": fill_price,
                "orderId": main_order.get("id"),
                "tpId": algo_ids[0],
                "slId": algo_ids[1],
                "elapsedSec": elapsed,
            }

        except HTTPException:
            raise
        except Exception as e:
            log.error("[execute-trade] ERROR: %s\n%s", e, traceback.format_exc())
            raise HTTPException(status_code=400, detail=explain_binance_error(e))
        finally:
            if client:
                try:
                    await asyncio.wait_for(client.close(), timeout=5.0)
                except Exception as close_err:
                    log.warning("[execute-trade] client.close() warning: %s", close_err)


@router.post("/api/close-position")
async def close_position(email: str = Form(...), symbol: str = Form(...)):
    log.info("[close-position] START email=%s symbol=%s", email, symbol)

    client = None
    try:
        client = await get_user_client(email)
        await _run_step(client.load_markets(), "load_markets")

        formatted_symbol = to_futures_symbol(symbol)
        if formatted_symbol not in client.markets:
            raise ValueError(f"{formatted_symbol} is not a Binance USDT-M futures market.")
        binance_symbol = client.market(formatted_symbol)["id"]

        balance = await _run_step(client.fetch_balance(), "fetch_balance")
        positions = (balance or {}).get("info", {}).get("positions", [])
        active_pos = next((p for p in positions if p.get("symbol") == binance_symbol), None)

        pos_amt = float(active_pos["positionAmt"]) if active_pos and active_pos.get("positionAmt") else 0.0
        if pos_amt == 0.0:
            log.info("[close-position] no active position for %s", formatted_symbol)
            return {"status": "error", "message": f"No active position found for {formatted_symbol}"}

        side = "sell" if pos_amt > 0 else "buy"
        abs_amount = abs(pos_amt)

        cancelled = await cancel_algo_orders(client, binance_symbol)
        log.info("[close-position] cancelled %s algo orders", cancelled)

        close_order = await _run_step(
            client.create_market_order(
                formatted_symbol, side, abs_amount, params={"reduceOnly": True}
            ),
            "close_position_market_order",
        )
        log.info(
            "[close-position] closed %s amount=%s orderId=%s",
            formatted_symbol, abs_amount, close_order.get("id"),
        )

        return {
            "status": "success",
            "message": f"Closed {formatted_symbol} position of {abs_amount}",
            "orderId": close_order.get("id"),
        }

    except HTTPException:
        raise
    except Exception as e:
        log.error("[close-position] ERROR: %s\n%s", e, traceback.format_exc())
        raise HTTPException(status_code=400, detail=explain_binance_error(e))
    finally:
        if client:
            try:
                await asyncio.wait_for(client.close(), timeout=5.0)
            except Exception as close_err:
                log.warning("[close-position] client.close() warning: %s", close_err)