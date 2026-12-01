"use client";

import React, { memo, useState } from "react";
import { motion } from "framer-motion";
import { Check, ChevronDown, Search } from "lucide-react";
import Markdown from "@/components/Markdown";
import type { AgentStep, ChatSource } from "@/lib/chatStream";

interface AssistantMessageProps {
  text: string;
  steps: AgentStep[];
  searches: string[];
  sources: ChatSource[];
  streaming: boolean;
}

const MAX_VISIBLE_SOURCES = 6;

const favicon = (domain: string) =>
  `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32`;

const Dot = () => (
  <span className="relative flex size-2.5">
    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
    <span className="relative inline-flex size-2.5 rounded-full bg-white" />
  </span>
);

const SourceChip = ({ source }: { source: ChatSource }) => (
  <a
    href={source.url}
    target="_blank"
    rel="noopener noreferrer"
    className="flex max-w-[210px] items-center gap-2 rounded-lg bg-zinc-900 px-2.5 py-1.5 transition-colors hover:bg-zinc-800"
  >
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={favicon(source.domain)} alt="" width={14} height={14} className="rounded-sm" />
    <span className="min-w-0 leading-tight">
      <span className="block truncate text-[13px] text-white/80">{source.title}</span>
      <span className="block truncate text-[13px] text-white/40">{source.domain}</span>
    </span>
  </a>
);

const AssistantMessage = memo(function AssistantMessage({
  text,
  steps,
  searches,
  sources,
  streaming,
}: AssistantMessageProps) {
  const [showProcess, setShowProcess] = useState(false);
  const [showAllSources, setShowAllSources] = useState(false);

  const hasProcess = steps.length > 0 || searches.length > 0;
  const processVisible = streaming || showProcess;
  const waitingPlain = streaming && !text && !hasProcess;
  const visibleSources = showAllSources ? sources : sources.slice(0, MAX_VISIBLE_SOURCES);

  return (
    <div className="w-full space-y-3 pl-4">
      {/* plain waiting indicator (simple chat, no research) */}
      {waitingPlain && (
        <div className="pt-1">
          <Dot />
        </div>
      )}

      {/* process: live while streaming, collapsible afterwards */}
      {hasProcess && !streaming && (
        <button
          onClick={() => setShowProcess((v) => !v)}
          className="flex cursor-pointer items-center gap-1.5 text-[13px] text-white/40 hover:text-white/70"
        >
          <span>
            {steps.length} step{steps.length === 1 ? "" : "s"}
            {sources.length > 0 && ` · ${sources.length} sources`}
          </span>
          <ChevronDown size={12} className={showProcess ? "rotate-180" : ""} />
        </button>
      )}

      {hasProcess && processVisible && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-2.5">
          <div className="space-y-1.5">
            {steps.map((s, i) => (
              <div key={`${s.stage}-${i}`} className="flex items-center gap-2.5 text-[16px]">
                {s.done ? (
                  <Check size={13} className="text-white/60" />
                ) : (
                  <span className="flex size-[13px] items-center justify-center">
                    <Dot />
                  </span>
                )}
                <span className={s.done ? "text-white/70" : "pulse text-white/60"}>{s.label}</span>
              </div>
            ))}
          </div>

          {searches.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {searches.map((q, i) => (
                <motion.span
                  key={`${q}-${i}`}
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 py-1 text-[13px] text-white/60"
                >
                  <Search size={11} className="shrink-0" />
                  <span className="truncate">{q}</span>
                </motion.span>
              ))}
            </div>
          )}
        </motion.div>
      )}

      {/* sources: always visible once they arrive */}
      {sources.length > 0 && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-wrap gap-1.5">
          {visibleSources.map((s) => (
            <SourceChip key={s.url} source={s} />
          ))}
          {!showAllSources && sources.length > MAX_VISIBLE_SOURCES && (
            <button
              onClick={() => setShowAllSources(true)}
              className="cursor-pointer rounded-lg bg-zinc-900 px-2.5 py-1.5 text-[13px] text-white/50 hover:text-white"
            >
              +{sources.length - MAX_VISIBLE_SOURCES} more
            </button>
          )}
        </motion.div>
      )}

      {/* real streamed markdown, rendered as it arrives */}
      {text && <Markdown>{text}</Markdown>}
    </div>
  );
});

export default AssistantMessage;