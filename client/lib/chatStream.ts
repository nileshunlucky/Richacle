// lib/chatStream.ts
// Reads the SSE stream from POST /api/chat and emits typed events.

export interface TradeData {
    symbol: string;
    side: string;
    leverage: number;
    entry_price: number;
    take_profit: number;
    stop_loss: number;
    confidence: number;
    research_summary: string;
  }
  
  export type ChatEvent =
    | { type: "status"; stage: "scanning" | "searching" | "analysing" | "risk"; label: string }
    | { type: "search"; query: string }
    | { type: "source"; url: string; title: string; domain: string }
    | { type: "token"; text: string }
    | { type: "trade"; trade_data: TradeData }
    | { type: "error"; message: string }
    | {
        type: "done";
        intent: string;
        wants_to_trade: boolean;
        trade_data: TradeData | null;
      };
  
  export interface AgentStep {
    stage: string;
    label: string;
    done: boolean;
  }
  
  export interface ChatSource {
    url: string;
    title: string;
    domain: string;
  }
  
  /** Thrown for non-2xx responses (e.g. 403 = credits exhausted, 404 = user not found). */
  export class ChatHttpError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  
  export async function streamChat(
    url: string,
    body: FormData,
    onEvent: (event: ChatEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const res = await fetch(url, { method: "POST", body, signal });
  
    if (!res.ok) {
      let detail = "Request failed";
      try {
        detail = (await res.json()).detail ?? detail;
      } catch {
        /* body was not JSON */
      }
      throw new ChatHttpError(res.status, detail);
    }
    if (!res.body) throw new Error("Streaming is not supported by this browser.");
  
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
  
    const flush = (block: string) => {
      for (const line of block.split("\n")) {
        if (!line.startsWith("data:")) continue;
        try {
          onEvent(JSON.parse(line.slice(5).trim()) as ChatEvent);
        } catch {
          /* ignore malformed line */
        }
      }
    };
  
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
  
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        flush(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    }
    if (buffer.trim()) flush(buffer);
  }