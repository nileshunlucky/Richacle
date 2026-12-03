"use client"

import { motion, useReducedMotion } from "framer-motion"

/**
 * Dark red lava glow for the bottom of the agent panel.
 * Place it as the first child of a `relative isolate` container.
 * It sits behind the content (-z-10) and ignores pointer events.
 */

const BLOBS = [
  {
    className: "-bottom-24 -left-16 h-56 w-56 bg-red-900/70 blur-[80px]",
    x: [0, 60, -20, 0], y: [0, -40, 15, 0], scale: [1, 1.3, 0.9, 1], duration: 14,
  },
  {
    className: "-bottom-28 left-[30%] h-64 w-64 bg-red-800/55 blur-[90px]",
    x: [0, -50, 40, 0], y: [0, -50, -10, 0], scale: [1, 0.85, 1.3, 1], duration: 18,
  },
  {
    className: "-bottom-24 -right-14 h-56 w-56 bg-[#7a0f1a]/60 blur-[80px]",
    x: [0, -40, 30, 0], y: [0, -35, 10, 0], scale: [1, 1.25, 0.95, 1], duration: 16,
  },
  {
    // deep crimson core
    className: "-bottom-16 left-[38%] h-32 w-32 bg-[#a3121f]/45 blur-[60px]",
    x: [0, 70, -60, 0], y: [0, -25, -5, 0], scale: [1, 1.5, 0.8, 1], duration: 11,
  },
]

export default function AgentLava() {
  const reduce = useReducedMotion()

  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-3/5 overflow-hidden">
      {/* breathing base glow */}
      <motion.div
        className="absolute inset-0 bg-[radial-gradient(ellipse_120%_55%_at_50%_112%,rgba(127,29,29,0.7)_0%,rgba(80,12,16,0.45)_38%,rgba(40,6,8,0.18)_65%,transparent_85%)]"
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
        className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-red-900/55 via-red-950/20 to-transparent"
        animate={reduce ? undefined : { opacity: [0.6, 1, 0.6] }}
        transition={{ duration: 5, repeat: Infinity, ease: "easeInOut" }}
      />

      {/* fade the top so the glow only lives at the bottom */}
      <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-black to-transparent" />
    </div>
  )
}