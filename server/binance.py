import os
import traceback

import ccxt
from cryptography.fernet import Fernet
from fastapi import APIRouter, Form, HTTPException

from db import users_collection

router = APIRouter()

MASTER_KEY = os.getenv("MASTER_KEY")
if not MASTER_KEY:
    raise RuntimeError("MASTER_KEY is not set in the environment (.env)")
fernet = Fernet(MASTER_KEY)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def make_exchange(api_key: str, secret: str) -> ccxt.binance:
    """Real Binance USDT-M Futures client."""
    return ccxt.binance({
        "apiKey": api_key,
        "secret": secret,
        "enableRateLimit": True,
        "options": {"defaultType": "future"},
    })


def get_user_exchange(email: str) -> ccxt.binance:
    """Load the user, decrypt the saved secret and return a ready exchange client."""
    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    creds = user.get("binance")
    if not creds or not creds.get("apiKey") or not creds.get("apiSecret"):
        raise HTTPException(status_code=400, detail="Binance API keys not configured")

    try:
        secret = fernet.decrypt(creds["apiSecret"].encode()).decode()
    except Exception:
        raise HTTPException(
            status_code=500,
            detail="Could not decrypt saved API secret. Check MASTER_KEY or re-save your keys.",
        )

    return make_exchange(creds["apiKey"], secret)


# ---------------------------------------------------------------------------
# Balance
# ---------------------------------------------------------------------------
@router.post("/api/balance")
def get_balance(email: str = Form(...)):
    exchange = get_user_exchange(email)

    try:
        balance = exchange.fetch_balance()
        usdt = balance.get("USDT", {})
        wallet_cash = float(usdt.get("total") or 0.0)
        available_cash = float(usdt.get("free") or 0.0)

        positions = exchange.fetch_positions()
        total_unrealized_pnl = sum(
            float(pos.get("unrealizedPnl") or 0.0) for pos in positions
        )

        equity = wallet_cash + total_unrealized_pnl

        return {
            "status": "success",
            "wallet_balance": round(wallet_cash, 2),
            "available_balance": round(available_cash, 2),
            "equity": round(equity, 2),
            "unrealized_pnl": round(total_unrealized_pnl, 2),
            "currency": "USDT",
        }

    except HTTPException:
        raise
    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=f"Exchange error: {str(e)}")


# ---------------------------------------------------------------------------
# Save / validate Binance API keys
# ---------------------------------------------------------------------------
@router.post("/api/binance")
def save_binance_keys(
    email: str = Form(...),
    apiKey: str = Form(...),
    apiSecret: str = Form(...),
):
    api_key = apiKey.strip()
    api_secret = apiSecret.strip()

    user = users_collection.find_one({"email": email})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    exchange = make_exchange(api_key, api_secret)

    # Validate key, secret, IP whitelist and Futures permission
    try:
        exchange.fetch_balance()
    except ccxt.AuthenticationError as e:
        raise HTTPException(status_code=401, detail=f"Binance rejected the keys: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not connect to Binance: {str(e)}")

    try:
        encrypted_secret = fernet.encrypt(api_secret.encode()).decode()
        users_collection.update_one(
            {"email": email},
            {"$set": {"binance": {
                "apiKey": api_key,
                "apiSecret": encrypted_secret,
            }}},
        )
        return {"status": "success", "message": "API keys validated and saved"}
    except Exception:
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail="Database update failed")


# ---------------------------------------------------------------------------
# Engine toggle
# ---------------------------------------------------------------------------
@router.post("/api/engine")
def set_engine(
    email: str = Form(...),
    toggle: bool = Form(...),
):
    try:
        user = users_collection.find_one({"email": email})
        if not user:
            raise HTTPException(status_code=404, detail="User not found")

        terminal = user.get("terminal", False)

        # Block engine ON if terminal is OFF
        if toggle is True and terminal is not True:
            raise HTTPException(status_code=403, detail="Terminal must be ON before enabling engine")

        users_collection.update_one(
            {"email": email},
            {"$set": {"engine": toggle}},
        )
        return {"status": "ok"}

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ---------------------------------------------------------------------------
# Trade log (closed trades)
# ---------------------------------------------------------------------------
@router.post("/api/trade-log")
def get_trade_log(email: str = Form(...)):
    exchange = get_user_exchange(email)

    try:
        symbol_list = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
        all_trades = []

        for sym in symbol_list:
            ccxt_symbol = sym.replace("USDT", "/USDT")
            try:
                fills = exchange.fetch_my_trades(ccxt_symbol, limit=200)
            except Exception:
                continue

            if not fills:
                continue

            fills.sort(key=lambda t: t["timestamp"])

            position_qty = 0.0
            entry_notional = 0.0
            open_side = None
            closed_trades = []

            for f in fills:
                qty = f["amount"]
                price = f["price"]
                side = f["side"]
                realized_pnl = float((f.get("info") or {}).get("realizedPnl", 0) or 0)
                signed_qty = qty if side == "buy" else -qty

                # Opening a fresh position
                if position_qty == 0:
                    open_side = "BUY" if side == "buy" else "SELL"
                    entry_notional = qty * price
                    position_qty = signed_qty
                    continue

                same_direction = (position_qty > 0 and side == "buy") or (
                    position_qty < 0 and side == "sell"
                )

                # Adding to the position
                if same_direction:
                    entry_notional += qty * price
                    position_qty += signed_qty
                    continue

                # Reducing / closing / flipping the position
                closing_qty = min(qty, abs(position_qty))
                avg_entry_price = (
                    entry_notional / abs(position_qty) if position_qty != 0 else price
                )
                roi_pct = (
                    (realized_pnl / (avg_entry_price * closing_qty)) * 100
                    if avg_entry_price and closing_qty
                    else 0
                )

                closed_trades.append({
                    "symbol": sym,
                    "side": open_side,
                    "entryPrice": round(avg_entry_price, 4),
                    "exitPrice": round(price, 4),
                    "qty": round(closing_qty, 6),
                    "pnl": round(realized_pnl, 2),
                    "roi": round(roi_pct, 2),
                    "closedAt": f["timestamp"],
                })

                position_qty += signed_qty
                entry_notional = (
                    entry_notional * (abs(position_qty) / (abs(position_qty) + closing_qty))
                    if position_qty != 0
                    else 0
                )

                # Position flipped direction
                if position_qty != 0 and ((position_qty > 0) != (open_side == "BUY")):
                    open_side = "BUY" if position_qty > 0 else "SELL"
                    entry_notional = abs(position_qty) * price

            all_trades.extend(closed_trades)

        all_trades.sort(key=lambda t: t["closedAt"], reverse=True)

        return {
            "status": "success",
            "trades": all_trades[:30],
        }

    except HTTPException:
        raise
    except Exception as e:
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=f"Exchange error: {str(e)}")