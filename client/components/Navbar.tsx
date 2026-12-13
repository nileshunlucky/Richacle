"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { Info, Copy, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const SERVER_IP = "15.252.188.100";
const API_BASE = "https://api.richacle.com";

// 👇 put YOUR Binance referral link here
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

interface NavbarProps {
  isVerified?: boolean;
}

export default function Navbar({ isVerified = false }: NavbarProps) {
  const pathname = usePathname();

  const [email, setEmail] = useState("");
  const [avatar, setAvatar] = useState("");
  const [username, setUsername] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [totalPnl, setTotalPnl] = useState(0);

  const [loading, setLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showMobileTip, setShowMobileTip] = useState(false);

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

  // Fetch user data (Binance keys, avatar, username)
  useEffect(() => {
    if (!email) return;

    const fetchUser = async () => {
      try {
        const res = await fetch(`${API_BASE}/user/${email}`);
        const data = await res.json();

        setApiKey(data?.binance?.apiKey ?? "");
        setApiSecret(data?.binance?.apiSecret ?? "");
        setAvatar(data?.avatar);
        setUsername(data?.username);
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

        await fetch(`${API_BASE}/add-user`, {
          method: "POST",
          body: form,
        });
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
    // Only on small screens
    if (window.innerWidth < 768) {
      setShowMobileTip((prev) => !prev);
    }
  };

  // Show only on /dashboard
  if (pathname !== "/dashboard") return null;

  return (
    <nav className="w-full bg-black">

      {/* Top bar */}
      <div className="flex justify-between md:px-12 px-3 py-3 h-12 items-center bg-transparent">
        {/* Logo */}
        
        <span className="font-bold md:text-3xl text-2xl flex items-center ">
         <img className="md:h-10 h-8" src="/logo.png" alt="logo"/>
       </span>

        {/* Balance + connect button */}
        <div className="relative">
          <div className="flex gap-2 items-center">
            {isVerified ? (
              <>
                <h1 className="p-1 px-3">
                  ${" "}
                  {new Intl.NumberFormat("en-US", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  }).format(totalPnl)}
                </h1>

                <button
                  onClick={handleOpenBinance}
                  className="flex cursor-pointer items-center gap-1 p-1 px-2"
                >
                  <p className="md:flex hidden">Binance</p>
                  <p className="flex md:hidden">
                    <BinanceIcon className="h-5 w-5 text-white" />
                  </p>
                </button>
              </>
            ) : (
              <div className="relative inline-flex">
  <button
    onClick={promptUpgrade}
    className="flex items-center cursor-pointer justify-center px-4 py-1.5 text-sm text-white transition-colors font-semibold"
  >
    Upgrade
  </button>

  <span className="absolute -top-0 -right-0 flex items-center justify-center">
    <span className="absolute w-5 h-5 bg-red-500 rounded-full"></span>
    <span className="relative text-xs">🎁</span>
  </span>
</div>
            )}

            <Link href="/dashboard?agent=true" className="md:hidden flex">
              Agent
            </Link>
          </div>

          {/* Small connect popover (no full-page overlay) */}
          <AnimatePresence>
            {isModalOpen && (
              <>
                {/* invisible layer: click outside to close */}
                <div className="fixed inset-0 z-40" onClick={() => setIsModalOpen(false)} />

                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="absolute right-0 top-full z-50 mt-2 w-[calc(100vw-1.5rem)] max-w-[320px] space-y-3.5 rounded-2xl bg-[#0d0d0d] p-4 text-white shadow-2xl"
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

                  {/* Referral */}
                  <p className="border-t border-white/5 pt-3 text-center text-xs text-white/40">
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
                  <p className=" text-center text-xs text-white/70">
                    Need any help or issue?{" "}
                    <a
                      href={GMAIL_LINK}
                      target="_blank"
                      rel="noopener noreferrer sponsored"
                      className="text-white underline decoration-white/50 underline-offset-2 hover:decoration-white"
                    >
                      Help & Support
                    </a>
                  </p>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      </div>
    </nav>
  );
}

// tiny class joiner (keeps this file self-contained)
function cn2(...classes: (string | false | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}