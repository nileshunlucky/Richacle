import os
import traceback
import ccxt.async_support as ccxt
from fastapi import APIRouter, Form, HTTPException, File, UploadFile
from openai import OpenAI
from pydantic import BaseModel, Field
from dotenv import load_dotenv
from db import users_collection
from cryptography.fernet import Fernet
import json
from datetime import datetime, timezone
import re
import uuid
import boto3

# Initialize AWS S3 Client
s3_client = boto3.client(
    's3',
    aws_access_key_id=os.getenv("AWS_ACCESS_KEY_ID"),
    aws_secret_access_key=os.getenv("AWS_SECRET_ACCESS_KEY"),
    region_name=os.getenv("AWS_REGION", "us-east-1")
)
AWS_BUCKET_NAME = os.getenv("AWS_BUCKET_NAME")

load_dotenv()

router = APIRouter()
openai_client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))

MASTER_KEY = os.getenv("MASTER_KEY")
fernet = Fernet(MASTER_KEY)

# Initialize Binance via CCXT

exchange = ccxt.binance({
    'options': {
        'defaultType': 'future', # This forces it to USD-M Futures
    }
})

class CryptoPrediction(BaseModel):
    symbol: str = Field(description="Trading pair in capital, e.g., 'BTC/USDT'.")
    side: str = Field(description="Prediction based on market condition: 'BUY' or 'SELL'.")
    leverage: int = Field(description="Leverage value between 1 and 125.")
    take_profit: float = Field(description="Target price calculated with 1:3 Risk-to-Reward.")
    stop_loss: float = Field(description="Stop loss price calculated to protect capital.")
    confidence: int = Field(description="Accuracy score between 0 and 100 representing prediction certainty.")
    research_summary: str = Field(description="Short 3-4 sentence research summary of the asset: current trend, key support/resistance, momentum, and why this setup was chosen.")

async def get_live_price(symbol: str):
    """Fetches real-time price from Binance using CCXT."""
    try:
        # Clean symbol for CCXT (e.g., BTC/USDT)
        ticker = await exchange.fetch_ticker(symbol)
        return ticker['last']
    except Exception as e:
        print(f"CCXT Error fetching price for {symbol}: {e}")
        return None


@router.post("/api/clear-memory")
async def clear_memory(email: str = Form(...)):
    user = users_collection.find_one({"email": email})
    if not user: raise HTTPException(status_code=404, detail="User not found")
    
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
    # 1. Get Keys from DB
    user = users_collection.find_one({"email": email})
    if not user: raise HTTPException(status_code=404, detail="User not found")

    binance_data = user.get("binance", {})
    api_key = binance_data.get("apiKey")
    encrypted_secret = binance_data.get("apiSecret")

    if not api_key or not encrypted_secret:
        raise HTTPException(status_code=400, detail="Connect your Binance.")

    # Decrypt the secret
    try:
        decrypted_secret = fernet.decrypt(encrypted_secret.encode()).decode()
    except Exception:
        raise HTTPException(status_code=500, detail="Failed to decrypt API secret.")

    # 2. Initialize Private Exchange
    client = ccxt.binance({
        'apiKey': api_key,
        'secret': decrypted_secret, # Use the decrypted variable!
        'options': {'defaultType': 'future'}
    })
    

    try:
        # Load markets to get precision rules (CRITICAL for Binance)
        await client.load_markets()
        
        # 3. Setup Leverage
        formatted_symbol = symbol.upper()
        if ":" not in formatted_symbol:
            quote = formatted_symbol.split("/")[1]
            formatted_symbol = f"{formatted_symbol}:{quote}"   # BTC/USDT -> BTC/USDT:USDT
        await client.set_leverage(leverage, formatted_symbol)

        # 4. Calculate Quantity with Correct Precision
        price = await get_live_price(formatted_symbol)
        if not price: raise Exception("Could not fetch live price for calculation")
        
        raw_quantity = (amount * leverage) / price
        # Use CCXT helper to round to the exchange's required decimal places
        quantity = float(client.amount_to_precision(formatted_symbol, raw_quantity))
        
        # 5. Execute Market Order (Side MUST be lowercase)
        order_side = 'buy' if side.upper() == "BUY" else 'sell'
        main_order = await client.create_market_order(formatted_symbol, order_side, quantity)

        actual_fill_price = main_order.get('average') or main_order.get('price')

        # 6. Set Take Profit & Stop Loss (Exit sides are opposite)
        exit_side = 'sell' if order_side == 'buy' else 'buy'
        
        # Round TP/SL to correct price precision
        tp_price = float(client.price_to_precision(formatted_symbol, tp))
        sl_price = float(client.price_to_precision(formatted_symbol, sl))

        common_params = {
            'reduceOnly': True,
            'workingType': 'MARK_PRICE' # <--- Adds stability
        }

        # Take Profit
        tp_order = await client.create_order(
            symbol=formatted_symbol,
            type='TAKE_PROFIT_MARKET',
            side=exit_side,
            amount=quantity,
            params={**common_params,'stopPrice': tp_price}
        )

        # Stop Loss
        sl_order = await client.create_order(
            symbol=formatted_symbol,
            type='STOP_MARKET',
            side=exit_side,
            amount=quantity,
            params={**common_params,'stopPrice': sl_price}
        )

        return {
            "status": "success",
            "entryPrice": actual_fill_price,
            "orderId": main_order['id'],
            "tpId": tp_order['id'],
            "slId": sl_order['id']
        }

    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=400, detail=f"Binance Error: {str(e)}")
    finally:
        await client.close() # Clean up connection

@router.post("/api/close-position")
async def close_position(email: str = Form(...), symbol: str = Form(...)):
    user = users_collection.find_one({"email": email})
    if not user: raise HTTPException(status_code=404, detail="User not found")

    binance_data = user.get("binance", {})
    api_key = binance_data.get("apiKey")
    encrypted_secret = binance_data.get("apiSecret")

    decrypted_secret = fernet.decrypt(encrypted_secret.encode()).decode()

    client = ccxt.binance({
        'apiKey': api_key,
        'secret': decrypted_secret,
        'options': {'defaultType': 'future'}
    })

    try:
        formatted_symbol = symbol.upper()
        binance_symbol = formatted_symbol.replace("/", "").split(":")[0]   # BTCUSDT

        if ":" not in formatted_symbol:
            quote = formatted_symbol.split("/")[1]
            formatted_symbol = f"{formatted_symbol}:{quote}"               # BTC/USDT:USDT

        await client.load_markets()   # add this too

        # 1. Fetch position (your working approach — unchanged)
        balance = await client.fetch_balance()
        positions = balance['info']['positions']
        active_pos = next((p for p in positions if p['symbol'] == binance_symbol), None)

        if not active_pos or float(active_pos['positionAmt']) == 0:
            return {"status": "error", "message": f"No active position found for {formatted_symbol}"}

        pos_amount = float(active_pos['positionAmt'])
        side = 'sell' if pos_amount > 0 else 'buy'
        abs_amount = abs(pos_amount)

        # 2. Cancel TP/SL — since Dec 2025 these are ALGO orders on /fapi/v1/openAlgoOrders
        # NOT visible to fetch_open_orders or cancel_all_orders at all
        try:
            algo_response = await client.fapiPrivateGetOpenAlgoOrders({'symbol': binance_symbol})
            # Response is a list of algo orders directly
            algo_orders = algo_response if isinstance(algo_response, list) else algo_response.get('orders', [])
            for order in algo_orders:
                algo_id = order.get('algoId')
                if algo_id:
                    await client.fapiPrivateDeleteAlgoOrder({'algoId': algo_id})
                    print(f"[close-position] cancelled algoId={algo_id}")
        except Exception as cancel_err:
            print(f"[close-position] algo cancel error: {cancel_err}")

        # 3. Close the position (your working approach — unchanged)
        close_order = await client.create_market_order(
            symbol=formatted_symbol,
            side=side,
            amount=abs_amount,
            params={'reduceOnly': True}
        )

        return {
            "status": "success",
            "message": f"Closed {formatted_symbol} position of {abs_amount}",
            "orderId": close_order['id']
        }

    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=400, detail=f"Close Error: {str(e)}")
    finally:
        await client.close()

