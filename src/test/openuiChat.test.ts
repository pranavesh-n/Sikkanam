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

  it("presents waterfall names, locations, distances, and costs without a gratuitous BarChart", async () => {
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
        messages: [{ role: "user", content: "Best waterfalls near Chennai" }],
      },
    };
    let statusCode = 200;
    let payload: { reply?: string } = {};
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
    expect(payload.reply).toContain("Table(");
    expect(payload.reply).toContain("Location");
    expect(payload.reply).toContain("Distance");
    expect(payload.reply).toContain("km");
    expect(payload.reply).not.toContain("BarChart(");

    const parser = createParser(library.toJSONSchema(), "Stack");
    const parsed = parser.parse(payload.reply || "");
    expect(parsed.meta?.errors || []).toEqual([]);
    expect(parsed.root).toBeTruthy();
  });

  it("responds to simple greetings in plain text without forcing OpenUI Lang", async () => {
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
        messages: [{ role: "user", content: "hi" }],
      },
    };
    let statusCode = 200;
    let payload: { reply?: string } = {};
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
    expect(payload.reply).toBeTruthy();
    expect(payload.reply).not.toContain("root = Stack(");
  });

async function invokeChat(message: string) {
  const { default: handler } = await import("../../api/chat.js");
  const req = {
    method: "POST",
    headers: { host: "localhost:5173", origin: "http://localhost:5173" },
    socket: { remoteAddress: "127.0.0.1" },
    body: { messages: [{ role: "user", content: message }] },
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
  return { statusCode, payload };
}

  it("allows live LLM to respond in plain text when OpenUI is not needed", async () => {
    process.env.SIKKANAM_PLAN_API_KEY = "gsk_test_key";
    delete process.env.GEMINI_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.SCRAPEGRAPH_API_KEY;

    let capturedSystemPrompt = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body || "{}"));
      capturedSystemPrompt = body.messages?.[0]?.content || "";
      return {
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: "The best time to visit Ooty is October to June, with pleasant weather between 12°C and 22°C.",
              },
            },
          ],
        }),
      } as Response;
    });

    const { statusCode, payload } = await invokeChat("What is the best season to visit Kodaikanal for trekking?");

    expect(statusCode).toBe(200);
    expect(capturedSystemPrompt).not.toContain("MANDATORY OPENUI OUTPUT");
    expect(capturedSystemPrompt).toContain("PLAIN TEXT WHEN APPROPRIATE");
    expect(payload.reply).toContain("October to June");
    expect(payload.reply).not.toContain("root = Stack(");
  });

  it("accepts and validates live LLM OpenUI Lang when structured UI is needed", async () => {
    process.env.SIKKANAM_PLAN_API_KEY = "gsk_test_key";
    delete process.env.GEMINI_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.SCRAPEGRAPH_API_KEY;

    const openuiReply = [
      'root = Stack([header, placesTable], "column", "m")',
      'header = CardHeader("Top Waterfalls Near Chennai", "Names, districts, distances & estimated costs")',
      'placesTable = Table([Col("Waterfall", ["Tada Falls", "Hogenakkal Falls"], "string"), Col("Location", ["Tirupati Border", "Dharmapuri District"], "string"), Col("Distance", ["~95 km", "~340 km"], "string"), Col("Est. Cost (₹)", [800, 2400], "number")])',
    ].join("\n");

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: openuiReply } }],
      }),
    } as Response);

    const { statusCode, payload } = await invokeChat("Best waterfalls near Salem for a 1-day trip");

    expect(statusCode).toBe(200);
    expect(payload.reply).toContain("root = Stack(");
    expect(payload.reply).toContain("Tada Falls");
    expect(payload.reply).not.toContain("BarChart(");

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

  it("falls back to the next Groq model when primary returns empty content", async () => {
    process.env.SIKKANAM_PLAN_API_KEY = "gsk_test_key";
    delete process.env.GEMINI_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.SCRAPEGRAPH_API_KEY;

    const calledModels: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init?.body || "{}"));
      if (String(url).includes("groq.com")) {
        calledModels.push(body.model);
        if (calledModels.length === 1) {
          return {
            ok: true,
            json: async () => ({ choices: [{ message: { content: "   " } }] }),
          } as Response;
        }
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: "Madurai temples are best visited from October to March." } }],
          }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    });

    const { statusCode, payload } = await invokeChat("Best season to visit Madurai temples?");
    expect(statusCode).toBe(200);
    expect(calledModels.length).toBe(2);
    expect(calledModels[0]).toBe("openai/gpt-oss-120b");
    expect(calledModels[1]).toBe("openai/gpt-oss-20b");
    expect(payload.reply).toContain("October to March");
  });
});
