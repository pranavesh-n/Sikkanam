import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Lock, Unlock, X } from "lucide-react";
import {
  API_INFO,
  API_OPERATIONS,
  API_SCHEMAS,
  API_TAGS,
  type HttpMethod,
  type SpecOperation,
  type SpecSchema,
} from "@/data/apiSpec";
import { useAuth } from "@/context/AuthContext";

// Classic FastAPI / Swagger UI palette
const METHOD_THEME: Record<
  HttpMethod,
  {
    border: string;
    bg: string;
    headerBorder: string;
    badge: string;
    label: string;
  }
> = {
  get: {
    border: "border-[#61affe]",
    bg: "bg-[#ebf3fb]",
    headerBorder: "border-[#61affe]/40",
    badge: "bg-[#61affe] text-white",
    label: "GET",
  },
  post: {
    border: "border-[#49cc90]",
    bg: "bg-[#e8f6f0]",
    headerBorder: "border-[#49cc90]/40",
    badge: "bg-[#49cc90] text-white",
    label: "POST",
  },
  put: {
    border: "border-[#fca130]",
    bg: "bg-[#fbf1e6]",
    headerBorder: "border-[#fca130]/40",
    badge: "bg-[#fca130] text-white",
    label: "PUT",
  },
  delete: {
    border: "border-[#f93e3e]",
    bg: "bg-[#fae7e7]",
    headerBorder: "border-[#f93e3e]/40",
    badge: "bg-[#f93e3e] text-white",
    label: "DELETE",
  },
};

interface LiveResponse {
  status: number;
  statusText: string;
  durationMs: number;
  body: string;
  ok: boolean;
}

function OpBlock({ op, baseUrl }: { op: SpecOperation; baseUrl: string }) {
  const [open, setOpen] = useState(op.path === "/api/health");
  const [tryMode, setTryMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<LiveResponse | null>(null);

  const theme = METHOD_THEME[op.method];

  const handleExecute = async () => {
    if (!op.allowLiveCheck) return;
    setLoading(true);
    setError(null);
    setResponse(null);
    const start = performance.now();
    try {
      const res = await fetch(`${baseUrl}${op.path}`, {
        method: "GET",
        credentials: "include",
      });
      const durationMs = Math.round(performance.now() - start);
      const raw = await res.text();
      let formatted = raw;
      try {
        formatted = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        // Keep raw body when not JSON
      }
      setResponse({
        status: res.status,
        statusText: res.statusText || (res.ok ? "OK" : "Error"),
        durationMs,
        body: formatted || "(empty)",
        ok: res.ok,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (blocked by CORS or unreachable)`
          : "Request failed."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`rounded-[4px] border ${theme.border} ${theme.bg} mb-3 overflow-hidden`}>
      {/* Opblock summary bar */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-3 px-2.5 py-2 text-left select-text hover:brightness-[0.98] transition"
      >
        <span
          className={`shrink-0 min-w-[72px] text-center text-[13px] font-bold tracking-wide px-3 py-1 rounded-[3px] ${theme.badge}`}
        >
          {theme.label}
        </span>
        <span className="font-mono text-[14px] font-semibold text-[#3b4151] break-all">
          {op.path}
        </span>
        <span className="hidden sm:inline text-[13px] text-[#3b4151]/80 truncate">
          {op.summary}
        </span>
        <div className="ml-auto flex items-center gap-2 shrink-0 pr-1">
          {op.requiresAuth && (
            <span title="Session authentication required" className="text-[#7d8492]">
              <Lock className="w-3.5 h-3.5" />
            </span>
          )}
          {open ? (
            <ChevronDown className="w-4 h-4 text-[#3b4151]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#3b4151]" />
          )}
        </div>
      </button>

      {/* Opblock expanded body */}
      {open && (
        <div className={`border-t ${theme.headerBorder} bg-white/80 text-[#3b4151]`}>
          {/* Description + rate limit */}
          <div className="px-4 py-3 text-[13px] leading-relaxed border-b border-[#e8e8e8] flex flex-wrap items-start justify-between gap-2">
            <p className="max-w-3xl">{op.description}</p>
            {op.rateLimit && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#f1f5f9] text-[#475569] border border-[#cbd5e1]">
                Limit: {op.rateLimit}
              </span>
            )}
          </div>

          {/* Parameters bar */}
          <div className="flex items-center justify-between px-4 py-2 bg-white border-b border-[#e8e8e8]">
            <h4 className="text-[13px] font-bold text-[#3b4151]">Parameters</h4>
            {op.allowLiveCheck ? (
              <button
                type="button"
                onClick={() => {
                  setTryMode((v) => !v);
                  setError(null);
                }}
                className={`text-[12px] font-bold px-4 py-1 rounded-[4px] border transition ${
                  tryMode
                    ? "border-[#ff6060] text-[#ff6060] bg-white hover:bg-[#fff5f5]"
                    : "border-[#888888] text-[#3b4151] bg-white hover:bg-[#f4f4f4]"
                }`}
              >
                {tryMode ? "Cancel" : "Try it out"}
              </button>
            ) : (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded bg-[#f3f4f6] text-[#6b7280] border border-[#d1d5db]">
                Read-only reference
              </span>
            )}
          </div>

          {/* Parameters table */}
          <div className="px-4 py-3 text-[13px]">
            {!op.parameters || op.parameters.length === 0 ? (
              <p className="text-[#6b7280] italic text-[12px]">No parameters</p>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e8e8e8] text-[12px] font-bold text-[#3b4151]">
                    <th className="py-1.5 pr-4 w-1/3">Name</th>
                    <th className="py-1.5">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {op.parameters.map((p) => (
                    <tr key={`${p.in}-${p.name}`} className="border-b border-[#f0f0f0] align-top">
                      <td className="py-2 pr-4 font-mono">
                        <div className="font-bold text-[#3b4151]">
                          {p.name}
                          {p.required && <span className="text-[#f93e3e] ml-1">*</span>}
                        </div>
                        <div className="text-[11px] text-[#6b7280]">
                          {p.type} · ({p.in})
                        </div>
                      </td>
                      <td className="py-2 text-[12px] text-[#3b4151]">{p.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Request Body */}
          {op.requestBody && (
            <div className="border-t border-[#e8e8e8]">
              <div className="flex items-center justify-between px-4 py-2 bg-white border-b border-[#e8e8e8]">
                <h4 className="text-[13px] font-bold text-[#3b4151]">
                  Request body
                  {op.requestBody.required && (
                    <span className="text-[#f93e3e] text-[11px] ml-1.5 font-normal">required</span>
                  )}
                </h4>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-[#d1d5db] bg-[#fafafa] text-[#3b4151]">
                  application/json
                </span>
              </div>
              <div className="px-4 py-3 space-y-1.5">
                <div className="text-[12px] text-[#6b7280]">
                  Schema: <span className="font-mono font-semibold text-[#3b4151]">{op.requestBody.schemaName}</span>
                </div>
                <pre className="rounded-[4px] bg-[#333333] text-[#ffffff] p-3 text-[12px] font-mono overflow-x-auto leading-relaxed">
                  <code>{JSON.stringify(op.requestBody.example, null, 2)}</code>
                </pre>
              </div>
            </div>
          )}

          {/* Execute button (only for safe read-only GET endpoints) */}
          {op.allowLiveCheck && tryMode && (
            <div className="px-4 pb-3 flex items-center gap-2">
              <button
                type="button"
                onClick={handleExecute}
                disabled={loading}
                className="w-full sm:w-auto px-10 py-2 rounded-[4px] bg-[#4990e2] hover:bg-[#3a7bc8] disabled:opacity-60 text-white text-[13px] font-bold transition"
              >
                {loading ? "Executing..." : "Execute"}
              </button>
              {response && (
                <button
                  type="button"
                  onClick={() => setResponse(null)}
                  className="px-4 py-2 rounded-[4px] border border-[#888888] bg-white text-[13px] font-bold text-[#3b4151] hover:bg-[#f4f4f4]"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {/* Live response output */}
          {error && (
            <div className="mx-4 mb-3 rounded-[4px] border border-[#f93e3e]/40 bg-[#fae7e7] px-3 py-2 text-[12px] text-[#b91c1c]">
              {error}
            </div>
          )}

          {response && (
            <div className="border-t border-[#e8e8e8] px-4 py-3 space-y-2 bg-white">
              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <span className="font-bold text-[#3b4151]">Server response</span>
                <span
                  className={`font-mono font-bold px-2 py-0.5 rounded-[3px] ${
                    response.ok ? "bg-[#e8f6f0] text-[#15803d]" : "bg-[#fae7e7] text-[#b91c1c]"
                  }`}
                >
                  {response.status} {response.statusText}
                </span>
                <span className="font-mono text-[#6b7280]">{response.durationMs} ms</span>
              </div>
              <pre className="rounded-[4px] bg-[#333333] text-white p-3 text-[12px] font-mono overflow-x-auto max-h-80 leading-relaxed">
                <code>{response.body}</code>
              </pre>
            </div>
          )}

          {/* Responses section */}
          <div className="border-t border-[#e8e8e8]">
            <div className="px-4 py-2 bg-white border-b border-[#e8e8e8]">
              <h4 className="text-[13px] font-bold text-[#3b4151]">Responses</h4>
            </div>
            <div className="px-4 py-3">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-[#e8e8e8] text-[12px] font-bold text-[#3b4151]">
                    <th className="py-1.5 pr-4 w-20">Code</th>
                    <th className="py-1.5">Description</th>
                  </tr>
                </thead>
                <tbody>
                  {op.responses.map((r) => (
                    <tr key={r.code} className="border-b border-[#f0f0f0] last:border-b-0 align-top">
                      <td className="py-2 pr-4 font-mono font-bold text-[#3b4151]">{r.code}</td>
                      <td className="py-2 space-y-2">
                        <div className="text-[12px] text-[#3b4151]">{r.description}</div>
                        {r.example && (
                          <pre className="rounded-[4px] bg-[#333333] text-white p-2.5 text-[11px] font-mono overflow-x-auto leading-relaxed">
                            <code>{JSON.stringify(r.example, null, 2)}</code>
                          </pre>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SchemaCard({ schema }: { schema: SpecSchema }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-[4px] bg-[#f4f4f4] border border-[#e0e0e0] px-3 py-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <span className="font-mono font-bold text-[14px] text-[#3b4151]">{schema.name}</span>
          {!open && (
            <span className="text-[12px] text-[#6b7280] hidden sm:inline">{schema.description}</span>
          )}
        </div>
        {open ? (
          <ChevronDown className="w-4 h-4 text-[#3b4151]" />
        ) : (
          <ChevronRight className="w-4 h-4 text-[#3b4151]" />
        )}
      </button>
      {open && (
        <div className="mt-2 pt-2 border-t border-[#dedede] text-[12px] space-y-1.5">
          <p className="text-[#6b7280] mb-2">{schema.description}</p>
          <div className="space-y-1 font-mono">
            {schema.fields.map((f) => (
              <div key={f.name} className="grid grid-cols-12 gap-2 py-0.5">
                <div className="col-span-4 sm:col-span-3 font-semibold text-[#3b4151]">
                  {f.name}
                  {f.required && <span className="text-[#f93e3e]">*</span>}
                </div>
                <div className="col-span-8 sm:col-span-3 text-[#2563eb]">{f.type}</div>
                <div className="col-span-12 sm:col-span-6 font-sans text-[#4b5563]">
                  {f.description}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const ApiDocs = () => {
  const { user } = useAuth();
  const [collapsedTags, setCollapsedTags] = useState<Record<string, boolean>>({});
  const [schemasOpen, setSchemasOpen] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const serverOptions = useMemo(() => {
    const urls = new Set<string>(API_INFO.servers.map((s) => s.url));
    if (typeof window !== "undefined") urls.add(window.location.origin);
    return Array.from(urls);
  }, []);

  const [baseUrl, setBaseUrl] = useState<string>(() =>
    typeof window !== "undefined" ? window.location.origin : "https://sikkanam.vercel.app"
  );

  const toggleTag = (tag: string) =>
    setCollapsedTags((prev) => ({ ...prev, [tag]: !prev[tag] }));

  return (
    <div className="min-h-screen bg-[#fafafa] text-[#3b4151] font-sans">
      {/* Classic FastAPI / Swagger UI Info Header */}
      <div className="bg-white border-b border-[#e8e8e8]">
        <div className="max-w-[1460px] mx-auto px-5 py-8">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <h1 className="text-[32px] font-bold text-[#3b4151] tracking-tight leading-none">
              {API_INFO.title}
            </h1>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#7d8492] text-white">
              {API_INFO.version}
            </span>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#89bf04] text-white">
              OAS {API_INFO.oasVersion}
            </span>
          </div>

          <p className="text-[14px] text-[#3b4151]/85 max-w-3xl leading-relaxed">
            {API_INFO.description}
          </p>

          <p className="mt-2 text-[12px] text-[#6b7280]">
            Read-only public documentation — schema downloads, exports, and mutating execution are
            disabled for security.
          </p>
        </div>
      </div>

      {/* Servers + Authorize Toolbar */}
      <div className="bg-white border-b border-[#e0e0e0]">
        <div className="max-w-[1460px] mx-auto px-5 py-4 flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <label
              htmlFor="swagger-server"
              className="block text-[12px] font-bold text-[#3b4151]"
            >
              Servers
            </label>
            <select
              id="swagger-server"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              className="min-w-[260px] rounded-[4px] border border-[#888888] bg-white px-3 py-1.5 text-[13px] font-mono text-[#3b4151] focus:outline-none focus:ring-2 focus:ring-[#4990e2]/40"
            >
              {serverOptions.map((url) => (
                <option key={url} value={url}>
                  {url}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setAuthModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-[4px] border-2 border-[#49cc90] bg-white px-5 py-1.5 text-[13px] font-bold text-[#49cc90] hover:bg-[#e8f6f0] transition"
          >
            <span>{user ? "Authorized" : "Authorize"}</span>
            {user ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Tag Sections */}
      <main className="max-w-[1460px] mx-auto px-5 py-6 space-y-6">
        {API_TAGS.map((tag) => {
          const ops = API_OPERATIONS.filter((op) => op.tag === tag.name);
          const isCollapsed = Boolean(collapsedTags[tag.name]);
          return (
            <section key={tag.name}>
              <button
                type="button"
                onClick={() => toggleTag(tag.name)}
                className="w-full flex items-center justify-between py-2.5 px-2 border-b border-[#d9d9d9] mb-3 text-left hover:bg-black/[0.02] transition"
              >
                <div className="flex items-baseline gap-3">
                  <h2 className="text-[22px] font-bold text-[#3b4151]">{tag.name}</h2>
                  <span className="text-[13px] text-[#6b7280]">{tag.description}</span>
                </div>
                {isCollapsed ? (
                  <ChevronRight className="w-5 h-5 text-[#3b4151] shrink-0" />
                ) : (
                  <ChevronDown className="w-5 h-5 text-[#3b4151] shrink-0" />
                )}
              </button>

              {!isCollapsed && (
                <div>
                  {ops.map((op) => (
                    <OpBlock key={`${op.method}-${op.path}`} op={op} baseUrl={baseUrl} />
                  ))}
                </div>
              )}
            </section>
          );
        })}

        {/* Collapsible Schemas Section (FastAPI style) */}
        <section className="rounded-[4px] border border-[#e0e0e0] bg-white p-5">
          <button
            type="button"
            onClick={() => setSchemasOpen((v) => !v)}
            className="w-full flex items-center justify-between text-left"
          >
            <h2 className="text-[18px] font-bold text-[#3b4151]">Schemas</h2>
            {schemasOpen ? (
              <ChevronDown className="w-5 h-5 text-[#3b4151]" />
            ) : (
              <ChevronRight className="w-5 h-5 text-[#3b4151]" />
            )}
          </button>

          {schemasOpen && (
            <div className="mt-4 space-y-2">
              {API_SCHEMAS.map((schema) => (
                <SchemaCard key={schema.name} schema={schema} />
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Authorize Info Modal (never accepts or stores secrets) */}
      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
        >
          <div className="w-full max-w-md rounded-[4px] bg-white shadow-xl border border-[#e0e0e0] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#e8e8e8]">
              <h3 id="auth-modal-title" className="text-[18px] font-bold text-[#3b4151]">
                Authentication Status
              </h3>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                aria-label="Close"
                className="text-[#6b7280] hover:text-[#3b4151]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-5 py-4 space-y-3 text-[13px] text-[#3b4151]">
              {user ? (
                <div className="rounded-[4px] border border-[#49cc90] bg-[#e8f6f0] p-3">
                  Active session verified for <strong>{user.email}</strong>. Read-only GET checks
                  will automatically include your browser session cookie.
                </div>
              ) : (
                <div className="rounded-[4px] border border-[#fca130] bg-[#fbf1e6] p-3">
                  No active session detected. Sign in on the main Sikkanam app to verify
                  authenticated read-only endpoints.
                </div>
              )}
              <p className="text-[#6b7280] text-[12px] leading-relaxed">
                For security, this docs page never accepts, displays, or stores API keys, raw
                tokens, or credentials. All state-changing endpoints remain read-only here.
              </p>
            </div>
            <div className="flex justify-end px-5 py-3 border-t border-[#e8e8e8] bg-[#fafafa]">
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="rounded-[4px] border border-[#888888] bg-white px-5 py-1.5 text-[13px] font-bold text-[#3b4151] hover:bg-[#f4f4f4]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ApiDocs;
