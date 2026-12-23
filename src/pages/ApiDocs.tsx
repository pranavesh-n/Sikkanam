import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ChevronDown, Lock, Play, Search } from "lucide-react";
import {
  API_INFO,
  API_OPERATIONS,
  API_TAGS,
  type HttpMethod,
  type SpecOperation,
} from "@/data/apiSpec";
import { useAuth } from "@/context/AuthContext";

const METHOD_BADGE: Record<HttpMethod, string> = {
  get: "bg-emerald-600/12 text-emerald-700 border-emerald-600/25",
  post: "bg-primary/12 text-primary border-primary/25",
  put: "bg-amber-600/12 text-amber-700 border-amber-600/25",
  delete: "bg-rose-600/12 text-rose-700 border-rose-600/25",
};

interface CheckResult {
  status: number;
  durationMs: number;
  body: string;
  ok: boolean;
}

function EndpointRow({ op, baseUrl }: { op: SpecOperation; baseUrl: string }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);

  const handleCheck = async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    const start = performance.now();
    try {
      const res = await fetch(`${baseUrl}${op.path}`, {
        method: "GET",
        credentials: "include",
      });
      const durationMs = Math.round(performance.now() - start);
      const raw = await res.text();
      let body = raw;
      try {
        body = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // Keep raw text when response is not JSON
      }
      setResult({ status: res.status, durationMs, body: body || "(empty)", ok: res.ok });
    } catch {
      setError("Could not reach endpoint.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden transition-shadow hover:shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-3 px-4 py-3 text-left"
      >
        <span
          className={`shrink-0 w-16 text-center text-[11px] font-bold uppercase tracking-wider py-0.5 rounded-md border ${METHOD_BADGE[op.method]}`}
        >
          {op.method}
        </span>
        <code className="font-mono text-sm font-semibold text-foreground shrink-0">
          {op.path}
        </code>
        <span className="hidden sm:inline text-sm text-muted-foreground truncate">
          {op.summary}
        </span>
        <div className="ml-auto flex items-center gap-2 shrink-0">
          {op.requiresAuth && (
            <Lock
              className="w-3.5 h-3.5 text-muted-foreground"
              aria-label="Session required"
            />
          )}
          <ChevronDown
            className={`w-4 h-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
          />
        </div>
      </button>

      {open && (
        <div className="border-t border-border/70 px-4 py-4 space-y-4 bg-background/50 text-sm">
          <p className="text-muted-foreground leading-relaxed">{op.description}</p>

          {op.parameters && op.parameters.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Parameters
              </h4>
              <div className="flex flex-wrap gap-2">
                {op.parameters.map((p) => (
                  <span
                    key={`${p.in}-${p.name}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-mono"
                  >
                    <span className="font-semibold text-foreground">
                      {p.name}
                      {p.required ? "*" : ""}
                    </span>
                    <span className="text-muted-foreground">{p.type}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {op.requestBody && (
            <div className="space-y-1.5">
              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Request JSON
              </h4>
              <pre className="rounded-lg border border-border bg-foreground text-background p-3 text-xs font-mono overflow-x-auto leading-relaxed">
                <code>{JSON.stringify(op.requestBody.example, null, 2)}</code>
              </pre>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {op.responses.map((r) => (
                <span
                  key={r.code}
                  title={r.description}
                  className="text-xs font-mono font-medium px-2 py-0.5 rounded-md border border-border bg-card text-foreground"
                >
                  {r.code}
                </span>
              ))}
            </div>

            {op.allowLiveCheck ? (
              <button
                type="button"
                onClick={handleCheck}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60 transition"
              >
                <Play className="w-3 h-3 fill-current" />
                {loading ? "Checking…" : "Check endpoint"}
              </button>
            ) : (
              <span className="text-[11px] font-medium text-muted-foreground">
                Read-only
              </span>
            )}
          </div>

          {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}

          {result && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className={result.ok ? "text-emerald-600 font-bold" : "text-rose-600 font-bold"}>
                  HTTP {result.status}
                </span>
                <span className="text-muted-foreground">{result.durationMs} ms</span>
              </div>
              <pre className="rounded-lg border border-border bg-foreground text-background p-3 text-xs font-mono overflow-x-auto max-h-64 leading-relaxed">
                <code>{result.body}</code>
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const ApiDocs = () => {
  const { user } = useAuth();
  const [query, setQuery] = useState("");
  const [baseUrl, setBaseUrl] = useState(() =>
    typeof window !== "undefined" ? window.location.origin : "https://sikkanam.vercel.app"
  );

  const serverOptions = useMemo(() => {
    const urls = new Set<string>(API_INFO.servers.map((s) => s.url));
    if (typeof window !== "undefined") urls.add(window.location.origin);
    return Array.from(urls);
  }, []);

  const filteredTags = useMemo(() => {
    const q = query.trim().toLowerCase();
    return API_TAGS.map((tag) => ({
      ...tag,
      ops: API_OPERATIONS.filter((op) => {
        if (op.tag !== tag.name) return false;
        if (!q) return true;
        return (
          op.path.toLowerCase().includes(q) ||
          op.method.toLowerCase().includes(q) ||
          op.summary.toLowerCase().includes(q)
        );
      }),
    })).filter((g) => g.ops.length > 0);
  }, [query]);

  return (
    <div className="min-h-screen bg-background text-foreground font-body">
      {/* Minimal Brand Header */}
      <header className="border-b border-border bg-card/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/logo.png" alt="Sikkanam" className="w-8 h-8 rounded-full shrink-0" />
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display font-bold text-lg tracking-tight truncate">
                Sikkanam API
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary shrink-0">
                v{API_INFO.version}
              </span>
            </div>
          </div>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
        {/* Intro + Controls */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              Read-only reference for Sikkanam endpoints. No secrets or downloads exposed.
            </p>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className={`w-2 h-2 rounded-full ${user ? "bg-emerald-500" : "bg-muted-foreground/40"}`}
              />
              {user ? "Signed in" : "Guest"}
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search endpoints…"
                className="w-full rounded-xl border border-input bg-card pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <select
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              aria-label="API server"
              className="rounded-xl border border-input bg-card px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              {serverOptions.map((url) => (
                <option key={url} value={url}>
                  {url}
                </option>
              ))}
            </select>
          </div>
        </section>

        {/* Endpoint Groups */}
        <div className="space-y-7">
          {filteredTags.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              No matching endpoints.
            </p>
          ) : (
            filteredTags.map((group) => (
              <section key={group.name} className="space-y-2.5">
                <h2 className="font-display text-sm font-bold uppercase tracking-wider text-muted-foreground px-1">
                  {group.name}
                </h2>
                <div className="space-y-2">
                  {group.ops.map((op) => (
                    <EndpointRow
                      key={`${op.method}-${op.path}`}
                      op={op}
                      baseUrl={baseUrl}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
        </div>
      </main>
    </div>
  );
};

export default ApiDocs;
