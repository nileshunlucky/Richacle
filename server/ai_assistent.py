import os
import re
import json
import uuid
import time
import asyncio
import logging
import traceback
from datetime import datetime, timezone

from dotenv import load_dotenv

load_dotenv()  # must run BEFORE any os.getenv() below

import boto3
import ccxt.async_support as ccxt
from cryptography.fernet import Fernet
from fastapi import APIRouter, Form, HTTPException, File, UploadFile
from openai import OpenAI
from pydantic import BaseModel, Field

from db import users_collection

# ----------------------------------------------------------------------------
# Logging  (shows in: docker logs -f --tail 100 <container>)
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
fernet = Fernet(MASTER_KEY)

# Public (no keys) exchange, only used for prices by other parts of the app
exchange = ccxt.binance({"options": {"defaultType": "future"}})


class CryptoPrediction(BaseModel):
    symbol: str = Field(description="Trading pair in capital, e.g., 'BTC/USDT'.")
    side: str = Field(description="Prediction based on market condition: 'BUY' or 'SELL'.")
    leverage: int = Field(description="Leverage value between 1 and 125.")
    take_profit: float = Field(description="Target price calculated with 1:3 Risk-to-Reward.")
    stop_loss: float = Field(description="Stop loss price calculated to protect capital.")
    confidence: int = Field(description="Accuracy score between 0 and 100 representing prediction certainty.")
    research_summary: str = Field(description="Short 3-4 sentence research summary of the asset: current trend, key support/resistance, momentum, and why this setup was chosen.")


async def get_live_price(symbol: str):
    """Fetches real-time price from Binance using CCXT (public client)."""
    try:
        ticker = await exchange.fetch_ticker(symbol)
        return ticker["last"]
    except Exception as e:
        log.error("CCXT error fetching price for %s: %s", symbol, e)
        return None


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


def get_user_client(email: str) -> ccxt.binance:
    """Builds an authenticated Binance futures client for a user."""
    user = users_collection.find_one({"email": email})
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

    return ccxt.binance({
        "apiKey": api_key,
        "secret": secret,
        "enableRateLimit": True,
        "options": {
            "defaultType": "future",
            "adjustForTimeDifference": True,
        },
    })


async def place_algo_exit(client, binance_symbol: str, side: str, order_type: str, trigger_price: str):
    """
    Places TP / SL through Binance's Algo Order API
    (conditional orders no longer work on the normal order endpoint).
    closePosition=true closes the whole position, so no quantity is needed.
    """
    res = await client.fapiPrivatePostAlgoOrder({
        "algoType": "CONDITIONAL",
        "symbol": binance_symbol,
        "side": side.upper(),
        "type": order_type,
        "triggerPrice": trigger_price,
        "closePosition": "true",
        "workingType": "MARK_PRICE",
    })
    algo_id = res.get("algoId")
    if not algo_id:
        raise Exception(f"Algo order returned no id: {res}")
    return algo_id


async def cancel_algo_orders(client, binance_symbol: str, only_ids=None):
    """Cancels open algo (TP/SL) orders for a symbol. Never raises."""
    cancelled = 0
    try:
        if only_ids:
            ids = list(only_ids)
        else:
            resp = await client.fapiPrivateGetOpenAlgoOrders({"symbol": binance_symbol})
            orders = resp if isinstance(resp, list) else resp.get("orders", [])
            ids = [o.get("algoId") for o in orders if o.get("algoId")]

        for algo_id in ids:
            try:
                await client.fapiPrivateDeleteAlgoOrder({"algoId": algo_id})
                cancelled += 1
                log.info("[algo] cancelled algoId=%s", algo_id)
            except Exception as e:
                log.warning("[algo] could not cancel %s: %s", algo_id, e)
    except Exception as e:
        log.warning("[algo] cancel lookup failed: %s", e)
    return cancelled


# Stops double-clicks from opening several positions at once
_trades_in_flight: set = set()


# ----------------------------------------------------------------------------
# Routes
# ----------------------------------------------------------------------------
@router.post("/api/clear-memory")
async def clear_memory(email: str = Form(...)):
    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    users_collection.update_one({"email": email}, {"$set": {"history": []}})
    return {"status": "success", "message": "Memory cleared."}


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
    log.info("[execute-trade] START email=%s symbol=%s side=%s lev=%s amount=%s tp=%s sl=%s",
             email, symbol, side, leverage, amount, tp, sl)

    if email in _trades_in_flight:
        raise HTTPException(status_code=429, detail="A trade is already being processed. Please wait.")
    _trades_in_flight.add(email)

    client = None
    try:
        client = get_user_client(email)

        # ---- basic input checks ----
        if amount <= 0:
            raise ValueError("Amount must be greater than 0.")
        if not 1 <= leverage <= 125:
            raise ValueError("Leverage must be between 1 and 125.")
        if side.upper() not in ("BUY", "SELL"):
            raise ValueError("Side must be BUY or SELL.")

        await client.load_markets()

        formatted_symbol = to_futures_symbol(symbol)
        if formatted_symbol not in client.markets:
            raise ValueError(f"{formatted_symbol} is not a Binance USDT-M futures market.")

        market = client.market(formatted_symbol)
        binance_symbol = market["id"]  # BTCUSDT
        is_buy = side.upper() == "BUY"
        order_side = "buy" if is_buy else "sell"
        exit_side = "sell" if is_buy else "buy"

        # ---- live price + TP/SL sanity ----
        ticker = await client.fetch_ticker(formatted_symbol)
        price = ticker.get("last")
        if not price:
            raise ValueError("Could not fetch live price.")

        if is_buy and not (sl < price < tp):
            raise ValueError(f"For BUY: stop loss < price ({price}) < take profit.")
        if not is_buy and not (tp < price < sl):
            raise ValueError(f"For SELL: take profit < price ({price}) < stop loss.")

        # ---- quantity + minimums ----
        raw_qty = (amount * leverage) / price
        quantity = float(client.amount_to_precision(formatted_symbol, raw_qty))
        limits = market.get("limits", {})
        min_qty = (limits.get("amount", {}) or {}).get("min") or 0
        min_cost = (limits.get("cost", {}) or {}).get("min") or 0
        notional = quantity * price

        log.info("[execute-trade] %s price=%s raw_qty=%s qty=%s notional=%.2f min_qty=%s min_cost=%s",
                 formatted_symbol, price, raw_qty, quantity, notional, min_qty, min_cost)

        if quantity <= 0 or quantity < min_qty:
            raise ValueError(f"Quantity {quantity} is below the minimum {min_qty}. Increase amount or leverage.")
        if notional < min_cost:
            raise ValueError(f"Order value ${notional:.2f} is below the minimum ${min_cost}. Increase amount or leverage.")

        tp_price = client.price_to_precision(formatted_symbol, tp)
        sl_price = client.price_to_precision(formatted_symbol, sl)

        # ---- leverage ----
        await client.set_leverage(leverage, formatted_symbol)
        log.info("[execute-trade] leverage set to %sx", leverage)

        # ---- entry ----
        main_order = await client.create_market_order(formatted_symbol, order_side, quantity)
        fill_price = main_order.get("average") or main_order.get("price") or price
        log.info("[execute-trade] entry filled id=%s price=%s", main_order.get("id"), fill_price)

        # ---- TP / SL (algo API) with rollback ----
        algo_ids = []
        try:
            algo_ids.append(await place_algo_exit(client, binance_symbol, exit_side, "TAKE_PROFIT_MARKET", tp_price))
            algo_ids.append(await place_algo_exit(client, binance_symbol, exit_side, "STOP_MARKET", sl_price))
            log.info("[execute-trade] TP/SL placed algoIds=%s", algo_ids)
        except Exception as exit_err:
            log.error("[execute-trade] TP/SL FAILED: %s\n%s", exit_err, traceback.format_exc())
            reason = explain_binance_error(exit_err)

            # remove any exit that was placed, then close the entry so the user is never unprotected
            await cancel_algo_orders(client, binance_symbol, only_ids=algo_ids)
            try:
                await client.create_market_order(
                    formatted_symbol, exit_side, quantity, params={"reduceOnly": True}
                )
            except Exception as close_err:
                log.critical("[execute-trade] AUTO-CLOSE FAILED for %s: %s", formatted_symbol, close_err)
                raise Exception(
                    f"TP/SL failed ({reason}) AND auto-close failed. "
                    f"CLOSE {formatted_symbol} MANUALLY on Binance."
                )
            raise Exception(f"TP/SL failed: {reason} The entry was closed again for safety.")

        log.info("[execute-trade] DONE in %.2fs", time.time() - t0)
        return {
            "status": "success",
            "entryPrice": fill_price,
            "orderId": main_order["id"],
            "tpId": algo_ids[0],
            "slId": algo_ids[1],
        }

    except HTTPException:
        raise
    except Exception as e:
        log.error("[execute-trade] ERROR: %s\n%s", e, traceback.format_exc())
        raise HTTPException(status_code=400, detail=explain_binance_error(e))
    finally:
        _trades_in_flight.discard(email)
        if client:
            await client.close()


@router.post("/api/close-position")
async def close_position(email: str = Form(...), symbol: str = Form(...)):
    log.info("[close-position] START email=%s symbol=%s", email, symbol)

    client = None
    try:
        client = get_user_client(email)
        await client.load_markets()

        formatted_symbol = to_futures_symbol(symbol)
        if formatted_symbol not in client.markets:
            raise ValueError(f"{formatted_symbol} is not a Binance USDT-M futures market.")
        binance_symbol = client.market(formatted_symbol)["id"]  # BTCUSDT

        # 1. Find the open position
        balance = await client.fetch_balance()
        positions = balance["info"]["positions"]
        active_pos = next((p for p in positions if p["symbol"] == binance_symbol), None)

        if not active_pos or float(active_pos["positionAmt"]) == 0:
            log.info("[close-position] no active position for %s", formatted_symbol)
            return {"status": "error", "message": f"No active position found for {formatted_symbol}"}

        pos_amount = float(active_pos["positionAmt"])
        side = "sell" if pos_amount > 0 else "buy"
        abs_amount = abs(pos_amount)

        # 2. Cancel TP/SL (algo orders)
        cancelled = await cancel_algo_orders(client, binance_symbol)
        log.info("[close-position] cancelled %s algo orders", cancelled)

        # 3. Close the position
        close_order = await client.create_market_order(
            formatted_symbol, side, abs_amount, params={"reduceOnly": True}
        )
        log.info("[close-position] closed %s amount=%s orderId=%s",
                 formatted_symbol, abs_amount, close_order.get("id"))

        return {
            "status": "success",
            "message": f"Closed {formatted_symbol} position of {abs_amount}",
            "orderId": close_order["id"],
        }

    except HTTPException:
        raise
    except Exception as e:
        log.error("[close-position] ERROR: %s\n%s", e, traceback.format_exc())
        raise HTTPException(status_code=400, detail=explain_binance_error(e))
    finally:
        if client:
            await client.close()