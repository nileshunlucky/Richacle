"use client"

import React, { useEffect, useMemo, useState } from "react"
import { Search, X, Loader2, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"

const API_URL = "https://api.richacle.com/users-full"
const TRADE_LOG_URL = "https://api.richacle.com/api/trade-log"

interface AdminUser {
  id: string
  name: string
  username: string
  email: string
  active: boolean
  plan: string
  credits: number
  created_at: string
  razorpay_plan_id: string
  razorpay_subscription_id: string
  subscription_status: string
  subscription_started_at: string
  signed_up_at: string // used by the calendar
  payments: unknown
  binanceConnected: boolean
}

/* ---------- helpers ---------- */

// Accepts array, JSON string or object and returns a list
function toList(value: unknown): unknown[] {
  if (value === null || value === undefined || value === "") return []
  if (Array.isArray(value)) return value
  if (typeof value === "string") {
    try {
      return toList(JSON.parse(value))
    } catch {
      return [value]
    }
  }
  return [value]
}

function formatDate(value: string) {
  if (!value) return "—"
  const d = new Date(value)
  if (isNaN(d.getTime())) return value
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

function formatTime(value: string) {
  const d = new Date(value)
  if (isNaN(d.getTime())) return ""
  return d
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase()
}

// Local-date key like "2026-12-02"
function dayKey(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${m}-${day}`
}

/* ---------- payment section ---------- */

const label = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())

function Fields({ rows }: { rows: [string, unknown][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {rows.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-neutral-500">{k}</dt>
          <dd className="break-words">
            {v === null || v === undefined || v === ""
              ? "—"
              : typeof v === "object"
              ? JSON.stringify(v)
              : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Payment({ user }: { user: AdminUser }) {
  const records = toList(user.payments)

  return (
    <div className="rounded-lg bg-zinc-900 px-4 py-5 sm:px-6">
      <h3 className="mb-4 text-sm font-semibold">Payment</h3>
      <Fields
        rows={[
          ["Plan", user.plan],
          ["Subscription status", user.subscription_status && label(user.subscription_status)],
          ["Credits", user.credits],
          ["Subscription started", formatDate(user.subscription_started_at)],
          ["Signed up", formatDate(user.created_at)],
          ["Username", user.username],
          ["Razorpay plan ID", user.razorpay_plan_id],
          ["Razorpay subscription ID", user.razorpay_subscription_id],
          ["User ID", user.id],
        ]}
      />

      {records.length > 0 && (
        <ul className="mt-5 max-h-80 divide-y divide-neutral-800 overflow-y-auto border-t border-neutral-800">
          {records.map((r, i) => (
            <li key={i} className="py-3">
              {r && typeof r === "object" ? (
                <Fields rows={Object.entries(r).map(([k, v]) => [label(k), v])} />
              ) : (
                <p className="text-sm">{String(r)}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---------- binance ---------- */

interface Trade {
  symbol: string
  side: "BUY" | "SELL"
  entryPrice: number
  exitPrice: number
  qty: number
  pnl: number
  roi: number
  closedAt: number
}

const signed = (n: number) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`

const tone = (n: number) =>
  n > 0 ? "text-emerald-400" : n < 0 ? "text-red-400" : "text-neutral-400"

function Binance({ user }: { user: AdminUser }) {
  return (
    <div className="rounded-lg bg-zinc-900 px-4 py-5 sm:px-6">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-sm font-semibold">Binance</h3>
        <span
          className={`flex items-center gap-2 text-sm ${
            user.binanceConnected ? "text-zinc-100" : "text-neutral-500"
          }`}
        >
          <span className="h-2 w-2 rounded-full bg-current" />
          {user.binanceConnected ? "Connected" : "Not connected"}
        </span>
      </div>
      {user.binanceConnected && <Pnl email={user.email} />}
    </div>
  )
}

// Totals for any group of trades. % is PnL over entry value (before leverage).
function summarize(list: Trade[]) {
  const pnl = list.reduce((a, t) => a + t.pnl, 0)
  const cost = list.reduce((a, t) => a + t.entryPrice * t.qty, 0)
  const wins = list.filter((t) => t.pnl > 0).length
  return {
    count: list.length,
    pnl,
    pct: cost ? (pnl / cost) * 100 : 0,
    winRate: list.length ? Math.round((wins / list.length) * 100) : 0,
  }
}

const compact = (n: number) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(Math.abs(n))}`

const cellColor = (n: number) =>
  n > 0 ? "bg-emerald-500/15" : n < 0 ? "bg-red-500/15" : "bg-zinc-800"

function PnlCalendar({ trades }: { trades: Trade[] }) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date(trades[0].closedAt) // newest trade comes first
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [selected, setSelected] = useState<string | null>(dayKey(new Date(trades[0].closedAt)))

  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const offset = (cursor.getDay() + 6) % 7 // Monday first
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const byDay = new Map<string, Trade[]>()
  for (const t of trades) {
    const key = dayKey(new Date(t.closedAt))
    byDay.set(key, [...(byDay.get(key) ?? []), t])
  }

  const cells = Array.from({ length: Math.ceil((offset + daysInMonth) / 7) * 7 }, (_, i) => {
    const day = i - offset + 1
    if (day < 1 || day > daysInMonth) return null
    const key = dayKey(new Date(year, month, day))
    const list = byDay.get(key) ?? []
    return { day, key, list, ...summarize(list) }
  })
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  const monthly = summarize(cells.flatMap((c) => c?.list ?? []))
  const greenDays = cells.filter((c) => c && c.pnl > 0).length
  const redDays = cells.filter((c) => c && c.pnl < 0).length
  const dayTrades = selected ? byDay.get(selected) ?? [] : []

  function shift(n: number) {
    setCursor(new Date(year, month + n, 1))
    setSelected(null)
  }

  const stats = [
    ["Monthly PnL", signed(monthly.pnl), tone(monthly.pnl)],
    ["PnL %", `${signed(monthly.pct)}%`, tone(monthly.pct)],
    ["Win rate", `${monthly.winRate}%`, ""],
    ["Closing fills", String(monthly.count), ""],
    ["Green / red days", `${greenDays} / ${redDays}`, ""],
  ]

  return (
    <div className="mt-5">
      <div className="flex items-center justify-between">
        <h4 className="text-lg font-semibold">
          {cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
        </h4>
        <div className="flex gap-1 text-neutral-400">
          <button onClick={() => shift(-1)} aria-label="Previous month" className="rounded-md p-2 hover:bg-neutral-800 hover:text-white">
            <ChevronLeft size={18} />
          </button>
          <button onClick={() => shift(1)} aria-label="Next month" className="rounded-md p-2 hover:bg-neutral-800 hover:text-white">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {stats.map(([k, v, color]) => (
          <div key={k} className="rounded-md bg-zinc-950 px-3 py-2">
            <dt className="text-xs text-neutral-500">{k}</dt>
            <dd className={`text-lg font-semibold tabular-nums ${color}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 grid grid-cols-8 gap-1 text-center text-xs text-neutral-500 sm:gap-1.5">
        {[...WEEKDAYS, "Week"].map((d) => (
          <span key={d} className="pb-1">{d}</span>
        ))}

        {weeks.map((week, w) => {
          const total = summarize(week.flatMap((c) => c?.list ?? []))
          return (
            <React.Fragment key={w}>
              {week.map((c, i) =>
                !c ? (
                  <span key={i} />
                ) : (
                  <button
                    key={c.key}
                    onClick={() => setSelected(c.key)}
                    aria-pressed={selected === c.key}
                    aria-label={`${c.key}: ${c.count ? signed(c.pnl) + " USDT" : "no trades"}`}
                    className={`flex min-h-16 min-w-0 flex-col rounded-md p-1 sm:min-h-24 sm:p-2 ${
                      c.count ? cellColor(c.pnl) : "bg-zinc-950"
                    } ${selected === c.key ? "ring-1 ring-white" : "hover:brightness-125"}`}
                  >
                    <span className="self-end text-[10px] leading-none sm:text-xs">{c.day}</span>
                    {c.count > 0 && (
                      <span className="flex flex-1 flex-col items-center justify-center tabular-nums">
                        <span className={`text-[11px] font-semibold sm:text-base ${tone(c.pnl)}`}>{compact(c.pnl)}</span>
                        <span className="hidden text-neutral-400 sm:block">{signed(c.pct)}%</span>
                        <span className="hidden text-[11px] lg:block">
                          {c.count} {c.count === 1 ? "fill" : "fills"}, {c.winRate}% won
                        </span>
                      </span>
                    )}
                  </button>
                )
              )}
              <div className="flex min-w-0 flex-col items-center justify-center rounded-md border border-neutral-800 p-1 tabular-nums">
                <span className={`text-[11px] font-semibold sm:text-base ${tone(total.pnl)}`}>
                  {total.count ? compact(total.pnl) : "—"}
                </span>
                {total.count > 0 && (
                  <span className="hidden sm:block">
                    {signed(total.pct)}%<br />
                    {total.winRate}% won
                  </span>
                )}
              </div>
            </React.Fragment>
          )
        })}
      </div>

      {selected && (
        <div className="mt-5 border-t border-neutral-800 pt-4">
          <p className="text-sm font-semibold">
            {new Date(selected + "T00:00:00").toLocaleDateString("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
            })}
          </p>
          {dayTrades.length === 0 ? (
            <p className="py-3 text-sm text-neutral-400">No closed trades on this day.</p>
          ) : (
            <ul className="mt-1 max-h-72 divide-y divide-neutral-800 overflow-y-auto">
              {dayTrades.map((t, i) => (
                <li key={i} className="flex justify-between gap-4 py-2.5 text-sm tabular-nums">
                  <div>
                    <p className="font-semibold">
                      {t.symbol} <span className="font-normal text-neutral-500">{t.side === "BUY" ? "Long" : "Short"}</span>
                    </p>
                    <p className="text-neutral-500">
                      {t.qty} at {t.entryPrice.toLocaleString("en-US")} to {t.exitPrice.toLocaleString("en-US")},{" "}
                      {formatTime(new Date(t.closedAt).toISOString())}
                    </p>
                  </div>
                  <div className={`text-right ${tone(t.pnl)}`}>
                    <p className="font-semibold">{signed(t.pnl)}</p>
                    <p>{signed(t.roi)}%</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function Pnl({ email }: { email: string }) {
  const [trades, setTrades] = useState<Trade[] | null>(null)
  const [error, setError] = useState("")
  const [symbol, setSymbol] = useState("All")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setTrades(null)
    setError("")
    const body = new FormData()
    body.append("email", email)

    fetch(TRADE_LOG_URL, { method: "POST", body, signal: controller.signal })
      .then(async (res) => {
        const json = await res.json().catch(() => null)
        if (!res.ok || json?.status !== "success") {
          throw new Error(
            typeof json?.detail === "string" ? json.detail : `Request failed (${res.status})`
          )
        }
        setTrades(json.trades)
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message)
      })

    return () => controller.abort()
  }, [email, attempt])

  if (error) {
    return (
      <p className="mt-4 break-words text-sm text-red-400">
        Could not load trades: {error}{" "}
        <button onClick={() => setAttempt((n) => n + 1)} className="underline underline-offset-4">
          Try again
        </button>
      </p>
    )
  }

  if (!trades) {
    return (
      <div className="flex justify-center py-8 text-neutral-400">
        <Loader2 className="animate-spin" size={20} />
      </div>
    )
  }

  if (trades.length === 0) {
    return <p className="mt-4 text-sm text-neutral-400">No closed BTC, ETH or SOL trades found.</p>
  }

  const shown = symbol === "All" ? trades : trades.filter((t) => t.symbol === symbol)

  return (
    <div className="mt-4">
      <div className="flex gap-4 text-sm">
        {["All", ...Array.from(new Set(trades.map((t) => t.symbol)))].map((s) => (
          <button
            key={s}
            onClick={() => setSymbol(s)}
            className={symbol === s ? "font-semibold" : "text-neutral-500 hover:text-white"}
          >
            {s.replace("USDT", "")}
          </button>
        ))}
      </div>
      {trades.length === 30 && (
        <p className="mt-2 text-sm text-neutral-500">
          Showing the latest 30 closing fills only, so older days and totals may be incomplete.
        </p>
      )}
      <PnlCalendar key={symbol} trades={shown} />
    </div>
  )
}

/* ---------- signup calendar ---------- */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

function SignupCalendar({ users }: { users: AdminUser[] }) {
  const [cursor, setCursor] = useState(() => {
    const n = new Date()
    return new Date(n.getFullYear(), n.getMonth(), 1)
  })
  const [selected, setSelected] = useState<string | null>(dayKey(new Date()))

  // group users by the day they signed up
  const byDay = useMemo(() => {
    const map = new Map<string, AdminUser[]>()
    for (const u of users) {
      if (!u.signed_up_at) continue
      const d = new Date(u.signed_up_at)
      if (isNaN(d.getTime())) continue
      const key = dayKey(d)
      const list = map.get(key)
      if (list) list.push(u)
      else map.set(key, [u])
    }
    return map
  }, [users])

  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const offset = (new Date(year, month, 1).getDay() + 6) % 7 // Monday first

  const counts = Array.from({ length: daysInMonth }, (_, i) => {
    return byDay.get(dayKey(new Date(year, month, i + 1)))?.length ?? 0
  })
  const monthTotal = counts.reduce((a, b) => a + b, 0)
  const maxCount = Math.max(1, ...counts)

  const todayKey = dayKey(new Date())
  const selectedUsers = useMemo(() => {
    const list = selected ? byDay.get(selected) ?? [] : []
    return [...list].sort(
      (a, b) => new Date(a.signed_up_at).getTime() - new Date(b.signed_up_at).getTime()
    )
  }, [selected, byDay])

  function shift(n: number) {
    setCursor(new Date(year, month + n, 1))
  }

  return (
    <div className="rounded-lg bg-zinc-900 px-4 py-5 sm:px-6">
      {/* Month header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">
            {cursor.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
          </h2>
          <p className="text-sm text-neutral-500">
            {monthTotal} {monthTotal === 1 ? "signup" : "signups"} this month
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => shift(-1)}
            aria-label="Previous month"
            className="rounded-md p-2 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            onClick={() => {
              const n = new Date()
              setCursor(new Date(n.getFullYear(), n.getMonth(), 1))
              setSelected(dayKey(n))
            }}
            className="rounded-md px-3 py-1.5 text-sm text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            Today
          </button>
          <button
            onClick={() => shift(1)}
            aria-label="Next month"
            className="rounded-md p-2 text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      {/* Grid */}
      <div className="mt-5 grid grid-cols-7 gap-1.5 text-center text-xs text-neutral-500">
        {WEEKDAYS.map((d) => (
          <span key={d} className="pb-1">
            {d}
          </span>
        ))}

        {Array.from({ length: offset }).map((_, i) => (
          <span key={`pad-${i}`} />
        ))}

        {counts.map((count, i) => {
          const date = new Date(year, month, i + 1)
          const key = dayKey(date)
          const isSelected = selected === key
          const isToday = key === todayKey
          return (
            <button
              key={key}
              onClick={() => setSelected(key)}
              aria-pressed={isSelected}
              aria-label={`${date.toDateString()}: ${count} signups`}
              style={
                !isSelected && count > 0
                  ? { backgroundColor: `rgba(255,255,255,${0.08 + 0.22 * (count / maxCount)})` }
                  : undefined
              }
              className={`relative flex aspect-square items-center justify-center rounded-md transition-colors ${
                isSelected
                  ? "bg-white text-black"
                  : count === 0
                  ? "bg-zinc-950 text-neutral-500 hover:bg-neutral-800"
                  : "text-white hover:brightness-125"
              } ${!isSelected && isToday ? "ring-1 ring-neutral-400" : ""}`}
            >
              {/* date: small, top right */}
              <span className="absolute right-1.5 top-1 text-[10px] leading-none opacity-70 sm:right-2 sm:top-1.5 sm:text-xs">
                {i + 1}
              </span>
              {/* signups: big, center */}
              <span
                className={`text-xl font-semibold leading-none sm:text-3xl ${
                  count === 0 && !isSelected ? "text-neutral-700" : ""
                }`}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* Selected day */}
      {selected && (
        <div className="mt-6 border-t border-neutral-800 pt-4">
          <p className="text-sm font-semibold">
            {new Date(selected + "T00:00:00").toLocaleDateString("en-GB", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </p>
          <p className="mt-0.5 text-sm text-neutral-500">
            {selectedUsers.length} {selectedUsers.length === 1 ? "signup" : "signups"}
          </p>

          {selectedUsers.length === 0 ? (
            <p className="py-4 text-sm text-neutral-400">No one signed up on this day.</p>
          ) : (
            <ul className="mt-2 max-h-72 divide-y divide-neutral-800 overflow-y-auto">
              {selectedUsers.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-4 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{u.name}</p>
                    <p className="truncate text-neutral-500">{u.email}</p>
                  </div>
                  <span className="shrink-0 text-neutral-400">{formatTime(u.signed_up_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/* ---------- page ---------- */

export default function AdminPage() {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<"all" | "active" | "inactive">("all")
  const [view, setView] = useState<"list" | "calendar">("list")
  const [openId, setOpenId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  async function load() {
    try {
      setLoading(true)
      setError(false)
      const res = await fetch(API_URL)
      if (!res.ok) throw new Error("Failed to fetch users")
      const raw = await res.json()

      const mapped: AdminUser[] = raw.map((u: any, i: number) => ({
        id: String(u.id ?? u._id ?? i),
        name: u.name || "Unknown",
        username: u.username || "",
        email: u.email || "",
        active: Boolean(u.active),
        plan: u.plan || "free",
        credits: Number(u.credits ?? 0),
        created_at: u.created_at || u.createdAt || "",
        razorpay_plan_id: u.razorpay_plan_id || "",
        razorpay_subscription_id: u.razorpay_subscription_id || "",
        subscription_status: u.subscription_status || "",
        subscription_started_at: u.subscription_started_at || "",
        // Prefers a real signup field if your API has one, else falls back
        signed_up_at:
          u.created_at || u.createdAt || u.signup_at || u.signed_up_at || u.subscription_started_at || "",
        payments: u.payments,
        // Keep only the yes/no flag. The keys are never stored in page state.
        binanceConnected: Boolean(
          u.binance_connected ?? (u.binance?.apiKey && u.binance?.apiSecret)
        ),
      }))

      setUsers(mapped)
    } catch (err) {
      console.error("Admin load error:", err)
      setError(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users
      .filter((u) => {
        if (filter === "active" && !u.active) return false
        if (filter === "inactive" && u.active) return false
        if (!q) return true
        return (
          u.name.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.plan.toLowerCase().includes(q)
        )
      })
      .reverse()
  }, [users, query, filter])

  const activeCount = users.filter((u) => u.active).length

  return (
    <div className="min-h-screen bg-black text-white">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Users</h1>
            <p className="mt-1 text-sm text-neutral-500">
              {users.length} total, {activeCount} active
            </p>
          </div>
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-neutral-900 disabled:opacity-50"
          >
            Refresh
          </button>
        </div>

        {/* View switch */}
        <div className="mt-6 flex gap-4 text-sm">
          {(["list", "calendar"] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`capitalize ${
                view === v ? "font-semibold" : "text-neutral-500 hover:text-white"
              }`}
            >
              {v === "list" ? "List" : "Signup calendar"}
            </button>
          ))}
        </div>

        {view === "calendar" ? (
          <div className="mt-4">
            {loading ? (
              <div className="flex justify-center py-20 text-neutral-400">
                <Loader2 className="animate-spin" size={20} />
              </div>
            ) : error ? (
              <div className="py-20 text-center text-sm">
                Could not load users.{" "}
                <button onClick={load} className="underline underline-offset-4">
                  Try again
                </button>
              </div>
            ) : (
              <SignupCalendar users={users} />
            )}
          </div>
        ) : (
          <>
            {/* Search + filter */}
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="flex flex-1 items-center gap-2 rounded-md bg-zinc-950 px-3 py-2">
                <Search size={16} className="text-neutral-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, email, plan"
                  className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400"
                />
                {query && (
                  <button onClick={() => setQuery("")} aria-label="Clear search">
                    <X size={16} className="text-neutral-400 hover:text-white" />
                  </button>
                )}
              </div>

              <div className="flex gap-4 text-sm">
                {(["all", "active", "inactive"] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`capitalize ${
                      filter === f ? "font-semibold" : "text-neutral-500 hover:text-white"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {/* Table */}
            <div className="mt-6">
              {/* Column labels, desktop only */}
              <div className="hidden grid-cols-[1.4fr_1.6fr_0.7fr_0.7fr_0.7fr_1fr_24px] gap-3 px-4 py-2 text-xs text-neutral-500 md:grid">
                <span>Name</span>
                <span>Email</span>
                <span>Plan</span>
                <span>Credits</span>
                <span>Status</span>
                <span>Started</span>
                <span />
              </div>

              {loading ? (
                <div className="flex justify-center py-20 text-neutral-400">
                  <Loader2 className="animate-spin" size={20} />
                </div>
              ) : error ? (
                <div className="py-20 text-center text-sm">
                  Could not load users.{" "}
                  <button onClick={load} className="underline underline-offset-4">
                    Try again
                  </button>
                </div>
              ) : visible.length === 0 ? (
                <div className="py-20 text-center text-sm text-neutral-500">No users found.</div>
              ) : (
                <ul>
                  {visible.map((u) => {
                    const open = openId === u.id
                    return (
                      <li key={u.id}>
                        <button
                          onClick={() => setOpenId(open ? null : u.id)}
                          aria-expanded={open}
                          className="grid w-full grid-cols-[1fr_auto] items-center gap-3 px-4 py-3 text-left hover:bg-neutral-900 md:grid-cols-[1.4fr_1.6fr_0.7fr_0.7fr_0.7fr_1fr_24px] rounded-lg cursor-pointer"
                        >
                          {/* Mobile layout */}
                          <div className="min-w-0 md:hidden">
                            <p className="truncate text-sm font-semibold">{u.name}</p>
                            <p className="truncate text-sm text-neutral-500">{u.email}</p>
                            <p className="mt-1 text-xs text-neutral-500">
                              {u.plan} · {u.credits} credits · {u.active ? "Active" : "Inactive"}
                            </p>
                          </div>
                          <ChevronDown
                            size={16}
                            className={`text-neutral-400 transition-transform md:hidden ${open ? "rotate-180" : ""}`}
                          />

                          {/* Desktop layout */}
                          <span className="hidden truncate text-sm font-semibold md:block">{u.name}</span>
                          <span className="hidden truncate text-sm text-neutral-400 md:block">{u.email}</span>
                          <span className="hidden truncate text-sm md:block">{u.plan}</span>
                          <span className="hidden text-sm md:block">{u.credits}</span>
                          <span className="hidden text-sm md:block">{u.active ? "Active" : "Inactive"}</span>
                          <span className="hidden text-sm text-neutral-400 md:block">
                            {formatDate(u.subscription_started_at)}
                          </span>
                          <ChevronDown
                            size={16}
                            className={`hidden text-neutral-400 transition-transform md:block ${open ? "rotate-180" : ""}`}
                          />
                        </button>

                        {open && (
                          <div className="space-y-3 pb-3">
                            <Payment user={u} />
                            <Binance user={u} />
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}