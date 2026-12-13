"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";

// Direct .mp4 (in /public or CDN) gives the custom auto-hiding controls.
// Google Drive links still work as a fallback iframe.
export const DEMO_VIDEO_URL = "/demo.mp4";

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

// never squashed: inner height = (width - 16px padding) * 16/9 <= 82svh.
const CARD_WIDTH = "min(400px, 88vw, calc(82svh * 9 / 16 + 16px))";
  
function formatTime(sec: number) {  
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function DemoVideoModal({
  open,
  onClose,
  videoUrl = DEMO_VIDEO_URL,
}: {
  open: boolean;
  onClose: () => void;
  videoUrl?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [loaded, setLoaded] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);

  const embedUrl = useMemo(() => {
    const driveMatch = videoUrl.match(/drive\.google\.com\/file\/d\/([^/]+)/);
    if (driveMatch?.[1]) {
      return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
    }
    return videoUrl;
  }, [videoUrl]);

  const isDriveEmbed = /drive\.google\.com/.test(embedUrl);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(
    (isCurrentlyPlaying: boolean) => {
      clearHideTimer();
      if (!isCurrentlyPlaying) {
        setControlsVisible(true);
        return;
      }
      hideTimerRef.current = setTimeout(() => setControlsVisible(false), 2500);
    },
    [clearHideTimer]
  );

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleAutoHide(playing);
  }, [playing, scheduleAutoHide]);

  const handleSurfaceTap = () => {
    if (controlsVisible && playing) {
      clearHideTimer();
      setControlsVisible(false);
    } else {
      revealControls();
    }
  };

  const togglePlay = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const toggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    revealControls();
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const v = videoRef.current;
    if (!v || !duration) return;
    const nextTime = (Number(e.target.value) / 100) * duration;
    v.currentTime = nextTime;
    setProgress(nextTime);
    revealControls();
  };

  useEffect(() => {
    if (!open) {
      clearHideTimer();
      setLoaded(false);
      setPlaying(true);
      setProgress(0);
      setControlsVisible(true);
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
      if (e.key === " " && !isDriveEmbed) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      clearHideTimer();
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, clearHideTimer, isDriveEmbed, togglePlay]);

  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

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
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4 backdrop-blur-2xl"
        >
          {/* Card: width follows height so the frame stays a true 9:16 */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16, filter: "blur(8px)" }}
            animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.96, y: 10, filter: "blur(6px)" }}
            transition={{ type: "spring", stiffness: 360, damping: 32, mass: 0.8 }}
            onClick={(e) => e.stopPropagation()}
            style={{ width: CARD_WIDTH }}
            className="relative flex flex-col overflow-hidden rounded-[32px] bg-[#141416] p-2 shadow-[0_32px_100px_-16px_rgba(0,0,0,0.95)] ring-1 ring-white/[0.1]"
          >
            {/* Exact 9:16 viewport (no max-h, so the ratio never breaks) */}
            <div
              onClick={!isDriveEmbed ? handleSurfaceTap : undefined}
              className="relative aspect-[9/16] w-full cursor-pointer select-none overflow-hidden rounded-[24px] bg-black"
            >
              {!loaded && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                  <LoaderCircle size={24} className="animate-spin text-white/50" />
                </div>
              )}

              {isDriveEmbed ? (
                <>
                  <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent p-3.5">
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-red-500/90" />
                      <span className="text-xs font-medium text-white/90">Richacle Demo</span>
                    </div>
                    <button
                      type="button"
                      onClick={onClose}
                      aria-label="Close demo video"
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white/80 backdrop-blur-xl transition-colors hover:bg-black/80 hover:text-white"
                    >
                      <X size={15} strokeWidth={2.2} />
                    </button>
                  </div>

                  <iframe
                    src={embedUrl}
                    title="Richacle Product Demo"
                    allow="autoplay; fullscreen; picture-in-picture"
                    allowFullScreen
                    onLoad={() => setLoaded(true)}
                    className="h-full w-full border-0"
                  />
                </>
              ) : (
                <>
                  <video
                    ref={videoRef}
                    src={embedUrl}
                    autoPlay
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(e) => {
                      setDuration(e.currentTarget.duration);
                      setLoaded(true);
                    }}
                    onPlay={() => {
                      setPlaying(true);
                      scheduleAutoHide(true);
                    }}
                    onPause={() => {
                      setPlaying(false);
                      clearHideTimer();
                      setControlsVisible(true);
                    }}
                    onEnded={() => {
                      setPlaying(false);
                      clearHideTimer();
                      setControlsVisible(true);
                    }}
                    onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime)}
                    className="h-full w-full object-contain"
                  />

                  <motion.div
                    initial={false}
                    animate={{ opacity: controlsVisible ? 1 : 0 }}
                    transition={{ duration: 0.35, ease: EASE }}
                    className={`absolute inset-0 z-20 flex flex-col justify-between ${
                      controlsVisible ? "pointer-events-auto" : "pointer-events-none"
                    }`}
                  >
                    {/* Header */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-between bg-gradient-to-b from-black/75 via-black/30 to-transparent px-4 pb-6 pt-3.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="h-5 w-1 rounded-full bg-red-600" />
                        <span className="flex items-center gap-1 text-xs font-medium text-white/90">
                          How to use Richacle (step by step)
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close demo video"
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-xl transition-all hover:bg-black/80 active:scale-95"
                      >
                        <X size={15} strokeWidth={2.2} />
                      </button>
                    </div>

                    {/* Center play / pause: dark glass, no ring */}
                    <div className="flex items-center justify-center">
                      <button
                        type="button"
                        onClick={togglePlay}
                        aria-label={playing ? "Pause video" : "Play video"}
                        className="flex h-14 w-14 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-2xl transition-transform hover:scale-105 hover:bg-black/80 active:scale-95"
                      >
                        {playing ? (
                          <Pause size={22} className="fill-white text-white" />
                        ) : (
                          <Play size={22} className="ml-0.5 fill-white text-white" />
                        )}
                      </button>
                    </div>

                    {/* Bottom controls: dark glass */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 pb-3.5 pt-8"
                    >
                      <div className="flex items-center gap-3 rounded-2xl bg-black/60 px-3 py-2 backdrop-blur-2xl">
                        <span className="w-8 text-[11px] font-medium tabular-nums text-white/80">
                          {formatTime(progress)}
                        </span>

                        <div className="relative flex flex-1 items-center">
                          <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                            <div
                              style={{ width: `${pct}%` }}
                              className="h-full rounded-full bg-white transition-[width] duration-100"
                            />
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={0.1}
                            value={pct}
                            onChange={handleSeek}
                            aria-label="Seek video"
                            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                          />
                        </div>

                        <span className="w-8 text-right text-[11px] font-medium tabular-nums text-white/60">
                          {formatTime(duration)}
                        </span>

                        <button
                          type="button"
                          onClick={toggleMute}
                          aria-label={muted ? "Unmute" : "Mute"}
                          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                        >
                          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}