/**
 * Server-Side Backend Configuration
 * Resolves all AI models, endpoints, and version metadata from environment variables (.env).
 * Nothing is hardcoded.
 */

import fs from "fs";
import path from "path";

let envCache = null;

function loadEnvCache() {
  if (envCache !== null) return envCache;
  envCache = {};
  try {
    const envPath = path.join(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) continue;
        const k = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, "");
        if (k && val && !val.includes("YOUR_")) {
          envCache[k] = val;
        }
      }
    }
  } catch (e) {}
  return envCache;
}

// Helper to reliably read environment variables from process.env or .env file.
// In local dev (non-test, non-Vercel/production), prefer .env so stale OS env vars never hijack updated keys.
export function getEnv(key, fallback = "") {
  const isTest = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === "production");
  const fromProcess = process.env[key] && !process.env[key].includes("YOUR_") ? process.env[key].trim() : "";

  if (isTest) {
    return fromProcess || fallback;
  }

  if (isProd) {
    if (fromProcess) return fromProcess;
    const cache = loadEnvCache();
    return cache[key] || fallback;
  }

  const cache = loadEnvCache();
  if (cache[key]) {
    process.env[key] = cache[key];
    return cache[key];
  }
  return fromProcess || fallback;
}

export const serverConfig = {
  // App Version & Date
  appVersion: getEnv("APP_VERSION", "v2.6.5"),
  releaseDate: getEnv("APP_RELEASE_DATE", "September 2026"),

  // Groq AI Models & Endpoint
  groqApiUrl: getEnv("GROQ_API_URL", "https://api.groq.com/openai/v1/chat/completions"),
  groqModels: (getEnv("GROQ_MODELS", "openai/gpt-oss-120b,openai/gpt-oss-20b"))
    .split(",")
    .map(m => m.trim())
    .filter(Boolean),

  // Google Gemini AI Models & Endpoint
  geminiApiUrl: getEnv("GEMINI_API_URL", "https://generativelanguage.googleapis.com/v1beta/models"),
  geminiModels: (getEnv("GEMINI_MODELS", "gemini-3.5-flash-lite,gemini-3.1-flash-lite"))
    .split(",")
    .map(m => m.trim())
    .filter(Boolean),

  // Firecrawl Real-Time Web Search
  firecrawlApiKey: getEnv("FIRECRAWL_API_KEY", ""),
  firecrawlApiUrl: getEnv("FIRECRAWL_API_URL", "https://api.firecrawl.dev"),

  // ScrapeGraph & Web Grounding
  scrapegraphMcpUrl: getEnv("SCRAPEGRAPH_MCP_URL", ""),
  scrapegraphApiKey: getEnv("SCRAPEGRAPH_API_KEY", "") || getEnv("MCPMARKET_TOKEN", ""),

  // MongoDB
  mongodbUri: getEnv("MONGODB_URI", ""),

  // Supabase
  supabaseUrl: getEnv("SUPABASE_URL", "") || getEnv("VITE_SUPABASE_URL", ""),
  supabaseServiceKey: getEnv("SUPABASE_SERVICE_ROLE_KEY", ""),

  // JWT
  jwtSecret: getEnv("JWT_SECRET", ""),

  // Support Contacts
  supportEmail: getEnv("SUPPORT_EMAIL", "sikkanam.customerfeedback@gmail.com"),
  supportPhone: getEnv("SUPPORT_PHONE", "916374161918"),
};

export default serverConfig;
