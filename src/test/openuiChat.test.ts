import { describe, it, expect, vi, afterEach } from "vitest";
import { createParser } from "@openuidev/react-lang";
import { library } from "@/lib/openui";

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("Sikkanam AI OpenUI Integration & Scraping", () => {
  it("parses offline trip plan OpenUI Lang with zero fatal errors", async () => {
    delete process.env.SIKKANAM_PLAN_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.SCRAPEGRAPH_API_KEY;

    const { default: handler } = await import("../../api/chat.js");

    const req = {
      method: "POST",
      headers: { host: "localhost:5173", origin: "http://localhost:5173" },
      socket: { remoteAddress: "127.0.0.1" },
      body: {
        messages: [{ role: "user", content: "2-day Ooty budget trip from Coimbatore" }],
      },
    };
    let statusCode = 200;
    let payload: { reply?: string; offline?: boolean } = {};
    const res = {
      setHeader: () => res,
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(data: typeof payload) {
        payload = data;
        return res;
      },
      end() {
        return res;
      },
    };

    await handler(req, res);

    expect(statusCode).toBe(200);
    expect(payload.reply).toContain("root = Stack(");
    expect(payload.reply).toContain("BarChart(");
    expect(payload.reply).toContain("Table(");
    expect(payload.reply).toContain("Tabs(");

    const parser = createParser(library.toJSONSchema(), "Stack");
    const parsed = parser.parse(payload.reply || "");
    expect(parsed.meta?.errors || []).toEqual([]);
    expect(parsed.root).toBeTruthy();
  });

  it("extracts concrete tariff lines from Firecrawl scraped markdown", async () => {
    process.env.FIRECRAWL_API_KEY = "fc-scrape-test";

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [
          {
            title: "TTDC Ooty Tariff Guide 2026",
            description: "Official room rates",
            markdown:
              "# Welcome\nSkip to content\nTTDC Hotel Tamil Nadu Ooty Double Room Tariff: ₹1,850 per night.\nTNSTC Ghat Bus Fare Mettupalayam to Ooty: ₹80 per person.\nBotanical Garden Entry Ticket: ₹50 for adults.",
          },
        ],
      }),
    } as Response);

    const { queryFirecrawlLive, formatGroundedContext } = await import("../../api/_utils/firecrawlGrounding.js");
    const result = await queryFirecrawlLive("Ooty 2 day trip", "Ooty");

    expect(result).toBeTruthy();
    expect(result?.snippets[0]).toContain("₹1,850 per night");
    expect(result?.snippets[0]).toContain("₹80 per person");
    expect(result?.snippets[0]).not.toContain("Skip to content");
    expect(result?.structuredJson?.stays[0]).toContain("₹1,850 per night");
    expect(result?.structuredJson?.transit[0]).toContain("₹80 per person");
    expect(result?.structuredJson?.entryFees[0]).toContain("₹50 for adults");

    const formatted = formatGroundedContext({ destination: "Ooty", firecrawl: result, benchmark: null });
    expect(formatted).toContain("Firecrawl Live Web Findings (Parsed JSON):");
    expect(formatted).toContain('"stays"');
  });
});
