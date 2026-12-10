import { serverConfig, getEnv } from "./config.js";
import { VERIFIED_GROUND_TRUTH } from "./scrapegraphGrounding.js";
import { validateSafeExternalUrl } from "./urlSafety.js";

const firecrawlCache = new Map();
const CACHE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_CACHE_ENTRIES = 500;

/**
 * Searches the web in real-time using Firecrawl v1 Search API
 * Non-blocking, with strict timeout to ensure zero latency lag
 */
export async function queryFirecrawlLive(query, destination = "") {
  const apiKey = getEnv("FIRECRAWL_API_KEY") || serverConfig.firecrawlApiKey || "";
  const rawBaseUrl = getEnv("FIRECRAWL_API_URL") || serverConfig.firecrawlApiUrl || "https://api.firecrawl.dev";
  const baseUrl = (await validateSafeExternalUrl(rawBaseUrl)) || "https://api.firecrawl.dev";

  if (!apiKey || apiKey.includes("YOUR_")) {
    return null;
  }

  const cleanDest = (typeof destination === "string" ? destination : "").trim().slice(0, 150);
  const cleanQuery = (typeof query === "string" ? query : "").trim().slice(0, 200);
  const searchQuery = cleanDest
    ? `${cleanDest} Tamil Nadu TTDC room tariffs TNSTC bus fares entry tickets 2026`
    : `${cleanQuery} Tamil Nadu travel fares tariffs 2026`;

  const cacheKey = searchQuery.toLowerCase();
  if (firecrawlCache.has(cacheKey)) {
    const entry = firecrawlCache.get(cacheKey);
    if (Date.now() - entry.timestamp < CACHE_TTL_MS) {
      return entry.data;
    }
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s budget for live search + page scraping

  try {
    const res = await fetch(`${baseUrl}/v1/search`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      redirect: "error",
      signal: controller.signal,
      body: JSON.stringify({
        query: searchQuery,
        limit: 3,
        scrapeOptions: {
          formats: ["markdown"],
          onlyMainContent: true,
        },
      }),
    });

    if (!res.ok) {
      console.warn(`[Firecrawl] HTTP ${res.status} for "${searchQuery}"`);
      return null;
    }

    const json = await res.json();
    const items = json?.data || json?.web || [];
    const parsedItems = items
      .slice(0, 4)
      .map((item) => parseFirecrawlItemToJson(item, cleanDest))
      .filter(Boolean)
      .slice(0, 3);

    const snippets = parsedItems
      .map((p) => {
        const parts = [...p.stays, ...p.transit, ...p.entryFees, ...p.food, ...p.highlights];
        const summary = parts.join(" | ") || p.description;
        return p.title ? `${p.title}: ${summary}` : summary;
      })
      .filter((s) => s.length > 20);

    if (snippets.length === 0) return null;

    const structuredJson = {
      destination: cleanDest || cleanQuery,
      stays: parsedItems.flatMap((p) => p.stays).slice(0, 6),
      transit: parsedItems.flatMap((p) => p.transit).slice(0, 6),
      entryFees: parsedItems.flatMap((p) => p.entryFees).slice(0, 6),
      food: parsedItems.flatMap((p) => p.food).slice(0, 4),
      sources: parsedItems.map((p) => ({
        title: p.title,
        ...(p.url ? { url: p.url } : {}),
        ...(p.highlights.length > 0 ? { highlights: p.highlights.slice(0, 2) } : {}),
      })),
    };

    const result = {
      destination: cleanDest,
      query: searchQuery,
      snippets,
      structuredJson,
      source: "Firecrawl Real-Time Web Intelligence",
      retrievedAt: new Date().toISOString(),
    };

    if (firecrawlCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = firecrawlCache.keys().next().value;
      if (oldestKey !== undefined) firecrawlCache.delete(oldestKey);
    }
    firecrawlCache.set(cacheKey, { data: result, timestamp: Date.now() });
    console.log(`[Firecrawl] ✅ Real-time web intelligence retrieved for: ${cleanDest || searchQuery}`);
    return result;
  } catch (err) {
    // Non-fatal graceful degradation to verified ground benchmarks
    console.warn(`[Firecrawl] Search skipped (${err.message})`);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Composite live intelligence retriever:
 * 1. Checks verified ground truth benchmarks (0ms)
 * 2. Fetches Firecrawl real-time web search in parallel
 */
export async function queryLiveTravelIntelligence(destinationName, userQuery = "") {
  const cleanName = (destinationName || "").trim().toLowerCase();
  const cleanQuery = (userQuery || "").trim();
  if (!cleanName && !cleanQuery) return null;

  // 1. Instant verified benchmark match (when destinationName is provided)
  let benchmark = cleanName ? VERIFIED_GROUND_TRUTH[cleanName] : null;
  if (cleanName && !benchmark) {
    for (const [key, val] of Object.entries(VERIFIED_GROUND_TRUTH)) {
      if (cleanName.includes(key) || key.includes(cleanName) || val.hub.toLowerCase().includes(cleanName)) {
        benchmark = val;
        break;
      }
    }
  }

  // 2. Fetch live web data using Firecrawl
  let firecrawlData = null;
  try {
    firecrawlData = await queryFirecrawlLive(userQuery, destinationName);
  } catch (e) {
    // Non-fatal
  }

  return {
    destination: destinationName,
    benchmark: benchmark || null,
    firecrawl: firecrawlData || null,
    retrievedAt: new Date().toISOString(),
  };
}

/**
 * Formats Firecrawl and Verified Benchmarks into a strict, non-hallucinatory grounding block
 */
export function formatGroundedContext(intelligenceData) {
  if (!intelligenceData) return "";
  const b = intelligenceData.benchmark;
  const fc = intelligenceData.firecrawl;

  if (!b && (!fc || !fc.snippets || fc.snippets.length === 0)) {
    return "";
  }

  let report = "\n=== REAL-TIME GROUNDED INTELLIGENCE (FIRECRAWL WEB SEARCH & OFFICIAL TARIFF BENCHMARKS) ===\n";

  if (b) {
    report += `• Destination Profile: ${b.hub} (${b.district} District)\n`;
    report += `• Official TTDC Hotel Tariff: ${b.ttdcStay}\n`;
    report += `• Realistic Budget Stays: ${b.budgetStayRange}\n`;
    report += `• Public Transit & Official Fares:\n`;
    b.transit.forEach((t) => { report += `  - ${t}\n`; });
    report += `• Official Entry & Activity Fees:\n`;
    b.officialEntryFees.forEach((f) => { report += `  - ${f}\n`; });
    report += `• Authentic Local Eateries & Costs: ${b.localFoodTips}\n`;
    if (b.seasonalNotice) {
      report += `• Real-Time Seasonal & Crowd Advisory: ${b.seasonalNotice}\n`;
    }
  }

  if (fc && (fc.structuredJson || (fc.snippets && fc.snippets.length > 0))) {
    report += `• Firecrawl Live Web Findings (Parsed JSON):\n`;
    if (fc.structuredJson) {
      report += `${JSON.stringify(fc.structuredJson, null, 2)}\n`;
    } else {
      fc.snippets.forEach((snippet) => {
        report += `  - ${snippet.replace(/\n+/g, " ").substring(0, 420)}\n`;
      });
    }
  }

  report += "=============================================================================================\n";
  report += "CRITICAL ACCURACY & GROUNDING RULES FOR MODEL:\n";
  report += "1. ZERO HALLUCINATION: All prices, hotel names, bus/train routes, and entry tickets MUST adhere to the verified JSON and market ranges above.\n";
  report += "2. BUDGET REALISM: Plans must be optimistic yet 99% achievable under real Tamil Nadu market conditions.\n";
  report += "3. NO ARTIFICIAL LABELS: Do NOT output fake tags like [⚡ Live Verified]. Present facts naturally.\n";

  return report;
}

function parseFirecrawlItemToJson(item, cleanDest = "") {
  const title = (item?.title || "").trim();
  const desc = (item?.description || "").trim();
  const url = typeof item?.url === "string" ? item.url.trim() : "";
  const rawMd = typeof item?.markdown === "string" ? item.markdown : typeof item?.content === "string" ? item.content : "";

  const combinedText = `${title} ${desc} ${rawMd}`.toLowerCase();
  const hasPrice = /(?:₹|rs\.?|inr)\s*\d+/i.test(combinedText);
  const isRelevant =
    !cleanDest ||
    combinedText.includes(cleanDest.toLowerCase()) ||
    combinedText.includes("tamil nadu") ||
    combinedText.includes("ttdc") ||
    combinedText.includes("tnstc");

  if (!isRelevant && !hasPrice) {
    return null;
  }

  const lines = rawMd
    ? rawMd
        .split(/\r?\n/)
        .map((l) => l.replace(/[#*_`>|]/g, " ").replace(/\s+/g, " ").trim())
        .filter((l) => l.length > 15 && l.length < 220)
    : [];

  const priceLineRe = /(?:₹|rs\.?|inr)\s*\d+/i;
  const stayRe = /(?:hotel|room|stay|lodge|ttdc|resort|hostel|night|tariff)/i;
  const transitRe = /(?:bus|train|tnstc|setc|irctc|express|fare|ghat|railway)/i;
  const entryRe = /(?:entry|ticket|boating|park|garden|museum|temple|fee|camera)/i;
  const foodRe = /(?:food|meal|thali|breakfast|lunch|dinner|mess|canteen)/i;

  const pricedLines = lines.filter((l) => priceLineRe.test(l));
  const stays = pricedLines.filter((l) => stayRe.test(l)).slice(0, 3);
  const transit = pricedLines.filter((l) => transitRe.test(l)).slice(0, 3);
  const entryFees = pricedLines.filter((l) => entryRe.test(l)).slice(0, 3);
  const food = pricedLines.filter((l) => foodRe.test(l)).slice(0, 2);

  const highlights = pricedLines
    .filter((l) => !stays.includes(l) && !transit.includes(l) && !entryFees.includes(l) && !food.includes(l))
    .slice(0, 2);

  if (stays.length === 0 && transit.length === 0 && entryFees.length === 0 && food.length === 0 && highlights.length === 0 && desc) {
    highlights.push(desc.slice(0, 220));
  }

  return { title, url, description: desc, stays, transit, entryFees, food, highlights };
}
