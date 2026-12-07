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

# Public (no keys) Binance USD-M Futures client, used only for live prices
exchange = ccxt.binance({"options": {"defaultType": "future", "defaultSubType": "linear"}})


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
# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
async def get_live_price(symbol: str):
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
        "options": {"defaultType": "future", "defaultSubType": "linear"},
    })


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
# Execute trade (market entry + TP + SL)
# ---------------------------------------------------------------------------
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
    client = get_user_client(email)

    try:
        # Load markets to get precision rules (critical for Binance)
        await client.load_markets()

        formatted_symbol = to_futures_symbol(symbol)   # was: symbol.upper()  # e.g. BTC/USDT

        # Set leverage
        await client.set_leverage(leverage, formatted_symbol)

        # Calculate quantity with correct precision
        price = await get_live_price(formatted_symbol)
        if not price:
            raise Exception("Could not fetch live price for calculation")

        raw_quantity = (amount * leverage) / price
        quantity = float(client.amount_to_precision(formatted_symbol, raw_quantity))

        # Market order (side must be lowercase)
        order_side = "buy" if side.upper() == "BUY" else "sell"
        main_order = await client.create_market_order(formatted_symbol, order_side, quantity)

        actual_fill_price = main_order.get("average") or main_order.get("price")

        # TP / SL (exit side is opposite)
        exit_side = "sell" if order_side == "buy" else "buy"
        tp_price = float(client.price_to_precision(formatted_symbol, tp))
        sl_price = float(client.price_to_precision(formatted_symbol, sl))

        common_params = {
            "reduceOnly": True,
            "workingType": "MARK_PRICE",
        }

        tp_order = await client.create_order(
            symbol=formatted_symbol,
            type="TAKE_PROFIT_MARKET",
            side=exit_side,
            amount=quantity,
            params={**common_params, "stopPrice": tp_price},
        )

        sl_order = await client.create_order(
            symbol=formatted_symbol,
            type="STOP_MARKET",
            side=exit_side,
            amount=quantity,
            params={**common_params, "stopPrice": sl_price},
        )

        return {
            "status": "success",
            "message": "Trade executed",
            "entryPrice": actual_fill_price,
            "orderId": main_order["id"],
            "tpId": tp_order["id"],
            "slId": sl_order["id"],
        }

    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=400, detail=f"Binance Error: {str(e)}")
    finally:
        await client.close()


# ---------------------------------------------------------------------------
# Close position
# ---------------------------------------------------------------------------
@router.post("/api/close-position")
async def close_position(email: str = Form(...), symbol: str = Form(...)):
    client = get_user_client(email)

    try:

        formatted_symbol = to_futures_symbol(symbol)                      # BTC/USDT:USDT
        binance_symbol = formatted_symbol.split(":")[0].replace("/", "")  # BTCUSDT

        # 1. Find the active position
        balance = await client.fetch_balance()
        positions = balance["info"]["positions"]
        active_pos = next((p for p in positions if p["symbol"] == binance_symbol), None)

        if not active_pos or float(active_pos["positionAmt"]) == 0:
            return {"status": "error", "message": f"No active position found for {formatted_symbol}"}

        pos_amount = float(active_pos["positionAmt"])
        side = "sell" if pos_amount > 0 else "buy"
        abs_amount = abs(pos_amount)

        # 2. Cancel TP/SL. These are algo orders and are not visible to
        # fetch_open_orders / cancel_all_orders.
        try:
            algo_response = await client.fapiPrivateGetOpenAlgoOrders({"symbol": binance_symbol})
            algo_orders = algo_response if isinstance(algo_response, list) else algo_response.get("orders", [])
            for order in algo_orders:
                algo_id = order.get("algoId")
                if algo_id:
                    await client.fapiPrivateDeleteAlgoOrder({"algoId": algo_id})
                    print(f"[close-position] cancelled algoId={algo_id}")
        except Exception as cancel_err:
            print(f"[close-position] algo cancel error: {cancel_err}")

        # 3. Close the position
        close_order = await client.create_market_order(
            symbol=formatted_symbol,
            side=side,
            amount=abs_amount,
            params={"reduceOnly": True},
        )

        return {
            "status": "success",
            "message": f"Closed {formatted_symbol} position of {abs_amount}",
            "orderId": close_order["id"],
        }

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