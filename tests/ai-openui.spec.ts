import { test, expect } from "@playwright/test";

test.describe("Sikkanam AI (/ai) — Context-Aware OpenUI & Consistency E2E", () => {
  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => {
      window.localStorage.setItem("sikkanam-version", "2.6.5");
      window.localStorage.setItem("sikkanam_welcome_auth_dismissed", "true");
      window.sessionStorage.setItem("sikkanam_welcome_auth_dismissed", "true");
      window.sessionStorage.setItem("sikkanam_pwa_dismissed_session", "true");
    });
  });

  test("1. Simple greeting renders plain text without forcing OpenUI or charts", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.route("**/api/chat", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reply: "Vanakkam! I am Sikkanam AI, your Tamil Nadu budget travel companion. Where would you like to travel?",
        }),
      });
    });

    await page.goto("/ai");
    const input = page.getByPlaceholder(/Ask about a trip, budget, route/i);
    await expect(input).toBeVisible({ timeout: 10000 });

    await input.fill("hi");
    await page.getByRole("button", { name: "Send" }).click();

    await expect(page.getByText(/Vanakkam! I am Sikkanam AI/i)).toBeVisible({ timeout: 10000 });
    await expect(page.locator("table")).toHaveCount(0);
    await expect(page.locator(".recharts-wrapper")).toHaveCount(0);
    expect(pageErrors).toHaveLength(0);
  });

  test("2. Waterfall query renders OpenUI Table with names, locations, distances, and costs without a chart", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.route("**/api/chat", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reply: [
            'root = Stack([header, placesTable, tipCallout], "column", "m")',
            'header = CardHeader("Top Waterfalls Near Chennai", "Names, locations, distances & estimated trip costs")',
            'placesTable = Table([Col("Waterfall / Spot", ["Tada Falls", "Hogenakkal Falls"], "string"), Col("Location", ["Tirupati Border", "Dharmapuri District"], "string"), Col("Distance", ["~95 km", "~340 km"], "string"), Col("Est. Cost (₹)", [850, 2600], "number")])',
            'tipCallout = Callout("info", "Sikkanam Budget Tip", "Carry cash for local TNSTC buses and entry tickets.")',
          ].join("\n"),
        }),
      });
    });

    await page.goto("/ai");
    await page.getByRole("button", { name: /Best waterfalls near Chennai/i }).click();

    await expect(page.getByText("Top Waterfalls Near Chennai")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Tada Falls")).toBeVisible();
    await expect(page.getByText("Dharmapuri District")).toBeVisible();
    await expect(page.getByText("~95 km")).toBeVisible();
    await expect(page.locator("table")).toHaveCount(1);
    await expect(page.locator(".recharts-wrapper")).toHaveCount(0);
    expect(pageErrors).toHaveLength(0);
  });

  test("3. Full trip plan renders OpenUI budget report (CardHeader, Table, Tabs) and fits mobile viewport", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/ai");

    await page.getByRole("button", { name: /2-day Ooty trip under/i }).click();

    await expect(page.getByText(/Ooty/i).first()).toBeVisible({ timeout: 25000 });
    await expect(page.locator("table").first()).toBeVisible({ timeout: 15000 });

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasHorizontalOverflow).toBe(false);
    expect(pageErrors).toHaveLength(0);
  });

  test("4. Shows inline Retry card on API failure and recovers on retry", async ({ page }) => {
    let attempts = 0;
    await page.route("**/api/chat", async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Upstream timeout" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          reply: "Ooty is best visited from October to June when the weather is cool and clear.",
        }),
      });
    });

    await page.goto("/ai");
    const input = page.getByPlaceholder(/Ask about a trip, budget, route/i);
    await input.fill("Best season for Ooty?");
    await page.getByRole("button", { name: "Send" }).click();

    const retryBtn = page.getByRole("button", { name: /Retry/i });
    await expect(retryBtn).toBeVisible({ timeout: 10000 });

    await retryBtn.click();
    await expect(page.getByText(/October to June/i)).toBeVisible({ timeout: 10000 });
    await expect(retryBtn).toHaveCount(0);
  });
});
