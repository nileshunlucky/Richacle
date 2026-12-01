"use client";

import React, { memo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";

type CodeEl = React.ReactElement<{ className?: string; children?: React.ReactNode }>;

const CodeBlock = ({ children }: { children?: React.ReactNode }) => {
  const [copied, setCopied] = useState(false);
  const el = React.isValidElement(children) ? (children as CodeEl) : null;
  const lang = /language-(\w+)/.exec(el?.props.className ?? "")?.[1];
  const text = String(el?.props.children ?? "").replace(/\n$/, "");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg bg-[#0d0d0d]">
      <div className="flex items-center justify-between px-3 py-1.5 text-[10px] uppercase tracking-wider text-white/40">
        <span>{lang ?? "code"}</span>
        <button onClick={copy} className="flex cursor-pointer items-center gap-1 hover:text-white">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 pb-3 text-[13px] leading-relaxed text-zinc-200">
        <code>{text}</code>
      </pre>
    </div>
  );
};

const components: Components = {
  h1: ({ children }) => <h1 className="mb-2 mt-4 text-xl font-semibold text-white">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 mt-4 text-lg font-semibold text-white">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-1.5 mt-3 text-base font-semibold text-white">{children}</h3>,
  p: ({ children }) => <p className="mb-2 text-[15px] leading-relaxed">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  ul: ({ children }) => <ul className="mb-2 list-disc space-y-1 pl-5 text-[15px]">{children}</ul>,
  ol: ({ children }) => <ol className="mb-2 list-decimal space-y-1 pl-5 text-[15px]">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="mb-2 border-l-2 border-white/20 pl-3 text-white/60">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-white/10" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-zinc-100 underline decoration-white/30 underline-offset-2 hover:decoration-white"
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="mb-3 overflow-x-auto rounded-lg bg-[#0d0d0d]">
      <table className="w-full border-collapse text-left text-base">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="whitespace-nowrap border-b border-white/10 px-3 py-2 font-semibold text-white">{children}</th>
  ),
  td: ({ children }) => (
    <td className="whitespace-nowrap border-b border-white/5 px-3 py-2 text-white/80">{children}</td>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  code: ({ className, children }) => {
    const isBlock = /language-/.test(className ?? "") || String(children).includes("\n");
    if (isBlock) return <code className={className}>{children}</code>;
    return <code className="rounded bg-zinc-800 px-1 py-0.5 text-[13px] text-zinc-100">{children}</code>;
  },
};

const Markdown = memo(function Markdown({ children }: { children: string }) {
  return (
    <div className="select-text break-words text-[#d1d1d1]">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {children}
      </ReactMarkdown>
    </div>
  );
});

export default Markdown;