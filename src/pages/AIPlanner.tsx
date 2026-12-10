import { useState, useRef, useEffect, useCallback, Component, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Sparkles, Send, Loader2, RotateCcw, AlertCircle } from "lucide-react";
import { toast } from "sonner";
import { BuiltinActionType, Renderer, type ActionEvent } from "@openuidev/react-lang";
import { ThemeProvider, createTheme } from "@openuidev/react-ui";
import { library } from "@/lib/openui";

type Msg = {
  role: "user" | "assistant";
  content: string;
  modelContent?: string;
  formState?: Record<string, unknown>;
};

const sikkanamOpenUITheme = createTheme({
  background: "hsl(35 45% 97%)",
  foreground: "hsl(0 0% 100%)",
  textNeutralPrimary: "hsl(20 25% 15%)",
  interactiveAccentDefault: "hsl(24 90% 50%)",
  interactiveAccentHover: "hsl(24 90% 44%)",
  textAccentPrimary: "hsl(0 0% 100%)",
  borderDefault: "hsl(35 20% 88%)",
  fontBody: "'DM Sans', sans-serif",
  fontHeading: "'Outfit', sans-serif",
  fontLabel: "'DM Sans', sans-serif",
  fontNumbers: "'DM Sans', sans-serif",
  spaceS: "8px",
  spaceM: "12px",
  radiusS: "8px",
  radiusM: "12px",
});

function isOpenUILangResponse(text: string): boolean {
  if (!text || typeof text !== "string") return false;
  return /^\s*(?:```[\w-]*\s*\n)?\s*(?:root\s*=|\$[a-zA-Z_]\w*\s*=)/m.test(text);
}

function toModelMessage(event: ActionEvent): string {
  const lines = [`User action: ${event.humanFriendlyMessage}`];
  if (event.formState && Object.keys(event.formState).length > 0) {
    lines.push(`Form values: ${JSON.stringify(event.formState)}`);
  }
  return lines.join("\n");
}

class OpenUIErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.warn("[OpenUI Renderer fallback]", err);
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

const QUICK_PROMPTS = [
  "2-day Ooty trip under ₹5000",
  "Best waterfalls near Chennai",
  "Budget-friendly hill stations",
  "Temple trip itinerary in 3 days",
  "Family-friendly weekend from Coimbatore",
  "Backpacker route: Madurai → Kanyakumari",
];

const CHAT_URL = "/api/chat";

function cleanAssistantContent(text: string): string {
  if (!text || typeof text !== "string") return "";

  let out = text;

  // Convert any markdown tables with pipe delimiters into clean plain text lines
  if (out.includes("|")) {
    const lines = out.split("\n");
    const outputLines: string[] = [];
    let inTable = false;
    let tableHeaders: string[] = [];
    let tableRows: string[][] = [];

    const flushTable = () => {
      if (tableHeaders.length > 0 && tableRows.length > 0) {
        tableRows.forEach((row) => {
          const firstCol = row[0] || "";
          const secondCol = row[1] || "";
          const header0 = tableHeaders[0] || "Item";

          if (header0.toLowerCase().includes("day") && firstCol) {
            const title = secondCol ? `${header0} ${firstCol}: ${secondCol}` : `${header0} ${firstCol}`;
            outputLines.push(`\n• ${title}`);
            for (let c = 2; c < row.length; c++) {
              if (row[c] && tableHeaders[c]) {
                outputLines.push(`  - ${tableHeaders[c]}: ${row[c]}`);
              }
            }
          } else if (header0.toLowerCase().includes("time") && firstCol) {
            const act = secondCol ? ` - ${secondCol}` : "";
            outputLines.push(`\n• ⏰ ${firstCol}${act}`);
            for (let c = 2; c < row.length; c++) {
              if (row[c] && tableHeaders[c]) {
                outputLines.push(`  - ${tableHeaders[c]}: ${row[c]}`);
              }
            }
          } else {
            const headline = firstCol ? `• ${firstCol}` : "•";
            outputLines.push(`\n${headline}`);
            for (let c = 1; c < row.length; c++) {
              if (row[c] && tableHeaders[c]) {
                outputLines.push(`  - ${tableHeaders[c]}: ${row[c]}`);
              }
            }
          }
        });
        outputLines.push("");
      }
      tableHeaders = [];
      tableRows = [];
      inTable = false;
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith("|") && line.endsWith("|")) {
        const cells = line
          .slice(1, -1)
          .split("|")
          .map((c) => c.trim());
        const isSeparator = cells.every((c) => /^:?-+:?$/.test(c) || c === "");
        if (isSeparator) {
          inTable = true;
          continue;
        }

        if (!inTable && tableHeaders.length === 0) {
          tableHeaders = cells;
        } else {
          tableRows.push(cells);
        }
      } else {
        if (inTable || tableHeaders.length > 0) {
          flushTable();
        }
        outputLines.push(lines[i]);
      }
    }

    if (inTable || tableHeaders.length > 0) {
      flushTable();
    }

    out = outputLines.join("\n");
  }

  // Strip all markdown symbols to guarantee 100% pure plain text
  out = out.replace(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g, "$1");
  out = out.replace(/```([\s\S]*?)```/g, "$1");
  out = out.replace(/`([^`\n]+)`/g, "$1");
  out = out.replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
  out = out.replace(/\*\*([^*]+)\*\*/g, "$1");
  out = out.replace(/__([^_]+)__/g, "$1");
  out = out.replace(/\*([^*\n]+)\*/g, "$1");
  out = out.replace(/(^|[^\w])_([^_\n]+)_([^\w]|$)/g, "$1$2$3");
  out = out.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  out = out.replace(/<[^>]+>/g, "");
  out = out.replace(/^[ \t]*[-*][ \t]+/gm, "• ");
  out = out.replace(/(^|\s)\*{1,2}(\s|$)/g, "$1$2");
  out = out.replace(/\[\s*⚡?\s*(Live\s+)?Verified(\s+Badge)?\s*\]/gi, "");
  out = out.replace(/【\s*⚡?\s*(Live\s+)?Verified(\s+Badge)?\s*】/gi, "");
  out = out.replace(/[\u00A0\u1680\u180E\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, " ");
  out = out.replace(/\n{3,}/g, "\n\n");

  return out.trim();
}

const AIPlanner = () => {
  const location = useLocation();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [lastError, setLastError] = useState<{
    message: string;
    retryDisplay: string;
    retryModel?: string;
  } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentInitial = useRef(false);
  const messagesRef = useRef<Msg[]>([]);
  messagesRef.current = messages;

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, loading, lastError]);

  const send = useCallback(async (text: string, modelOverride?: string, isRetry = false) => {
    const trimmed = text.trim();

    if (!trimmed || loading) return;

    setLastError(null);

    const userMsg: Msg = {
      role: "user",
      content: trimmed,
      ...(modelOverride ? { modelContent: modelOverride } : {}),
    };

    const next = isRetry ? messagesRef.current : [...messagesRef.current, userMsg];

    if (!isRetry) {
      setMessages(next);
      setInput("");
    }
    setLoading(true);

    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 45000);

      const resp = await fetch(CHAT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
        body: JSON.stringify({
          messages: next.map((m) => ({
            role: m.role,
            content: m.modelContent ?? m.content,
          })),
        }),
      });

      window.clearTimeout(timeoutId);

      if (resp.status === 429) {
        const msg = "Too many requests. Try again shortly.";
        toast.error(msg);
        setLastError({ message: msg, retryDisplay: trimmed, retryModel: modelOverride });
        return;
      }

      if (resp.status === 402) {
        const msg = "AI credits exhausted.";
        toast.error(msg);
        setLastError({ message: msg, retryDisplay: trimmed, retryModel: modelOverride });
        return;
      }

      if (!resp.ok) {
        const msg = "Sikkanam AI is unavailable right now.";
        toast.error(msg);
        setLastError({ message: msg, retryDisplay: trimmed, retryModel: modelOverride });
        return;
      }

      const payload = await resp.json().catch(() => null) as { reply?: string; error?: string } | null;
      const reply = payload?.reply?.trim();

      if (!reply) {
        const msg = payload?.error || "Sikkanam AI returned an empty reply.";
        toast.error(msg);
        setLastError({ message: msg, retryDisplay: trimmed, retryModel: modelOverride });
        return;
      }

      setMessages((prev) => {
        const last = prev[prev.length - 1];

        if (last?.role === "assistant") {
          return prev.map((message, index) =>
            index === prev.length - 1
              ? { ...message, content: reply }
              : message,
          );
        }

        return [...prev, { role: "assistant", content: reply }];
      });
    } catch (e) {
      console.error(e);
      const msg = e instanceof DOMException && e.name === "AbortError"
        ? "Sikkanam AI took too long. Please try again."
        : "Network issue. Please try again.";
      toast.error(msg);
      setLastError({ message: msg, retryDisplay: trimmed, retryModel: modelOverride });
    } finally {
      setLoading(false);
    }
  }, [loading]);

  const handleOpenUIAction = useCallback(
    (event: ActionEvent) => {
      if (event.type === BuiltinActionType.ContinueConversation) {
        const display = event.humanFriendlyMessage || "Update plan";
        void send(display, toModelMessage(event));
      } else if (event.type === BuiltinActionType.OpenUrl) {
        const rawUrl = String(event.params?.url || "");
        try {
          const parsed = new URL(rawUrl, window.location.origin);
          if (parsed.protocol === "https:" || parsed.protocol === "http:") {
            window.open(parsed.toString(), "_blank", "noopener,noreferrer");
          }
        } catch {
          // Ignore malformed URLs
        }
      }
    },
    [send]
  );

  const handleStateUpdate = useCallback((idx: number, state: Record<string, unknown>) => {
    setMessages((prev) =>
      prev.map((msg, i) => (i === idx ? { ...msg, formState: state } : msg))
    );
  }, []);

  // Auto-send if navigated with prompt state
  useEffect(() => {
    const initialPrompt = (location.state as any)?.prompt;

    if (initialPrompt && !sentInitial.current) {
      sentInitial.current = true;
      send(initialPrompt);
    }
  }, [location.state, send]);

  return (
    <ThemeProvider mode="light" lightTheme={sikkanamOpenUITheme}>
    <div className="w-full max-w-4xl mx-auto flex flex-col h-[calc(100vh-9.5rem)] md:h-[calc(100vh-4.5rem)] px-2 sm:px-4">
      {/* Header banner */}
      <div className="pt-2 pb-3">
        <div className="gradient-saffron text-primary-foreground rounded-2xl px-4 py-3 flex items-center gap-3 shadow-card">
          <Sparkles className="w-5 h-5" />

          <div className="flex-1">
            <p className="font-display font-bold text-sm">
              Sikkanam AI
            </p>

            <p className="text-[11px] opacity-90">
              Your Tamil Nadu travel companion
            </p>
          </div>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-1 sm:px-2 pb-4"
      >
        {messages.length === 0 && (
          <div className="space-y-4">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Try asking
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {QUICK_PROMPTS.map((p) => (
                <button
                  key={p}
                  disabled={loading}
                  onClick={() => send(p)}
                  className="text-left bg-card border border-border rounded-xl px-3.5 py-3 text-sm active:scale-[0.98] transition-transform hover:border-primary/40 disabled:opacity-50"
                >
                  💬 {p}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          {messages.map((m, i) => {
            const isGenUI = m.role === "assistant" && isOpenUILangResponse(m.content);
            const plainFallback = (
              <p className="whitespace-pre-wrap leading-relaxed text-xs sm:text-sm text-foreground/90 font-normal">
                {cleanAssistantContent(m.content)}
              </p>
            );

            return (
              <div
                key={i}
                className={
                  m.role === "user"
                    ? "flex justify-end"
                    : "flex justify-start"
                }
              >
                <div
                  className={`min-w-0 rounded-2xl px-3.5 py-2.5 text-sm ${
                    m.role === "user"
                      ? "max-w-[88%] sm:max-w-[80%] gradient-saffron text-primary-foreground rounded-br-md"
                      : isGenUI
                        ? "w-full max-w-full sm:max-w-[95%] bg-card border border-border text-foreground rounded-bl-md overflow-x-auto shadow-card"
                        : "max-w-[88%] sm:max-w-[80%] bg-card border border-border text-foreground rounded-bl-md shadow-card"
                  }`}
                >
                  {m.role === "assistant" ? (
                    isGenUI ? (
                      <OpenUIErrorBoundary fallback={plainFallback}>
                        <Renderer
                          response={m.content}
                          library={library}
                          isStreaming={false}
                          initialState={m.formState}
                          onStateUpdate={(state) => handleStateUpdate(i, state)}
                          onAction={handleOpenUIAction}
                        />
                      </OpenUIErrorBoundary>
                    ) : (
                      plainFallback
                    )
                  ) : (
                    <p className="whitespace-pre-wrap">
                      {m.content}
                    </p>
                  )}
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex justify-start">
              <div className="w-full max-w-[88%] sm:max-w-[75%] bg-card border border-border rounded-2xl rounded-bl-md px-4 py-3 space-y-2.5 shadow-card">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                  <span>Sikkanam AI is planning…</span>
                </div>
                <div className="space-y-1.5 animate-pulse">
                  <div className="h-2.5 bg-muted rounded-full w-3/4" />
                  <div className="h-2.5 bg-muted rounded-full w-1/2" />
                </div>
              </div>
            </div>
          )}

          {lastError && !loading && (
            <div className="flex justify-start">
              <div className="max-w-[88%] sm:max-w-[80%] bg-destructive/10 border border-destructive/30 rounded-2xl rounded-bl-md px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs sm:text-sm text-foreground">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-destructive shrink-0" />
                  <span className="truncate">{lastError.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => send(lastError.retryDisplay, lastError.retryModel, true)}
                  className="inline-flex items-center gap-1 shrink-0 rounded-lg bg-card border border-border px-2.5 py-1 text-xs font-medium hover:border-primary/50 active:scale-95 transition-all"
                >
                  <RotateCcw className="w-3 h-3" />
                  Retry
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Input */}
      <div className="px-3 pt-2 pb-2 border-t border-border bg-background/95 backdrop-blur">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
          className="flex items-center gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about a trip, budget, route…"
            className="flex-1 bg-card border border-border rounded-full px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            disabled={loading}
          />

          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Send"
            className="w-11 h-11 grid place-items-center rounded-full gradient-saffron text-primary-foreground shadow-card active:scale-95 disabled:opacity-50 transition-all"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
    </ThemeProvider>
  );
};

export default AIPlanner;
