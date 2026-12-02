"use client"

import React, { useEffect, useMemo, useState } from "react"
import { Search, X, Loader2, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"

const API_URL = "https://richacle.onrender.com/users-full"

interface AdminUser {
  id: string
  name: string
  username: string
  email: string
  active: boolean
  plan: string
  credits: number
  subscription_started_at: string
  signed_up_at: string // used by the calendar
  history: unknown
  memory: unknown
  chats: unknown
  payments: unknown
}

type Tab = "chats" | "history" | "memory" | "payments"

const TABS: { key: Tab; label: string }[] = [
  { key: "chats", label: "Chats" },
  { key: "history", label: "History" },
  { key: "memory", label: "Memory" },
  { key: "payments", label: "Payments" },
]

/* ---------- helpers ---------- */

// Accepts array, JSON string, object or plain string and returns a list
function toList(value: unknown): unknown[] {
  if (value === null || value === undefined || value === "") return []
  if (Array.isArray(value)) return value
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed
      if (parsed && typeof parsed === "object") return [parsed]
      return [String(parsed)]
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
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function formatTime(value: string) {
  const d = new Date(value)
  if (isNaN(d.getTime())) return ""
  return d
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })
    .toLowerCase()
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—"
  if (typeof v === "object") return JSON.stringify(v)
  return String(v)
}

// Local-date key like "2026-12-02"
function dayKey(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${m}-${day}`
}

/* ---------- small components ---------- */

function Item({ item }: { item: unknown }) {
  if (typeof item === "string" || typeof item === "number") {
    return <p className="whitespace-pre-wrap break-words text-sm">{String(item)}</p>
  }

  if (item && typeof item === "object") {
    const obj = item as Record<string, unknown>

    // chat style message: { role, content }
    if ("content" in obj && ("role" in obj || "sender" in obj)) {
      return (
        <div className="text-sm">
          <span className="font-semibold">{String(obj.role ?? obj.sender)}</span>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-neutral-300">
            {formatValue(obj.content)}
          </p>
        </div>
      )
    }

    return (
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-sm sm:grid-cols-[150px_1fr]">
        {Object.entries(obj).map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-neutral-500">{k}</dt>
            <dd className="break-words">{formatValue(v)}</dd>
          </React.Fragment>
        ))}
      </dl>
    )
  }

  return <p className="text-sm">{formatValue(item)}</p>
}

function Section({ items }: { items: unknown[] }) {
  if (items.length === 0) {
    return <p className="py-4 text-sm text-neutral-400">Nothing here yet.</p>
  }
  return (
    <ul className="max-h-96 divide-y divide-neutral-800 overflow-y-auto">
      {items.map((item, i) => (
        <li key={i} className="py-3">
          <Item item={item} />
        </li>
      ))}
    </ul>
  )
}

function Detail({ user }: { user: AdminUser }) {
  const [tab, setTab] = useState<Tab>("chats")

  const profile: [string, string][] = [
    ["Name", user.name],
    ["Username", user.username],
    ["Email", user.email],
    ["Plan", user.plan],
    ["Credits", String(user.credits)],
    ["Status", user.active ? "Active" : "Inactive"],
    ["Subscription started", formatDate(user.subscription_started_at)],
    ["User ID", user.id],
  ]

  const data = useMemo(
    () => ({
      chats: toList(user.chats),
      history: toList(user.history),
      memory: toList(user.memory),
      payments: toList(user.payments),
    }),
    [user]
  )

  return (
    <div className="bg-zinc-900 px-4 py-5 sm:px-6 rounded-lg">
      <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        {profile.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 sm:justify-start">
            <dt className="w-40 shrink-0 text-neutral-500">{k}</dt>
            <dd className="min-w-0 break-words text-right sm:text-left">{v || "—"}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 flex gap-5 overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`-mb-px whitespace-nowrap border-b-2 pb-2 text-sm cursor-pointer ${
              tab === t.key
                ? "border-white font-semibold text-white"
                : "border-transparent text-neutral-500 hover:text-white"
            }`}
          >
            {t.label} ({data[t.key].length})
          </button>
        ))}
      </div>

      <Section items={data[tab]} />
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
        id: String(u.id ?? i),
        name: u.name || "Unknown",
        username: u.username || "",
        email: u.email || "",
        active: Boolean(u.active),
        plan: u.plan || "free",
        credits: Number(u.credits ?? 0),
        subscription_started_at: u.subscription_started_at || "",
        // Prefers a real signup field if your API has one, else falls back
        signed_up_at:
          u.created_at || u.createdAt || u.signup_at || u.signed_up_at || u.subscription_started_at || "",
        history: u.history,
        memory: u.memory,
        chats: u.chats,
        payments: u.payments,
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
            className="flex items-center gap-2 rounded-md  px-3 py-2 text-sm hover:bg-neutral-900 disabled:opacity-50"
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
              <div className="flex flex-1 items-center gap-2 rounded-md  px-3 py-2 focus-within:border-none bg-zinc-950">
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
                      filter === f ? "font-semibold " : "text-neutral-500 hover:text-white"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {/* Table */}
            <div className="mt-6 ">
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
                <ul className=" ">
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

                        {open && <Detail user={u} />}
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