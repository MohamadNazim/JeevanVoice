import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const ROUTES = ["/live", "/bystander", "/dispatch", "/driver"];

async function launchBrowser() {
  try {
    return await chromium.launch();
  } catch {
    return await chromium.launch({ channel: "chrome" });
  }
}

async function main() {
  const browser = await launchBrowser();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });

  const summary = [];

  for (const route of ROUTES) {
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    const cartoRequests = [];

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("request", (req) => {
      if (req.url().includes("cartocdn.com")) cartoRequests.push(req.url());
    });

    const res = await page.goto(`${BASE}${route}`, {
      waitUntil: "load",
    });
    const expectsMap = route === "/live" || route === "/dispatch";
    if (expectsMap) {
      const deadline = Date.now() + 6000;
      while (cartoRequests.length === 0 && Date.now() < deadline) {
        await page.waitForTimeout(250);
      }
    } else {
      await page.waitForTimeout(1200);
    }

    const status = res?.status() ?? 0;
    const pass =
      status === 200 &&
      pageErrors.length === 0 &&
      consoleErrors.length === 0 &&
      (!expectsMap || cartoRequests.length > 0);

    summary.push({
      route,
      status,
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
      cartoRequests: cartoRequests.length,
      pass: pass ? "PASS" : "FAIL",
    });

    if (!pass) {
      console.error(`Smoke failure on ${route}:`, {
        pageErrors,
        consoleErrors,
        cartoRequests,
      });
    }
    await page.close();
  }

  await browser.close();
  console.table(summary);
  if (summary.some((s) => s.pass !== "PASS")) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
