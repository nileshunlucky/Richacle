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

    st = structure(ind, live)
    res_txt = ", ".join(f"{rp(g['price'])} (x{g['n']})" for g in st["res"]) or "none"
    sup_txt = ", ".join(f"{rp(g['price'])} (x{g['n']})" for g in st["sup"]) or "none"

    prompt = (
        f"{sym} {tf} | price {rp(live)} | trend {ind['trend']} | RSI14 {ind['rsi']} | "
        f"EMA9 {rp(ind['ema9'])} | EMA21 {rp(ind['ema21'])} | ATR14 {rp(ind['atr'])} | "
        f"20-bar high {rp(ind['high20'])} | 20-bar low {rp(ind['low20'])} | "
        f"resistance above: {res_txt} | support below: {sup_txt} | "
        f"swing leg for fib: {'yes' if st['fib'] else 'no'}"
    )
    r = await asyncio.wait_for(
        openai_client.beta.chat.completions.parse(
            model=MODEL_SCALP, temperature=0, max_tokens=220,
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
    risk = snap_stop(is_buy, live, risk, ind["atr"], st)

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
            "chart": build_chart(ind, tf, st, s),
        },
    }
except Exception as e:
    print(f"[scalp] {e}")
    await asyncio.to_thread(users_collection.update_one, {"email": email}, {"$inc": {"credits": SCALP_COST}})
    raise HTTPException(502, "Couldn't generate a signal. Try again.")