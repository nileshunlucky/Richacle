"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  ChevronDown,
  LoaderCircle,
  Play,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { AnimatePresence, motion, type Variants } from "framer-motion";

/* ───────────────────────── Config & Types ───────────────────────── */

// Google Drive requires the `/preview` embed endpoint (must be shared as "Anyone with the link")
const DEMO_VIDEO_URL =
  "https://drive.google.com/file/d/1kaiDmrSbNvOliF6XHrtIC7oXBUeulSUt/preview";

type ModelItem = {
  id: string;
  name: string;
  provider: string;
  tag?: string;
};

/* ───────────────────────── Data ───────────────────────── */

const headlineModels = [
  {
    name: "Claude",
    src: "https://uxwing.com/wp-content/themes/uxwing/download/brands-and-social-media/claude-ai-icon.png",
  },
  {
    name: "ChatGPT",
    src: "https://static.vecteezy.com/system/resources/previews/021/059/825/non_2x/chatgpt-logo-chat-gpt-icon-on-green-background-free-vector.jpg",
  },
  {
    name: "Grok",
    src: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRnofBe_ykNgODhdbHQ2hXqiDuYXJXdWHoNgfXFxB_0Jw&s=10",
  },
  {
    name: "Gemini",
    src: "https://cdn-new.godofprompt.dev/admin-media/tools/9237071d-c71e-41d1-ac52-2ffaf374c503.png",
  },
  {
    name: "DeepSeek",
    src: "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/ba/Deepseek-logo-icon.svg/960px-Deepseek-logo-icon.svg.png?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail",
  },
];

const MODELS: ModelItem[] = [
  { id: "auto", name: "Auto", provider: "Richacle", tag: "Suggested" },

  // Anthropic
  { id: "claude-fable-5.2", name: "Claude Fable 5.2", provider: "Anthropic" },
  { id: "claude-opus-5.5", name: "Claude Opus 5.5", provider: "Anthropic" },
  { id: "claude-sonnet-5.5", name: "Claude Sonnet 5.5", provider: "Anthropic" },
  { id: "claude-haiku-5.5", name: "Claude Haiku 5.5", provider: "Anthropic" },

  // OpenAI
  { id: "gpt-6.2-astra-pro", name: "GPT-6.2 Astra Pro", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-sol-pro", name: "GPT-6.2 Sol Pro", provider: "OpenAI", tag: "New" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "OpenAI", tag: "New" },

  // Google
  { id: "gemini-4-neon", name: "Gemini 4 Neon", provider: "Google", tag: "New" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", provider: "Google" },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", provider: "Google" },
  { id: "gemini-4-argon", name: "Gemini 4 Argon", provider: "Google" },

  // xAI
  { id: "grok-4.7", name: "Grok 4.7", provider: "xAI" },
  { id: "grok-4.6", name: "Grok 4.6", provider: "xAI" },

  // Other labs
  { id: "deepseek-v4-pro-0813", name: "DeepSeek V4 Pro", provider: "DeepSeek" },
  { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", provider: "DeepSeek" },
  { id: "qwen4-max", name: "Qwen4 Max", provider: "Alibaba", tag: "New" },
  { id: "kimi-k3.1-pro", name: "Kimi K3.1 Pro", provider: "Moonshot" },
  { id: "glm-5.3", name: "GLM 5.3", provider: "Z.ai" },
  { id: "mistral-large-4-0", name: "Mistral Large 4", provider: "Mistral" },
];

const PROVIDER_STYLES: Record<string, string> = {
  Richacle: "from-red-500 to-red-800",
  Anthropic: "from-amber-400 to-orange-600",
  OpenAI: "from-emerald-400 to-emerald-700",
  Google: "from-sky-400 to-blue-600",
  xAI: "from-zinc-400 to-zinc-700",
  DeepSeek: "from-indigo-400 to-indigo-700",
  Alibaba: "from-violet-400 to-purple-700",
  Moonshot: "from-cyan-400 to-teal-600",
  "Z.ai": "from-slate-400 to-slate-700",
  Mistral: "from-orange-400 to-red-600",
};

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

/* ───────────────────── Entrance variants ───────────────────── */

const container: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.15 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 28, filter: "blur(10px)" },
  show: {
    opacity: 1,
    y: 0,
    filter: "blur(0px)",
    transition: { duration: 0.9, ease: EASE },
  },
};

/* ───────────────────────── Static Red Dark Background ───────────────────────── */

const staticBlobs = [
  "-bottom-40 left-[2%] h-80 w-80 bg-red-900/70 blur-[110px] sm:h-[26rem] sm:w-[26rem]",
  "-bottom-48 left-[28%] h-96 w-96 bg-red-800/55 blur-[120px] sm:h-[30rem] sm:w-[30rem]",
  "-bottom-44 right-[18%] h-80 w-80 bg-[#7a0f1a]/60 blur-[110px] sm:h-[26rem] sm:w-[26rem]",
  "-bottom-36 -right-10 h-72 w-72 bg-red-950/80 blur-[100px] sm:h-96 sm:w-96",
  "-bottom-28 left-[40%] h-44 w-44 bg-[#a3121f]/45 blur-[80px] sm:h-56 sm:w-56",
];

function StaticRedBackground() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_90%_50%_at_50%_112%,rgba(127,29,29,0.65)_0%,rgba(80,12,16,0.42)_35%,rgba(40,6,8,0.18)_62%,transparent_82%)]" />

      {staticBlobs.map((cls, i) => (
        <div
          key={i}
          className={`absolute rounded-full mix-blend-screen ${cls}`}
        />
      ))}

      <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-red-900/55 via-red-950/20 to-transparent" />
      <div className="absolute inset-x-0 top-0 h-2/3 bg-gradient-to-b from-black via-black/80 to-transparent" />
    </div>
  );
}

/* ───────────────────────── Apple-Style 9:16 Demo Video Modal ───────────────────────── */

function DemoVideoModal({
  open,
  onClose,
  videoUrl,
}: {
  open: boolean;
  onClose: () => void;
  videoUrl: string;
}) {
  const [loaded, setLoaded] = useState(false);

  // Convert Google Drive `/view` links automatically to `/preview` if needed
  const embedUrl = useMemo(() => {
    const driveMatch = videoUrl.match(/drive\.google\.com\/file\/d\/([^/]+)/);
    if (driveMatch?.[1]) {
      return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
    }
    return videoUrl;
  }, [videoUrl]);

  const isDirectVideo = /\.(mp4|webm|ogg)(\?.*)?$/i.test(embedUrl);

  useEffect(() => {
    if (!open) {
      setLoaded(false);
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Richacle Product Demo"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25, ease: EASE }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-2xl"
        >
          {/* Sized for 9:16 vertical video so it fits cleanly within viewport height */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16, filter: "blur(8px)" }}
            animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.96, y: 10, filter: "blur(6px)" }}
            transition={{ type: "spring", stiffness: 360, damping: 32, mass: 0.8 }}
            onClick={(e) => e.stopPropagation()}
            className="relative flex w-full max-w-[min(360px,88vw)] flex-col overflow-hidden rounded-[30px] bg-[#141416]/90 p-2.5 shadow-[0_32px_100px_-16px_rgba(0,0,0,0.95),0_0_80px_-20px_rgba(153,27,27,0.4)] ring-1 ring-white/[0.12] backdrop-blur-3xl sm:max-w-[390px]"
          >
            {/* Minimal Apple-style Top Bar */}
            <div className="flex items-center justify-between px-2.5 pb-2.5 pt-1">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-red-500/90" />
                <span className="text-xs font-medium tracking-tight text-white/80">
                  Richacle (step by step process, how to use)
                </span>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close demo video"
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/[0.08] text-white/70 transition-all hover:bg-white/[0.16] hover:text-white active:scale-95"
              >
                <X size={15} strokeWidth={2.2} />
              </button>
            </div>

            {/* 9:16 Vertical Video Frame */}
            <div className="relative aspect-[9/16] max-h-[78svh] w-full overflow-hidden rounded-[22px] bg-black ring-1 ring-white/[0.08]">
              {!loaded && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <LoaderCircle size={24} className="animate-spin text-white/50" />
                </div>
              )}

              {isDirectVideo ? (
                <video
                  src={embedUrl}
                  controls
                  autoPlay
                  playsInline
                  preload="metadata"
                  onLoadedData={() => setLoaded(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <iframe
                  src={embedUrl}
                  title="Richacle Product Demo"
                  allow="autoplay; fullscreen; picture-in-picture"
                  allowFullScreen
                  onLoad={() => setLoaded(true)}
                  className="h-full w-full border-0"
                />
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ───────────────────────── Model picker ───────────────────────── */

function ProviderBadge({ model, size = "md" }: { model: ModelItem; size?: "sm" | "md" }) {
  const small = size === "sm";
  return (
    <span
      className={`flex shrink-0 items-center justify-center bg-gradient-to-br font-semibold text-white ${
        small ? "h-[18px] w-[18px] rounded-[6px] text-[10px]" : "h-8 w-8 rounded-[10px] text-sm"
      } ${PROVIDER_STYLES[model.provider] ?? "from-zinc-500 to-zinc-700"}`}
    >
      {model.id === "auto" ? <Sparkles size={small ? 11 : 16} /> : model.provider[0]}
    </span>
  );
}

function ModelPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [placement, setPlacement] = useState<"top" | "bottom">("top");
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = MODELS.find((m) => m.id === value) ?? MODELS[0];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MODELS;
    return MODELS.filter((m) =>
      `${m.name} ${m.provider} ${m.tag ?? ""}`.toLowerCase().includes(q)
    );
  }, [query]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const toggle = () => {
    if (open) return close();
    const rect = wrapRef.current?.getBoundingClientRect();
    setPlacement(rect && rect.top > 440 ? "top" : "bottom");
    setActive(Math.max(0, MODELS.findIndex((m) => m.id === value)));
    setOpen(true);
  };

  const pick = (m?: ModelItem) => {
    if (!m) return;
    onChange(m.id);
    close();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector(`[data-idx="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(filtered[active]);
    }
  };

  const fromTop = placement === "top";

  return (
    <div ref={wrapRef} className="relative z-20">
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-2 rounded-full py-1.5 pl-2 pr-3 text-xs text-white/90 transition-colors sm:text-sm"
      >
        <span className="max-w-[9.5rem] truncate sm:max-w-none">{selected.name}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ duration: 0.3, ease: EASE }}>
          <ChevronDown size={14} className="text-white/60" />
        </motion.span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: fromTop ? 8 : -8, filter: "blur(6px)" }}
            animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.97, y: fromTop ? 6 : -6, filter: "blur(4px)" }}
            transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.7 }}
            style={{ transformOrigin: fromTop ? "bottom left" : "top left" }}
            className={`absolute left-0 z-50 w-[min(23rem,calc(100vw-3rem))] overflow-hidden rounded-[22px] border-0 bg-[#1c1c1e]/95 shadow-[0_24px_80px_-12px_rgba(0,0,0,0.9)] ring-1 ring-white/[0.08] backdrop-blur-2xl ${
              fromTop ? "bottom-full mb-3" : "top-full mt-3"
            }`}
          >
            <div className="bg-black p-2.5 pb-1.5">
              <div className="flex items-center gap-2 rounded-xl bg-black px-3 py-2 transition-colors focus-within:bg-white/[0.12]">
                <Search size={16} className="shrink-0 text-white/45" />
                <input
                  autoFocus
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onSearchKey}
                  placeholder="Search models"
                  spellCheck={false}
                  className="w-full border-0 bg-transparent text-[15px] text-white outline-none placeholder:text-white/40 focus:ring-0"
                />
                <AnimatePresence>
                  {query && (
                    <motion.button
                      type="button"
                      initial={{ opacity: 0, scale: 0.6 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.6 }}
                      transition={{ duration: 0.15 }}
                      onClick={() => {
                        setQuery("");
                        setActive(0);
                      }}
                      aria-label="Clear search"
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/30 text-black"
                    >
                      <X size={10} strokeWidth={3} />
                    </motion.button>
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div
              ref={listRef}
              role="listbox"
              className="max-h-[min(20rem,38svh)] overflow-y-auto overscroll-contain bg-black px-1.5 pb-1.5 [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]"
            >
              {filtered.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-[15px] font-medium text-white/80">No models found</p>
                  <p className="mt-1 text-sm text-white/40">Try a different name or provider.</p>
                </div>
              ) : (
                filtered.map((m, i) => {
                  const showHeader =
                    m.id !== "auto" && (i === 0 || filtered[i - 1].provider !== m.provider);
                  const isSelected = m.id === value;
                  return (
                    <React.Fragment key={m.id}>
                      {showHeader && (
                        <div className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-white/35">
                          {m.provider}
                        </div>
                      )}
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-idx={i}
                        onClick={() => pick(m)}
                        onMouseEnter={() => setActive(i)}
                        className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                          active === i ? "bg-white/10" : "bg-transparent"
                        }`}
                      >
                        <span className="min-w-0 flex-1 cursor-pointer truncate text-[15px] text-white">
                          {m.name}
                        </span>
                        {m.tag && (
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                              m.tag === "New"
                                ? "bg-red-500/20 text-red-300"
                                : "bg-white/10 text-white/60"
                            }`}
                          >
                            {m.tag}
                          </span>
                        )}
                        {isSelected && <Check size={16} strokeWidth={2.5} className="shrink-0 text-white" />}
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ───────────────────────── Hero ───────────────────────── */

export default function Hero() {
  const [prompt, setPrompt] = useState("");
  const [loading] = useState(false);
  const [index, setIndex] = useState(0);
  const [model, setModel] = useState("claude-haiku-5.5");
  const [demoOpen, setDemoOpen] = useState(false);

  useEffect(() => {
    const id = setInterval(() => {
      setIndex((i) => (i + 1) % headlineModels.length);
    }, 2500);
    return () => clearInterval(id);
  }, []);

  const current = headlineModels[index];

  return (
    <main className="relative isolate flex min-h-svh w-full flex-col overflow-hidden bg-black text-white">
      <StaticRedBackground />

      <motion.section
        variants={container}
        initial="hidden"
        animate="show"
        className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-7 px-4 py-12 text-center sm:gap-10 sm:px-6"
      >
        {/* Headline */}
        <motion.h1
          variants={item}
          className="mb-7 text-3xl font-semibold md:text-6xl"
        >
          <span className="block whitespace-nowrap">
            Your{" "}
            <span className="bg-[linear-gradient(135deg,#b8864a_0%,#d9a964_50%,#f0c987_100%)] bg-clip-text font-bold text-transparent">
              Crypto AI
            </span>{" "}
            Trading
          </span>
          <span className="block whitespace-nowrap">
            Agent using{" "}
            <motion.span
              layout
              transition={{ duration: 0.4, ease: EASE }}
              className="inline-flex h-[1.25em] items-center overflow-hidden align-middle"
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={current.name}
                  initial={{ y: "110%", opacity: 0 }}
                  animate={{ y: "0%", opacity: 1 }}
                  exit={{ y: "-110%", opacity: 0 }}
                  transition={{ duration: 0.45, ease: EASE }}
                  className="inline-flex items-center gap-[0.3em] whitespace-nowrap"
                >
                  <span className="flex h-[1em] w-[1em] shrink-0 items-center justify-center">
                    <img
                      src={current.src}
                      alt={current.name}
                      className="h-full w-full rounded-[0.25em] object-contain"
                      draggable={false}
                    />
                  </span>
                  <span>{current.name}</span>
                </motion.span>
              </AnimatePresence>
            </motion.span>
          </span>
        </motion.h1>

        {/* CTAs */}
        <motion.div
          variants={item}
          className="flex w-full max-w-sm items-center justify-center gap-3 sm:w-auto sm:max-w-none sm:gap-4"
        >
          <motion.div
            className="flex flex-1 sm:flex-none"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.97 }}
            transition={{ type: "spring", stiffness: 400, damping: 24 }}
          >
            <Link
              href="/dashboard"
              className="inline-flex w-full items-center justify-center rounded-full bg-white px-6 py-3 text-sm font-medium text-black transition-colors hover:bg-white/90 sm:px-8 sm:text-base"
            >
              Get started
            </Link>
          </motion.div>

          <motion.div
            className="flex flex-1 sm:flex-none"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.97 }}
            transition={{ type: "spring", stiffness: 400, damping: 24 }}
          >
            <button
              type="button"
              onClick={() => setDemoOpen(true)}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-white/[0.05] px-6 py-3 text-sm font-medium text-white backdrop-blur-xl transition-colors hover:bg-white/[0.10] sm:px-8 sm:text-base"
            >
              <Play size={14} className="fill-white text-white" />
              <span>Watch Demo</span>
            </button>
          </motion.div>
        </motion.div>

        {/* Prompt box */}
        <motion.div variants={item} className="w-full max-w-3xl text-left">
          <div className="rounded-3xl bg-black/80 p-5 shadow-[0_0_70px_-10px_rgba(153,27,27,0.40)] backdrop-blur-xl sm:p-7">
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask Richacle about a crypto, market, or news..."
              className="w-full resize-none border-0 bg-transparent text-base leading-relaxed text-white outline-none placeholder:text-white/50 focus:ring-0 sm:text-lg"
            />

            <div className="mt-3 flex items-center justify-between gap-3">
              <ModelPicker value={model} onChange={setModel} />

              <Link href="/dashboard" aria-label="Send prompt">
                <motion.span
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.92 }}
                  transition={{ type: "spring", stiffness: 400, damping: 20 }}
                  className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-white text-black sm:h-12 sm:w-12"
                >
                  {loading ? (
                    <LoaderCircle size={20} className="animate-spin" />
                  ) : (
                    <ArrowUp size={20} strokeWidth={2.5} />
                  )}
                </motion.span>
              </Link>
            </div>
          </div>
        </motion.div>
      </motion.section>

      {/* Apple-Style 9:16 Video Modal */}
      <DemoVideoModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        videoUrl={DEMO_VIDEO_URL}
      />
    </main>
  );
}