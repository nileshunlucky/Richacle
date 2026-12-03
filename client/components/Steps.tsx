"use client"

import React, { useEffect, useRef, useState } from "react"
import { motion, useReducedMotion } from "framer-motion"
import { ArrowLeft, ArrowRight, ArrowUp, Check, ChevronDown, Info, Plus, ShieldCheck } from "lucide-react"

/* ----------------------------- Data ----------------------------- */

const MODELS = [
  { id: "auto", name: "Auto", tag: "Suggested" },
  { id: "claude-fable-5.2", name: "Claude Fable 5.2" },
  { id: "claude-opus-5.5", name: "Claude Opus 5.5" },
  { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5" },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
  { id: "grok-4.6", name: "Grok 4.6" },
  { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
];

const QUERY = "What's the Market Condition?"

const STEPS = [
  { active: "Thinking", done: "Thought", detail: "Choosed a Bitcoin" },
  { active: "Researching", done: "Researched", detail: "Bitcoin market news, x condition?" },
  { active: "Predicting", done: "Predicted", detail: "Highest chance found" },
]

const TRADE = {
  entry: 64500,
  toWin: 136430,
  roi: 36.43,
  amount: 100000,
  symbol: "BTCUSDT",
  leverage: 10,
  takeProfit: 66850,
  stopLoss: 63500,
}

const LEVERAGE_TICKS = [1, 25, 50, 75, 100, 125]

const CANDLES = [
  { o: 64100, h: 64350, l: 63900, c: 64250 },
  { o: 64250, h: 64400, l: 63950, c: 64050 },
  { o: 64050, h: 64200, l: 63700, c: 63800 },
  { o: 63800, h: 64100, l: 63650, c: 64000 },
  { o: 64000, h: 64450, l: 63950, c: 64400 },
  { o: 64400, h: 64650, l: 64300, c: 64500 },
  { o: 64500, h: 64700, l: 64350, c: 64420 },
  { o: 64420, h: 64800, l: 64400, c: 64750 },
]

const TOOLS = [
  { name: "TradingView", dot: "bg-black", pos: "left-4 bottom-14 -rotate-[10deg]" },
  { name: "Claude", dot: "bg-orange-500", pos: "right-4 bottom-20 rotate-[10deg]" },
  { name: "ChatGPT", dot: "bg-green-400", pos: "left-14 bottom-4 -rotate-[5deg]" },
  { name: "Binance", dot: "bg-amber-400", pos: "right-5 bottom-5 rotate-[4deg]" },
]

// Animation timing (ms)
const TYPE_SPEED = 28
const STEP_GAP = 2000
const HOLD = 1400
const RESET_PAUSE = 500

const fadeBottom = {
  maskImage: "linear-gradient(to bottom, black 65%, transparent)",
  WebkitMaskImage: "linear-gradient(to bottom, black 65%, transparent)",
}

const usd = (n: number) => n.toLocaleString("en-US")

/* ------------------------- Lava background ------------------------- */

const BLOBS = [
  {
    className: "-bottom-40 left-[2%] h-80 w-80 bg-red-900/70 blur-[110px] sm:h-[26rem] sm:w-[26rem]",
    x: [0, 120, -40, 0], y: [0, -70, 30, 0], scale: [1, 1.35, 0.9, 1], duration: 14,
  },
  {
    className: "-bottom-48 left-[28%] h-96 w-96 bg-red-800/55 blur-[120px] sm:h-[30rem] sm:w-[30rem]",
    x: [0, -90, 70, 0], y: [0, -90, -20, 0], scale: [1, 0.85, 1.3, 1], duration: 18,
  },
  {
    className: "-bottom-44 right-[18%] h-80 w-80 bg-[#7a0f1a]/60 blur-[110px] sm:h-[26rem] sm:w-[26rem]",
    x: [0, 80, -100, 0], y: [0, -60, 20, 0], scale: [1, 1.25, 0.95, 1], duration: 16,
  },
  {
    className: "-bottom-36 -right-10 h-72 w-72 bg-red-950/80 blur-[100px] sm:h-96 sm:w-96",
    x: [0, -70, 40, 0], y: [0, -50, 10, 0], scale: [1, 1.2, 0.9, 1], duration: 20,
  },
  {
    // deep crimson core – the "hot" part of the lava, kept dark
    className: "-bottom-28 left-[40%] h-44 w-44 bg-[#a3121f]/45 blur-[80px] sm:h-56 sm:w-56",
    x: [0, 140, -120, 0], y: [0, -40, -10, 0], scale: [1, 1.5, 0.8, 1], duration: 11,
  },
]

function LavaBackground() {
  const reduce = useReducedMotion()

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
      {/* breathing base glow */}
      <motion.div
        className="absolute inset-0 bg-[radial-gradient(ellipse_90%_40%_at_50%_112%,rgba(127,29,29,0.65)_0%,rgba(80,12,16,0.42)_35%,rgba(40,6,8,0.18)_62%,transparent_82%)]"
        animate={reduce ? undefined : { opacity: [0.75, 1, 0.75] }}
        transition={{ duration: 7, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* moving lava blobs */}
      {BLOBS.map((b, i) => (
        <motion.div
          key={i}
          className={`absolute rounded-full mix-blend-screen will-change-transform ${b.className}`}
          animate={
            reduce
              ? undefined
              : {
                  x: b.x,
                  y: b.y,
                  scale: b.scale,
                  borderRadius: [
                    "50% 50% 50% 50%",
                    "62% 38% 55% 45%",
                    "42% 58% 40% 60%",
                    "50% 50% 50% 50%",
                  ],
                }
          }
          transition={{ duration: b.duration, repeat: Infinity, ease: "easeInOut", delay: i * -2.5 }}
        />
      ))}

      {/* hot line along the bottom edge */}
      <motion.div
        className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-red-900/55 via-red-950/20 to-transparent"
        animate={reduce ? undefined : { opacity: [0.6, 1, 0.6] }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* keep the top pure black */}
      <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-black via-black/80 to-transparent" />
    </div>
  )
}

/* ------------------------- Research animation ------------------------- */

function useResearchLoop() {
  const [typed, setTyped] = useState(0)
  const [active, setActive] = useState(-1)
  const [done, setDone] = useState<number[]>([])
  const [fade, setFade] = useState(false)

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = []
    const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms))

    const run = () => {
      setTyped(0)
      setActive(-1)
      setDone([])
      setFade(false)

      for (let i = 0; i < QUERY.length; i++) at((i + 1) * TYPE_SPEED, () => setTyped(i + 1))

      const stepsStart = QUERY.length * TYPE_SPEED + 450
      STEPS.forEach((_, i) => {
        at(stepsStart + i * STEP_GAP, () => setActive(i))
        at(stepsStart + (i + 1) * STEP_GAP - 150, () => setDone((d) => [...d, i]))
      })

      const end = stepsStart + STEPS.length * STEP_GAP + HOLD
      at(end, () => setFade(true))
      at(end + RESET_PAUSE, run)
    }

    run()
    return () => timers.forEach(clearTimeout)
  }, [])

  return { typed, active, done, fade }
}

/* --------------------------- Shared pieces --------------------------- */

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex h-[470px] w-[86vw] shrink-0 snap-center flex-col overflow-hidden rounded-[2rem] md:w-auto border border-white/80 bg-gradient-to-b from-white to-white/70 backdrop-blur">
      {children}
    </div>
  )
}

function CardText({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-7">
      <h3 className="text-xl font-medium text-zinc-900">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">{children}</p>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="px-0.5 text-[9px] uppercase tracking-wider text-zinc-400">{label}</div>
      <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-2 px-2.5 text-zinc-900">{children}</div>
    </div>
  )
}

/* ------------------------------ Card 1 ------------------------------ */
/* Connect Binance Futures */

function ConnectBinanceUI() {
  const [apiKey, setApiKey] = useState("")
  const [secret, setSecret] = useState("")
  const [connected, setConnected] = useState(false)

  const input =
    "w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2 text-xs text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-amber-400"

  return (
    <div className="mx-6 space-y-2.5 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center ">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z" />
          </svg>
        </span>
        <div>
          <div className="text-sm font-medium text-zinc-900">Binance Futures</div>
          <div className="text-[10px] text-zinc-400">{connected ? "Connected" : "Not connected"}</div>
        </div>
      </div>

      <div className="space-y-1">
        <div className="px-0.5 text-[9px] uppercase tracking-wider text-zinc-400">API Key</div>
        <input
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="Paste your API key"
          className={input}
        />
      </div>

      <div className="space-y-1">
        <div className="px-0.5 text-[9px] uppercase tracking-wider text-zinc-400">Secret Key</div>
        <input
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          placeholder="Paste your secret key"
          className={input}
        />
      </div>

      <button
        onClick={() => setConnected(true)}
        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 py-2 text-xs font-medium text-white transition hover:bg-zinc-800"
      >
        {connected ? (
          <>
            <Check className="h-3.5 w-3.5" /> Connected
          </>
        ) : (
          "Connect Binance"
        )}
      </button>

      <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
        <ShieldCheck className="h-3 w-3" />
        Enable Futures only. Keep withdrawals off.
      </div>
    </div>
  )
}

/* ------------------------------ Card 2 ------------------------------ */
/* Model selector */

function ModelSelectorUI() {
  const [selected, setSelected] = useState("Claude Haiku 5.5")

  return (
    <div className="relative px-6">
      <div className="rounded-2xl border border-zinc-200 bg-white px-4 pb-3 pt-4 shadow-sm">
        <p className="text-sm text-zinc-400">Ask Richacle to research</p>
        <div className="mt-5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
              <Plus className="h-3.5 w-3.5" />
            </span>
            <span className="flex items-center gap-1.5 text-sm text-zinc-700">
              {selected}
              <ChevronDown className="h-3.5 w-3.5" />
            </span>
          </div>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-900 text-white">
            <ArrowUp className="h-4 w-4" />
          </span>
        </div>
      </div>

      <div className="ml-16 mt-2 w-56 rounded-xl border border-zinc-200 bg-white py-1.5 shadow-xl">
        {MODELS.map((m) => (
          <button
            key={m.name}
            onClick={() => setSelected(m.name)}
            className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-sm text-zinc-800 transition-colors hover:bg-zinc-100"
          >
            <span className="flex items-center gap-2">
              {m.name}
              {m.tag && <span className="text-xs text-zinc-400">{m.tag}</span>}
            </span>
            {selected === m.name && <Check className="h-3.5 w-3.5 text-zinc-600" />}
          </button>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------ Card 3 ------------------------------ */
/* Research animation */

function ResearchUI() {
  const { typed, active, done, fade } = useResearchLoop()
  const typing = typed < QUERY.length

  return (
    <div className="px-6 pt-8">
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
        <div className={`w-fit max-w-full rounded-lg bg-zinc-100 px-3.5 py-2.5 text-sm text-zinc-800 transition-opacity duration-300 ${fade ? "opacity-0" : ""}`}>
          {QUERY.slice(0, typed)}
          {typing && <span className="ml-0.5 inline-block h-[14px] w-[2px] animate-pulse bg-zinc-400 align-middle" />}
        </div>

        <div className={`mt-4 flex min-h-[84px] flex-col gap-2 transition-opacity duration-300 ${fade ? "opacity-0" : ""}`}>
          {STEPS.map((step, i) => {
            const isDone = done.includes(i)
            const isActive = active === i && !isDone
            return (
              <div
                key={step.active}
                className={`flex items-center gap-2 text-sm transition-all duration-500 ease-out ${active >= i ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"}`}
              >
                <span className={`font-medium ${isDone ? "text-zinc-400" : isActive ? "animate-pulse text-zinc-900" : "text-zinc-400"}`}>
                  {isDone ? step.done : step.active}
                </span>
                {isDone && <span className="text-xs text-zinc-400">{step.detail}</span>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------ Card 4 ------------------------------ */
/* Candle chart + long position (TP / SL) */

function PredictionChartUI() {
  const W = 300
  const H = 175
  const MAX = 67000
  const MIN = 63300
  const y = (p: number) => 5 + ((MAX - p) / (MAX - MIN)) * 165

  const { entry, takeProfit, stopLoss, leverage, symbol } = TRADE
  const entryX = 14 + (CANDLES.length - 1) * 18
  const zoneW = W - entryX - 4
  const rr = ((takeProfit - entry) / (entry - stopLoss)).toFixed(2)

  return (
    <div className="px-6 pt-8">
      <div className="rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm">
        {/* Header */}
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-zinc-900">{symbol}</span>
            <span className="rounded bg-green-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-green-700">
              Long {leverage}x
            </span>
          </div>
          <span className="text-[10px] text-zinc-400">1H</span>
        </div>

        {/* Chart */}
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
          {/* grid */}
          {[0.2, 0.4, 0.6, 0.8].map((g) => (
            <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} stroke="#f4f4f5" strokeWidth="1" />
          ))}

          {/* TP zone */}
          <rect x={entryX} y={y(takeProfit)} width={zoneW} height={y(entry) - y(takeProfit)} fill="#16a34a" opacity="0.14" />
          {/* SL zone */}
          <rect x={entryX} y={y(entry)} width={zoneW} height={y(stopLoss) - y(entry)} fill="#e11d48" opacity="0.14" />

          {/* TP / Entry / SL lines */}
          <line x1={entryX} x2={W - 4} y1={y(takeProfit)} y2={y(takeProfit)} stroke="#16a34a" strokeWidth="1.2" />
          <line x1={entryX} x2={W - 4} y1={y(entry)} y2={y(entry)} stroke="#71717a" strokeWidth="1" strokeDasharray="3 3" />
          <line x1={entryX} x2={W - 4} y1={y(stopLoss)} y2={y(stopLoss)} stroke="#e11d48" strokeWidth="1.2" />

          {/* Predicted path */}
          <polyline
            points={`${entryX},${y(entry)} ${entryX + 40},${y(65300)} ${entryX + 75},${y(64900)} ${entryX + 130},${y(takeProfit)}`}
            fill="none"
            stroke="#a97142"
            strokeWidth="1.5"
            strokeDasharray="4 3"
            strokeLinecap="round"
          />

          {/* Candles */}
          {CANDLES.map((c, i) => {
            const x = 14 + i * 18
            const up = c.c >= c.o
            const color = up ? "#16a34a" : "#e11d48"
            const top = y(Math.max(c.o, c.c))
            const bottom = y(Math.min(c.o, c.c))
            return (
              <g key={i}>
                <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke={color} strokeWidth="1.2" />
                <rect x={x - 5} y={top} width="10" height={Math.max(bottom - top, 1.5)} rx="1.5" fill={color} />
              </g>
            )
          })}

          {/* Labels */}
          <text x={W - 8} y={y(takeProfit) + 11} textAnchor="end" fontSize="8" fontWeight="600" fill="#15803d">
            TP {usd(takeProfit)}
          </text>
          <text x={W - 8} y={y(entry) - 4} textAnchor="end" fontSize="8" fontWeight="600" fill="#52525b">
            Entry {usd(entry)}
          </text>
          <text x={W - 8} y={y(stopLoss) - 4} textAnchor="end" fontSize="8" fontWeight="600" fill="#be123c">
            SL {usd(stopLoss)}
          </text>
        </svg>

        {/* Footer */}
        <div className="mt-1 flex items-center justify-between text-[10px]">
          <span className="text-zinc-400">Risk / Reward</span>
          <span className="font-semibold text-zinc-900">1 : {rr}</span>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------ Card 5 ------------------------------ */
/* Predicted trade ticket */

function TradeTicketUI() {
  const { entry, toWin, roi, amount, symbol, leverage, takeProfit, stopLoss } = TRADE
  const pct = ((leverage - 1) / 124) * 100

  return (
    <div className="mx-6 space-y-2.5 rounded-2xl border border-zinc-200 bg-white p-3 text-xs shadow-sm">
      {/* Sell / Buy */}
      <div className="grid grid-cols-2 overflow-hidden rounded-lg font-bold">
        <div className="bg-zinc-100 p-2 text-left text-zinc-500">
          <span className="mb-0.5 block text-[8px] uppercase opacity-70">Sell</span>
          <div className="text-sm tracking-tighter">{usd(entry)}</div>
        </div>
        <div className="bg-blue-50 p-2 text-right text-blue-600">
          <span className="mb-0.5 block text-[8px] uppercase opacity-70">Buy</span>
          <div className="text-sm tracking-tighter">{usd(entry)}</div>
        </div>
      </div>

      {/* Amount */}
      <div>
        <div className="px-0.5 text-[9px] uppercase text-zinc-400">Amount</div>
        <div className="border-b border-zinc-200 py-2 text-right text-2xl text-zinc-900">${usd(amount)}</div>
      </div>

      {/* To win */}
      <div className="flex items-end justify-between">
        <div className="flex flex-col gap-0.5">
          <span className="text-zinc-900">To Win</span>
          <span className="text-zinc-400">
            +{roi}%
            <Info size={11} className="ml-1 inline text-zinc-300" />
          </span>
        </div>
        <span className="text-2xl text-green-600">${usd(toWin)}</span>
      </div>

      {/* Symbol / Leverage */}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Symbol">
          <span className="font-medium">{symbol}</span>
        </Field>

        <div className="space-y-1.5">
          <div className="px-0.5 text-[9px] uppercase tracking-wider text-zinc-400">Leverage</div>
          <div className="flex items-center gap-1.5">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-zinc-100 text-zinc-700">−</span>
            <div className="flex-1 text-center text-base font-bold tracking-tight text-zinc-900">
              {leverage}
              <span className="text-xs font-normal">x</span>
            </div>
            <span className="flex h-6 w-6 items-center justify-center rounded bg-zinc-100 text-zinc-700">+</span>
          </div>

          <div className="relative mx-1 my-2 h-[3px] rounded-full bg-zinc-200">
            <div className="absolute left-0 top-0 h-full rounded-full bg-zinc-900" style={{ width: `${pct}%` }} />
            {LEVERAGE_TICKS.map((v) => (
              <span
                key={v}
                className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-zinc-300 bg-white"
                style={{ left: `${((v - 1) / 124) * 100}%` }}
              />
            ))}
            <span
              className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-zinc-900 shadow"
              style={{ left: `${pct}%` }}
            />
          </div>

          <div className="flex justify-between px-1 text-[9px] text-zinc-400">
            {LEVERAGE_TICKS.map((v) => (
              <span key={v}>{v}x</span>
            ))}
          </div>
        </div>
      </div>

      {/* TP / SL */}
      <Field label="Take profit">{usd(takeProfit)}</Field>
      <Field label="Stop loss">{usd(stopLoss)}</Field>
    </div>
  )
}

/* ------------------------- Mobile carousel ------------------------- */

function useCarousel() {
  const trackRef = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)

  // active slide = the one whose centre is closest to the track centre
  const onScroll = () => {
    const el = trackRef.current
    if (!el) return
    const centre = el.scrollLeft + el.clientWidth / 2
    let best = 0
    let min = Infinity
    Array.from(el.children).forEach((child, i) => {
      const c = child as HTMLElement
      const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - centre)
      if (d < min) {
        min = d
        best = i
      }
    })
    setIndex(best)
  }

  const goTo = (i: number) => {
    const el = trackRef.current
    const slide = el?.children[i] as HTMLElement | undefined
    if (!el || !slide) return
    el.scrollTo({ left: slide.offsetLeft - (el.clientWidth - slide.offsetWidth) / 2, behavior: "smooth" })
  }

  return { trackRef, index, onScroll, goTo }
}

function CarouselControls({ count, index, goTo }: { count: number; index: number; goTo: (i: number) => void }) {
  const arrow = "flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-opacity disabled:opacity-30"

  return (
    <div className="mt-6 flex items-center justify-center gap-3 md:hidden">
      <button aria-label="Previous" disabled={index === 0} onClick={() => goTo(index - 1)} className={arrow}>
        <ArrowLeft className="h-4 w-4" />
      </button>

      <div className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-3 backdrop-blur">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            aria-label={`Go to card ${i + 1}`}
            onClick={() => goTo(i)}
            className={`h-2.5 rounded-full transition-all duration-300 ${i === index ? "w-9 bg-white" : "w-2.5 bg-white/25"}`}
          />
        ))}
      </div>

      <button aria-label="Next" disabled={index === count - 1} onClick={() => goTo(index + 1)} className={arrow}>
        <ArrowRight className="h-4 w-4" />
      </button>
    </div>
  )
}

/* ----------------------------- Section ----------------------------- */

export default function TradingSolution() {
  const { trackRef, index, onScroll, goTo } = useCarousel()

  return (
    <section className="relative isolate overflow-hidden bg-black px-5 py-20 text-white">
      <LavaBackground />

      {/* Headline */}
      <div className="relative mx-auto max-w-2xl text-center">
        <h2 className="text-3xl leading-tight tracking-tight md:text-5xl">
          Your{" "}
          <span className="theseason bg-[linear-gradient(135deg,#b8864a_0%,#d9a964_50%,#f0c987_100%)] bg-clip-text font-bold text-transparent">
            Trading Agent
          </span>
          <br />
          Should do all workflows in sec.
        </h2>
        <p className="mt-6 text-sm text-white/50 md:text-lg">
          <span className="text-white/80">
            Scans the market, deeply research, analysis, risk manage and execute it by you.
          </span>
        </p>
      </div>

      {/* Cards */}
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="relative -mx-5 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-[7vw] py-6 [scrollbar-width:none] md:mx-auto md:mt-14 md:grid md:max-w-6xl md:grid-cols-2 lg:grid-cols-3 md:gap-5 md:overflow-visible md:px-0 md:py-0 [&::-webkit-scrollbar]:hidden"
      >
        {/* 1 — Connect Binance */}
        <Card>
          <div className="pt-7">
            <CardText title="Connect Binance Futures.">
              Link your account with an API key &amp; secret in seconds.{" "}
              <span className="text-zinc-700">Trade straight from Richacle.. no withdrawal access needed.</span>
            </CardText>
          </div>
          <div className="mt-auto h-[270px] overflow-hidden pt-4" style={fadeBottom}>
            <ConnectBinanceUI />
          </div>
        </Card>

        {/* 2 — Models */}
        <Card>
          <div className="pt-7">
            <CardText title="Best Model for Every Market.">
              Choose between Claude, GPT, Gemini, Grok &amp; Deepseek in one place.{" "}
              <span className="text-zinc-700">Pick the model that fits the trade.. no more tab switching.</span>
            </CardText>
          </div>
          <div className="mt-auto h-[270px] overflow-hidden" style={fadeBottom}>
            <ModelSelectorUI />
          </div>
        </Card>

        {/* 3 — Research */}
        <Card>
          <ResearchUI />
          <div className="mt-auto pb-7">
            <CardText title="See What's Moving the Market.">
              Richacle reads news, socials &amp; price action in real time{" "}
              <span className="text-zinc-700">&amp; shows you exactly why a coin is moving.. not guesses.</span>
            </CardText>
          </div>
        </Card>

        {/* 4 — Chart + Long position */}
        <Card>
          <PredictionChartUI />
          <div className="mt-auto pb-7">
            <CardText title="See the Trade Before You Take It.">
              Live candles with your long entry, take profit &amp; stop loss drawn on the chart.{" "}
              <span className="text-zinc-700">Know your risk and reward at a glance.</span>
            </CardText>
          </div>
        </Card>

        {/* 5 — Setup */}
        <Card>
          <div className="pt-7">
            <CardText title="One-Click Trade Setup.">
              Oracle sets your entry, take profit, stop loss &amp; leverage.{" "}
              <span className="text-zinc-700">Review it &amp; accept with 1 simple click.</span>
            </CardText>
          </div>
          <div className="mt-6 h-[270px] overflow-hidden" style={fadeBottom}>
            <TradeTicketUI />
          </div>

          {TOOLS.map((t) => (
            <span
              key={t.name}
              className={`absolute ${t.pos} flex items-center gap-2 rounded-full border border-white bg-white/90 px-3.5 py-1.5 text-sm font-medium text-zinc-800 shadow-lg`}
            >
              <span className={`h-3 w-3 rounded-full ${t.dot}`} />
              {t.name}
            </span>
          ))}
        </Card>
      </div>

      <CarouselControls count={5} index={index} goTo={goTo} />
    </section>
  )
}