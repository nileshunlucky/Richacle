import json
import os
import re
import traceback
import uuid
from datetime import datetime, timezone

import boto3
import ccxt.async_support as ccxt
from cryptography.fernet import Fernet
from dotenv import load_dotenv
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from openai import OpenAI
from pydantic import BaseModel, Field

from db import users_collection

# Load .env BEFORE reading any environment variable
load_dotenv()

router = APIRouter()

# ---------------------------------------------------------------------------
# Clients / config
# ---------------------------------------------------------------------------
s3_client = boto3.client(
    "s3",
    aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"),
    aws_secret_access_key=os.getenv("AWS_SECRET_ACCESS_KEY"),
    region_name=os.getenv("AWS_REGION", "us-east-1"),
)
AWS_BUCKET_NAME = os.getenv("AWS_BUCKET_NAME")

openai_client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))

MASTER_KEY = os.getenv("MASTER_KEY")
if not MASTER_KEY:
    raise RuntimeError("MASTER_KEY is not set in the environment (.env)")
fernet = Fernet(MASTER_KEY)

FUTURES_OPTIONS = {
    "defaultType": "future",
    "defaultSubType": "linear",       # USD-M (USDT) perpetuals
    "adjustForTimeDifference": True,  # avoids -1021 timestamp errors
    "recvWindow": 10000,
}

# Public (no keys) Binance USD-M Futures client, used only for live prices
exchange = ccxt.binance({"enableRateLimit": True, "options": dict(FUTURES_OPTIONS)})


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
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


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def to_futures_symbol(symbol: str) -> str:
    """BTC/USDT or BTCUSDT -> BTC/USDT:USDT (Binance USD-M perpetual)."""
    s = symbol.upper().strip()
    if ":" in s:
        return s
    if "/" not in s:
        if s.endswith("USDT"):
            s = f"{s[:-4]}/USDT"
        else:
            raise ValueError(f"Unsupported symbol: {symbol}")
    return f"{s}:USDT"


def to_binance_symbol(formatted_symbol: str) -> str:
    """BTC/USDT:USDT -> BTCUSDT."""
    return formatted_symbol.split(":")[0].replace("/", "")


async def get_live_price(symbol: str):
    """Fetches the real-time futures price from Binance using CCXT."""
    try:
        ticker = await exchange.fetch_ticker(to_futures_symbol(symbol))
        return ticker["last"]
    except Exception as e:
        print(f"CCXT Error fetching price for {symbol}: {e}")
        return None


def get_user_client(email: str):
    """Load the user, decrypt the saved secret and return a private Binance Futures client.
    The caller MUST `await client.close()` when done."""
    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    binance_data = user.get("binance") or {}
    api_key = binance_data.get("apiKey")
    encrypted_secret = binance_data.get("apiSecret")

    if not api_key or not encrypted_secret:
        raise HTTPException(status_code=400, detail="Connect your Binance.")

    try:
        decrypted_secret = fernet.decrypt(encrypted_secret.encode()).decode()
    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Failed to decrypt API secret. Check MASTER_KEY or re-save your keys.",
        )

    return ccxt.binance({
        "apiKey": api_key,
        "secret": decrypted_secret,
        "enableRateLimit": True,
        "options": dict(FUTURES_OPTIONS),
    })


async def is_hedge_mode(client) -> bool:
    """True if the account uses Hedge Mode (separate LONG/SHORT positions)."""
    try:
        res = await client.fapiPrivateGetPositionSideDual()
        return str(res.get("dualSidePosition")).lower() == "true"
    except Exception as e:
        print(f"[hedge-mode] could not read position mode, assuming one-way: {e}")
        return False


def entry_params(hedge: bool, entry_side: str) -> dict:
    """Params for the entry order. entry_side is 'buy' or 'sell'."""
    if hedge:
        return {"positionSide": "LONG" if entry_side == "buy" else "SHORT"}
    return {}


def exit_params(hedge: bool, entry_side: str) -> dict:
    """Params for reduce-only exit orders (TP / SL / emergency close)."""
    if hedge:
        # reduceOnly is not allowed in Hedge Mode, positionSide does the job
        return {"positionSide": "LONG" if entry_side == "buy" else "SHORT"}
    return {"reduceOnly": True}


async def cancel_protective_orders(client, formatted_symbol: str):
    """Cancel leftover TP/SL (algo) orders and any other open orders for the symbol."""
    binance_symbol = to_binance_symbol(formatted_symbol)

    try:
        algo_response = await client.fapiPrivateGetOpenAlgoOrders({"symbol": binance_symbol})
        algo_orders = algo_response if isinstance(algo_response, list) else algo_response.get("orders", [])
        for order in algo_orders:
            algo_id = order.get("algoId")
            if algo_id:
                await client.fapiPrivateDeleteAlgoOrder({"algoId": algo_id})
                print(f"[cancel] cancelled algoId={algo_id}")
    except Exception as e:
        print(f"[cancel] algo cancel error: {e}")

    try:
        await client.cancel_all_orders(formatted_symbol)
    except Exception as e:
        print(f"[cancel] cancel_all_orders error: {e}")


async def emergency_close(client, formatted_symbol: str, entry_side: str, qty: float, hedge: bool) -> bool:
    """Close a just-opened position when TP/SL placement failed. Returns True if closed."""
    close_side = "sell" if entry_side == "buy" else "buy"
    try:
        await client.create_market_order(
            formatted_symbol, close_side, qty, params=exit_params(hedge, entry_side)
        )
        closed = True
    except Exception as e:
        print(f"[emergency-close] FAILED to close {formatted_symbol}: {e}")
        closed = False

    await cancel_protective_orders(client, formatted_symbol)
    return closed


def order_too_small(formatted_symbol: str, leverage: int, min_position: float):
    min_margin = (min_position / leverage) * 1.05  # 5% buffer
    return HTTPException(
        status_code=400,
        detail=(
            f"Order too small for {formatted_symbol}. "
            f"Minimum position is about ${min_position:,.2f}. "
            f"With {leverage}x leverage, use at least ${min_margin:,.2f} margin."
        ),
    )


# ---------------------------------------------------------------------------
# AI chat + trade setup
# ---------------------------------------------------------------------------
@router.post("/api/ai")
async def autocomplete(
    email: str = Form(...),
    prompt: str = Form(...),
    price: str = Form(None),
    timeframe: str = Form(None),
    model: str = Form(None),
    symbol: str = Form(None),
):
    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if int(user.get("credits", 0)) < 1:
        raise HTTPException(status_code=403, detail="Credits exhausted")

    history = user.get("history", [])

    # normalize inputs coming from the frontend
    ai_label = (model or "Richacle").strip() or "Richacle"
    default_symbol = (symbol or "BTC/USDT").strip().upper()
    tf = (timeframe or "15m").strip()
    is_agent = bool(re.search(r"(?:^|\s)/trade-setup-agent\b", prompt, re.IGNORECASE)) \
        and not re.search(r"\b(what|who|explain|about|tell me)\b", prompt, re.IGNORECASE)

    # frontend already streams the live price via websocket, use it directly
    try:
        current_price = float(price) if price not in (None, "", "null") else None
    except ValueError:
        current_price = None

    try:
        # STEP 1: Detect intent + get reply in one call
        response = openai_client.chat.completions.create(
            model="gpt-4o-mini",
            response_format={"type": "json_object"},
            max_tokens=1000,
            messages=[
                {
                    "role": "system",
                    "content": (
                        f"You are {ai_label} AI (crypto AI Agent for Predicting trades).\n"
                        f"The user is currently viewing {default_symbol} on the {tf} timeframe"
                        + (f", with a live price of {current_price}." if current_price else ".") +
                        "\n"
                        "Always respond with a JSON object with exactly three keys:\n"
                        '- "reply": short, simple friendly response. if user ask about market data give a short summary clear valuable details (if its deeply ask give it bigger summary). If user asks for a price, write "The current price of {symbol} is {{LIVE_PRICE}}" — use exactly {{LIVE_PRICE}} as placeholder.\n'
                        '- "wants_to_trade": true if the user wants to open/enter a trade on any crypto, or uses the /trade-setup-agent command (an AI agent that scans crypto, researches deeply, analyses, manages risk and sets up the trade), false otherwise.\n'
                        '- "wants_price": true if user is asking for the current/live price of any crypto, false otherwise.\n'
                        '- "symbol": trading pair in BASE/USDT format if wants_to_trade or wants_price is true '
                        f'(default to {default_symbol} if the user does not clearly mention a different coin), otherwise null.'
                    ),
                },
                *history,
                {"role": "user", "content": prompt},
            ],
        )

        data = json.loads(response.choices[0].message.content)
        chat_res = data.get("reply", "")
        wants_to_trade = data.get("wants_to_trade", False)
        wants_price = data.get("wants_price", False)
        detected_symbol = (data.get("symbol") or default_symbol).strip().upper()

        if is_agent:
            wants_to_trade = True
            wants_price = False

        # Update memory
        history.append({"role": "user", "content": prompt})
        history.append({"role": "assistant", "content": chat_res})
        history = history[-10:]
        users_collection.update_one(
            {"email": email},
            {"$inc": {"credits": -1}, "$set": {"history": history}},
        )

        if wants_price and not wants_to_trade:
            # only hit the live-price fallback if the user asked about a
            # different coin than the one already streaming on the frontend
            if detected_symbol == default_symbol and current_price:
                live_price = current_price
            else:
                live_price = await get_live_price(detected_symbol)

            if live_price:
                chat_res = chat_res.replace("{{LIVE_PRICE}}", f"${live_price:,.2f}")
                chat_res = chat_res.replace("{LIVE_PRICE}", f"${live_price:,.2f}")
                chat_res = chat_res.replace("LIVE_PRICE", f"${live_price:,.2f}")
            else:
                chat_res = f"Sorry, I couldn't fetch the live price for {detected_symbol} right now."

            return {
                "status": "success",
                "chat_res": chat_res,
                "wants_to_trade": False,
                "trade_data": None,
            }

        # STEP 2: If trade intent, run prediction
        trade_data = None
        if wants_to_trade:
            try:
                if detected_symbol == default_symbol and current_price:
                    live_price = current_price
                else:
                    live_price = await get_live_price(detected_symbol)

                price_context = (
                    f"The current live price for {detected_symbol} is {live_price}."
                    if live_price
                    else "Use recent 2026 technical levels."
                )

                completion = openai_client.beta.chat.completions.parse(
                    model="gpt-4o-mini",
                    messages=[
                        {"role": "system", "content": (
                            f"You are a real-time crypto research and prediction AI.\n"
                            f"Context: {price_context}\n"
                            f"The user is trading on the {tf} timeframe — scale TP/SL distance to match this timeframe's typical volatility "
                            f"(tighter targets for lower timeframes like 1m/5m, wider targets for higher timeframes like 4h/1d).\n"
                            f"1. Symbol: Use {detected_symbol}.\n"
                            f"2. Side: Predict BUY or SELL.\n"
                            f"3. Leverage: 1-125 based on volatility.\n"
                            f"4. TP/SL: Calculate based on a 1:3 Risk-to-Reward ratio relative to the live price ({live_price}).\n"
                            f"5. Confidence: 0-100 score based on technical strength.\n"
                            f"6. research_summary: short, clear research on {detected_symbol} (trend, social news, x (twitter) reddit, reason for the setup).\n"
                        )},
                        {"role": "user", "content": prompt},
                    ],
                    response_format=CryptoPrediction,
                )
                trade_data = completion.choices[0].message.parsed.model_dump()
            except Exception as trade_err:
                print(f"Trade prediction failed: {trade_err}")
                # Non-fatal, still return chat reply

        return {
            "status": "success",
            "chat_res": chat_res,
            "wants_to_trade": wants_to_trade,
            "trade_data": trade_data,
        }

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/api/clear-memory")
async def clear_memory(email: str = Form(...)):
    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    users_collection.update_one({"email": email}, {"$set": {"history": []}})
    return {"status": "success", "message": "Memory cleared."}


# ---------------------------------------------------------------------------
# Execute trade (market entry + TP + SL, with safety checks)
# ---------------------------------------------------------------------------
@router.post("/api/execute-trade")
async def execute_trade(
    email: str = Form(...),
    symbol: str = Form(...),
    side: str = Form(...),
    leverage: int = Form(...),
    amount: float = Form(...),   # margin in USDT
    tp: float = Form(...),
    sl: float = Form(...),
):
    # ---- 1. Validate input before touching Binance ----
    side_u = side.strip().upper()
    if side_u not in ("BUY", "SELL"):
        raise HTTPException(status_code=400, detail="Side must be BUY or SELL")
    if not (1 <= leverage <= 125):
        raise HTTPException(status_code=400, detail="Leverage must be between 1 and 125")
    if amount <= 0 or tp <= 0 or sl <= 0:
        raise HTTPException(status_code=400, detail="Amount, TP and SL must be greater than 0")
    try:
        formatted_symbol = to_futures_symbol(symbol)  # e.g. BTC/USDT:USDT
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    order_side = "buy" if side_u == "BUY" else "sell"
    exit_side = "sell" if order_side == "buy" else "buy"

    client = get_user_client(email)
    entry_filled = False
    quantity = 0.0
    hedge = False

    try:
        # ---- 2. Market info + live price ----
        await client.load_markets()
        if formatted_symbol not in client.markets:
            raise HTTPException(status_code=400, detail=f"{formatted_symbol} is not available on Binance Futures")
        market = client.market(formatted_symbol)

        price = await get_live_price(formatted_symbol)
        if not price:
            raise HTTPException(status_code=502, detail="Could not fetch live price for calculation")

        # ---- 3. TP / SL must be on the correct side of the price ----
        if order_side == "buy" and not (sl < price < tp):
            raise HTTPException(
                status_code=400,
                detail=f"For a BUY, stop loss must be below and take profit above the current price ({price}).",
            )
        if order_side == "sell" and not (tp < price < sl):
            raise HTTPException(
                status_code=400,
                detail=f"For a SELL, take profit must be below and stop loss above the current price ({price}).",
            )

        # ---- 4. Balance check ----
        balance = await client.fetch_balance()
        free_usdt = float((balance.get("USDT") or {}).get("free") or 0)
        if amount > free_usdt:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient balance. Available: ${free_usdt:,.2f} USDT, requested margin: ${amount:,.2f}.",
            )

        # ---- 5. Minimum size checks (before amount_to_precision, which throws) ----
        limits = market.get("limits") or {}
        min_qty = float((limits.get("amount") or {}).get("min") or 0)
        min_cost = float((limits.get("cost") or {}).get("min") or 0)
        min_position = max(min_qty * price, min_cost)

        position_value = amount * leverage
        raw_quantity = position_value / price

        if raw_quantity < min_qty or position_value < min_cost:
            raise order_too_small(formatted_symbol, leverage, min_position)

        quantity = float(client.amount_to_precision(formatted_symbol, raw_quantity))
        if quantity <= 0 or quantity < min_qty or quantity * price < min_cost:
            raise order_too_small(formatted_symbol, leverage, min_position)

        # ---- 6. Position mode + leverage ----
        hedge = await is_hedge_mode(client)
        await client.set_leverage(leverage, formatted_symbol)

        # ---- 7. Entry order ----
        main_order = await client.create_market_order(
            formatted_symbol, order_side, quantity, params=entry_params(hedge, order_side)
        )
        entry_filled = True

        filled_qty = float(main_order.get("filled") or 0) or quantity
        actual_fill_price = main_order.get("average") or main_order.get("price")
        if not actual_fill_price:
            try:
                fetched = await client.fetch_order(main_order["id"], formatted_symbol)
                actual_fill_price = fetched.get("average") or fetched.get("price")
            except Exception as e:
                print(f"[execute-trade] could not fetch fill price: {e}")

        # ---- 8. TP + SL (if either fails, close the position) ----
        tp_price = float(client.price_to_precision(formatted_symbol, tp))
        sl_price = float(client.price_to_precision(formatted_symbol, sl))
        protect_params = {**exit_params(hedge, order_side), "workingType": "MARK_PRICE"}

        try:
            tp_order = await client.create_order(
                symbol=formatted_symbol,
                type="TAKE_PROFIT_MARKET",
                side=exit_side,
                amount=filled_qty,
                params={**protect_params, "stopPrice": tp_price},
            )
            sl_order = await client.create_order(
                symbol=formatted_symbol,
                type="STOP_MARKET",
                side=exit_side,
                amount=filled_qty,
                params={**protect_params, "stopPrice": sl_price},
            )
        except Exception as protect_err:
            print(traceback.format_exc())
            closed = await emergency_close(client, formatted_symbol, order_side, filled_qty, hedge)
            status_note = (
                "The position was closed automatically."
                if closed
                else "WARNING: the position could NOT be closed automatically. Close it manually on Binance now."
            )
            raise HTTPException(
                status_code=400,
                detail=f"Entry filled but TP/SL failed ({protect_err}). {status_note}",
            )

        return {
            "status": "success",
            "message": "Trade executed",
            "symbol": formatted_symbol,
            "side": side_u,
            "leverage": leverage,
            "quantity": filled_qty,
            "positionValue": round(filled_qty * float(actual_fill_price or price), 2),
            "entryPrice": actual_fill_price,
            "orderId": main_order.get("id"),
            "tpId": tp_order.get("id"),
            "slId": sl_order.get("id"),
        }

    except HTTPException:
        raise
    except Exception as e:
        print(traceback.format_exc())
        detail = f"Binance Error: {str(e)}"
        if entry_filled:
            detail += " (An entry order may have been filled. Check your open positions on Binance.)"
        raise HTTPException(status_code=400, detail=detail)
    finally:
        await client.close()


# ---------------------------------------------------------------------------
# Close position
# ---------------------------------------------------------------------------
@router.post("/api/close-position")
async def close_position(email: str = Form(...), symbol: str = Form(...)):
    try:
        formatted_symbol = to_futures_symbol(symbol)  # BTC/USDT:USDT
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    client = get_user_client(email)

    try:
        await client.load_markets()
        hedge = await is_hedge_mode(client)

        # 1. Find the active position(s). Hedge mode can have both LONG and SHORT.
        positions = await client.fetch_positions([formatted_symbol])
        open_positions = []
        for p in positions:
            info = p.get("info") or {}
            amt = float(info.get("positionAmt") or 0)
            if amt != 0:
                open_positions.append((amt, str(info.get("positionSide") or "BOTH").upper()))

        if not open_positions:
            return {"status": "error", "message": f"No active position found for {formatted_symbol}"}

        # 2. Close each position with a reduce-only market order
        closed_orders = []
        total_closed = 0.0
        for amt, position_side in open_positions:
            side = "sell" if amt > 0 else "buy"
            abs_amount = float(client.amount_to_precision(formatted_symbol, abs(amt)))

            if hedge and position_side in ("LONG", "SHORT"):
                params = {"positionSide": position_side}
            else:
                params = {"reduceOnly": True}

            order = await client.create_market_order(
                symbol=formatted_symbol,
                side=side,
                amount=abs_amount,
                params=params,
            )
            closed_orders.append(order.get("id"))
            total_closed += abs_amount

        # 3. Remove leftover TP/SL orders
        await cancel_protective_orders(client, formatted_symbol)

        return {
            "status": "success",
            "message": f"Closed {formatted_symbol} position of {total_closed}",
            "orderId": closed_orders[0] if closed_orders else None,
            "orderIds": closed_orders,
        }

    except HTTPException:
        raise
    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=400, detail=f"Close Error: {str(e)}")
    finally:
        await client.close()


# ---------------------------------------------------------------------------
# Public profile
# ---------------------------------------------------------------------------
@router.get("/api/user/{username}")
async def get_user_by_username(username: str):
    # Case-insensitive lookup (re.escape prevents regex injection)
    user = users_collection.find_one(
        {"username": re.compile(f"^{re.escape(username)}$", re.IGNORECASE)}
    )

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    return {
        "status": "success",
        "email": user.get("email"),
        "name": user.get("name"),
        "username": user.get("username"),
        "bio": user.get("bio"),
        "avatar": user.get("avatar"),
        "active": user.get("active"),
    }


# ---------------------------------------------------------------------------
# Trade history (realized PnL calendar)
# ---------------------------------------------------------------------------
@router.post("/api/trade-history")
async def trade_history(email: str = Form(...)):
    client = get_user_client(email)

    try:
        income = await client.fapiPrivateGetIncome({
            "incomeType": "REALIZED_PNL",
            "limit": 1000,
        })

        by_date = {}
        for entry in income:
            pnl = float(entry.get("income", 0) or 0)
            symbol = entry.get("symbol", "")
            date = datetime.fromtimestamp(int(entry["time"]) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")

            if date not in by_date:
                by_date[date] = {"date": date, "pnl": 0, "trades": 0, "symbols": []}

            by_date[date]["pnl"] += pnl
            by_date[date]["trades"] += 1
            if symbol not in by_date[date]["symbols"]:
                by_date[date]["symbols"].append(symbol)

        for d in by_date.values():
            d["pnl"] = round(d["pnl"], 2)

        return {
            "status": "success",
            "calendar": list(by_date.values()),
        }

    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=400, detail=f"Binance Error: {str(e)}")
    finally:
        await client.close()


# ---------------------------------------------------------------------------
# Edit profile
# ---------------------------------------------------------------------------
@router.post("/api/user/edit")
async def edit_profile(
    email: str = Form(...),
    name: str = Form(None),
    username: str = Form(None),
    bio: str = Form(None),
    profile_image: UploadFile = File(None),
):
    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    update_data = {}

    # Username: validate and check uniqueness only if it is being changed
    if username and username != user.get("username"):
        if not re.match(r"^[a-zA-Z0-9._]+$", username):
            raise HTTPException(
                status_code=400,
                detail="Username can only contain letters, numbers, periods, and underscores",
            )

        existing_username = users_collection.find_one(
            {"username": re.compile(f"^{re.escape(username)}$", re.IGNORECASE)}
        )
        if existing_username:
            raise HTTPException(status_code=400, detail="Username is already taken")

        update_data["username"] = username

    if name:
        update_data["name"] = name
    if bio:
        update_data["bio"] = bio

    # S3 image upload
    if profile_image:
        try:
            file_extension = profile_image.filename.split(".")[-1]
            unique_filename = f"avatars/{uuid.uuid4()}.{file_extension}"

            s3_client.upload_fileobj(
                profile_image.file,
                AWS_BUCKET_NAME,
                unique_filename,
                ExtraArgs={"ContentType": profile_image.content_type},
            )

            region = os.getenv("AWS_REGION", "us-east-1")
            update_data["avatar"] = f"https://{AWS_BUCKET_NAME}.s3.{region}.amazonaws.com/{unique_filename}"

        except Exception as e:
            print(f"S3 Upload Error: {e}")
            raise HTTPException(status_code=500, detail="Failed to upload image")

    if not update_data:
        return {"status": "success", "message": "No changes were requested."}

    users_collection.update_one({"email": email}, {"$set": update_data})

    return {
        "status": "success",
        "message": "Profile updated successfully",
        "updated_fields": update_data,
    }