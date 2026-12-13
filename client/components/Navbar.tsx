"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Info, Copy, Loader2, Play, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import DemoVideoModal, { DEMO_VIDEO_URL } from "@/components/DemoVideoModal";

const SERVER_IP = "15.252.188.100";
const API_BASE = "https://api.richacle.com";

const BINANCE_REF_LINK = "https://www.binance.com/register?ref=YCOBTLY6";
const GMAIL_LINK = "mailto:richacle.ai@gmail.com";

const BinanceIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M16.624 13.9202l2.7175 2.7154-7.353 7.353-7.353-7.352 2.7175-2.7164 4.6355 4.6595 4.6356-4.6595zm4.6366-4.6366L24 12l-2.7154 2.7164L18.5682 12l2.6924-2.7164zm-9.272.001l2.7163 2.6914-2.7164 2.7174v-.001L9.2721 12l2.7164-2.7154zm-9.2722-.001L5.4088 12l-2.6914 2.6924L0 12l2.7164-2.7164zM11.9885.0115l7.353 7.329-2.7174 2.7154-4.6356-4.6356-4.6355 4.6595-2.7174-2.7154 7.353-7.353z" />
  </svg>
);

const fieldClass =
  "w-full rounded-lg bg-white/5 px-3 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/25 focus:bg-white/10";
const labelClass = "px-1 text-[11px] uppercase tracking-wider text-white/40";
const navBtnClass =
  "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white";

interface NavbarProps {
  isVerified?: boolean;
}

export default function Navbar({ isVerified = false }: NavbarProps) {
  const pathname = usePathname();

  const [email, setEmail] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [totalPnl, setTotalPnl] = useState(0);

  const [loading, setLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showMobileTip, setShowMobileTip] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);

  // Get user session
  useEffect(() => {
    const getUser = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setEmail(session?.user?.email || "");
    };
    getUser();
  }, []);

  // Fetch user data (Binance keys)
  useEffect(() => {
    if (!email) return;

    const fetchUser = async () => {
      try {
        const res = await fetch(`${API_BASE}/user/${email}`);
        const data = await res.json();
        setApiKey(data?.binance?.apiKey ?? "");
        setApiSecret(data?.binance?.apiSecret ?? "");
      } catch (error) {
        console.error("Failed to fetch user:", error);
      }
    };

    fetchUser();
  }, [email]);

  // Fetch balance
  useEffect(() => {
    if (!email) return;

    const fetchBalance = async () => {
      try {
        if (apiKey && apiSecret) {
          const form = new FormData();
          form.append("email", email);

          const res = await fetch(`${API_BASE}/api/balance`, {
            method: "POST",
            body: form,
          });
          const data = await res.json();

          setTotalPnl(
            data?.equity !== undefined && data?.equity !== null
              ? Number(data.equity)
              : 0
          );
        } else {
          setTotalPnl(0);
        }
      } catch (error) {
        console.error("Failed to fetch balance:", error);
      }
    };

    fetchBalance();
  }, [email, apiKey, apiSecret]);

  // Register user in backend
  useEffect(() => {
    if (!email) return;

    const addUserToBackend = async () => {
      try {
        const form = new FormData();
        form.append("email", email);
        await fetch(`${API_BASE}/add-user`, { method: "POST", body: form });
      } catch (err) {
        console.error("Failed to add user:", err);
      }
    };

    addUserToBackend();
  }, [email]);

  // Close the popover with Escape
  useEffect(() => {
    if (!isModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isModalOpen]);

  const promptUpgrade = () => {
    toast("Upgrade your plan to connect Binance.");
    window.location.href = `https://mellvitta.vercel.app/pricing?email=${encodeURIComponent(email)}`;
  };

  const handleOpenBinance = () => {
    if (!isVerified) {
      promptUpgrade();
      return;
    }
    setIsModalOpen((v) => !v);
  };

  const openDemo = () => {
    setIsModalOpen(false);
    setDemoOpen(true);
  };

  const handleConnectBinance = async () => {
    if (!isVerified) {
      promptUpgrade();
      return;
    }
    if (!email) {
      toast.error("Not authenticated");
      return;
    }
    if (!apiKey || !apiSecret) {
      toast.error("Missing API key or secret");
      return;
    }

    try {
      setLoading(true);

      const form = new FormData();
      form.append("email", email);
      form.append("apiKey", apiKey);
      form.append("apiSecret", apiSecret);

      const res = await fetch(`${API_BASE}/api/binance`, {
        method: "POST",
        body: form,
      });

      if (res.status === 403) {
        promptUpgrade();
        return;
      }
      if (res.ok) {
        toast("Binance Connected");
        setIsModalOpen(false);
      } else if (res.status === 401) {
        toast.error("Invalid Binance API Key or Secret");
      } else {
        toast.error("Could not connect Binance");
      }
    } catch {
      toast.error("Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  const toggleMobileTip = () => {
    if (window.innerWidth < 768) setShowMobileTip((prev) => !prev);
  };

  // Show only on /dashboard
  if (pathname !== "/dashboard") return null;

  return (
    <nav className="w-full bg-black">
      {/* Top bar */}
      <div className="flex h-12 items-center justify-between bg-transparent px-3 py-3 md:px-12">
        {/* Logo */}
        <img className="h-8 md:h-10" src="/logo.png" alt="Richacle" />

        {/* Right side */}
        <div className="relative">
          <div className="flex items-center gap-1 sm:gap-2">
            {/* Demo (visible for everyone) */}
            <motion.button
              type="button"
              onClick={openDemo}
              aria-label="Watch demo"
              whileTap={{ scale: 0.95 }}
              className={`${navBtnClass} h-8 w-8 bg-white/[0.06] md:h-auto md:w-auto md:px-3.5 md:py-1.5`}
            >
              <Play size={13} className="fill-white text-white" />
              <span className="hidden md:inline">Demo</span>
            </motion.button>

            {isVerified ? (
              <>
                <span className="px-2 text-sm font-medium tabular-nums sm:px-3 sm:text-base">
                  ${" "}
                  {new Intl.NumberFormat("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }).format(totalPnl)}
                </span>

                <button
                  type="button"
                  onClick={handleOpenBinance}
                  aria-label="Connect Binance"
                  aria-expanded={isModalOpen}
                  className={`${navBtnClass} px-2 py-1.5 md:px-3.5`}
                >
                  <span className="hidden md:inline">Binance</span>
                  <BinanceIcon className="h-5 w-5 text-white md:hidden" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={promptUpgrade}
                className="relative inline-flex cursor-pointer items-center justify-center rounded-full px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white/10"
              >
                Upgrade
                <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[11px]">
                  🎁
                </span>
              </button>
            )}

            <Link
              href="/dashboard?agent=true"
              className={`${navBtnClass} px-2 py-1.5 md:hidden`}
            >
              Agent
            </Link>
          </div>

          {/* Connect popover */}
          <AnimatePresence>
            {isModalOpen && (
              <>
                {/* click-outside layer */}
                <div className="fixed inset-0 z-40" onClick={() => setIsModalOpen(false)} />

                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 top-full z-50 mt-2 w-[calc(100vw-1.5rem)] max-w-[320px] space-y-3.5 rounded-2xl bg-[#0d0d0d] p-4 text-white shadow-2xl ring-1 ring-white/[0.06]"
                >
                  {/* Header */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <BinanceIcon className="h-4 w-4 text-white" />
                      <h2 className="text-sm font-semibold">Connect Binance Futures</h2>
                    </div>
                    <button
                      onClick={() => setIsModalOpen(false)}
                      aria-label="Close"
                      className="cursor-pointer text-white/40 transition-colors hover:text-white"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* API key */}
                  <div className="space-y-1.5">
                    <label className={labelClass}>API key</label>
                    <input
                      type="text"
                      autoComplete="off"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder="Paste your API key"
                      className={fieldClass}
                    />
                  </div>

                  {/* Secret key */}
                  <div className="space-y-1.5">
                    <label className={labelClass}>Secret key</label>
                    <input
                      type="password"
                      autoComplete="off"
                      value={apiSecret}
                      onChange={(e) => setApiSecret(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleConnectBinance()}
                      placeholder="Paste your API secret"
                      className={fieldClass}
                    />
                  </div>

                  {/* IP address */}
                  <div className="space-y-1.5">
                    <label className={cn2(labelClass, "flex items-center gap-1.5")}>
                      Whitelist this IP
                      <Tooltip open={showMobileTip || undefined}>
                        <TooltipTrigger asChild>
                          <button type="button" className="outline-none">
                            <Info
                              onClick={toggleMobileTip}
                              size={12}
                              className="text-white/30 transition-colors hover:text-white/70"
                            />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>Copy this IP to Binance&apos;s IP restriction setting.</p>
                        </TooltipContent>
                      </Tooltip>
                    </label>

                    <div
                      onClick={() => {
                        navigator.clipboard.writeText(SERVER_IP);
                        toast("IP copied");
                      }}
                      className="flex cursor-pointer items-center justify-between rounded-lg bg-white/5 px-3 py-2.5 text-sm transition-colors hover:bg-white/10"
                    >
                      <span className="text-white/90">{SERVER_IP}</span>
                      <Copy size={14} className="text-white/40" />
                    </div>
                  </div>

                  {/* Connect */}
                  <button
                    onClick={handleConnectBinance}
                    disabled={loading}
                    className="flex w-full cursor-pointer items-center justify-center rounded-lg bg-white py-2.5 text-sm font-semibold text-black transition-all hover:bg-white/90 active:scale-[0.98] disabled:opacity-60"
                  >
                    {loading ? <Loader2 size={16} className="animate-spin" /> : "Connect"}
                  </button>

                  {/* Footer links */}
                  <div className="space-y-2 border-t border-white/5 pt-3 text-center text-xs text-white/50">
                    <p>
                      No Binance account?{" "}
                      <a
                        href={BINANCE_REF_LINK}
                        target="_blank"
                        rel="noopener noreferrer sponsored"
                        className="text-white underline decoration-white/30 underline-offset-2 hover:decoration-white"
                      >
                        Create one free
                      </a>
                    </p>
                    <p>
                      Need help?{" "}
                      <a
                        href={GMAIL_LINK}
                        className="text-white underline decoration-white/30 underline-offset-2 hover:decoration-white"
                      >
                        Support
                      </a>{" "}
                      ·{" "}
                      <button
                        type="button"
                        onClick={openDemo}
                        className="cursor-pointer text-white underline decoration-white/30 underline-offset-2 hover:decoration-white"
                      >
                        Watch step-by-step demo
                      </button>
                    </p>
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Shared demo video modal */}
      <DemoVideoModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        videoUrl={DEMO_VIDEO_URL}
      />
    </nav>
  );
}

// tiny class joiner (keeps this file self-contained)
function cn2(...classes: (string | false | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}