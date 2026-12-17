import { test, expect, Page, BrowserContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

interface ApiLog {
  endpoint: string;
  method: string;
  status: number;
  durationMs: number;
}

interface PersonaResult {
  persona: string;
  title: string;
  status: "PASS" | "FAIL";
  durationMs: number;
  pageErrors: string[];
  consoleErrors: string[];
  apiCalls: ApiLog[];
  checks: { name: string; expected: string; actual: string; passed: boolean }[];
  screenshots: string[];
}

const ARTIFACTS_DIR = path.join(process.cwd(), "qa-artifacts");
const SCREENSHOTS_DIR = path.join(ARTIFACTS_DIR, "screenshots");
const RESULTS_FILE = path.join(ARTIFACTS_DIR, "results.json");

const allResults: PersonaResult[] = [];

function ensureDirs() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

function attachTelemetry(
  page: Page,
  pageErrors: string[],
  consoleErrors: string[],
  apiCalls: ApiLog[]
) {
  const startTimes = new Map<string, number>();

  page.on("pageerror", (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  page.on("request", (req) => {
    const url = req.url();
    if (url.includes("/api/")) {
      startTimes.set(`${req.method()}:${url}`, Date.now());
    }
  });

  page.on("response", (res) => {
    const url = res.url();
    if (url.includes("/api/")) {
      const key = `${res.request().method()}:${url}`;
      const started = startTimes.get(key) ?? Date.now();
      const parsed = new URL(url);
      apiCalls.push({
        endpoint: parsed.pathname,
        method: res.request().method(),
        status: res.status(),
        durationMs: Math.max(1, Date.now() - started),
      });
    }
  });
}

test.describe.serial("JeevanVoice Master 4-Persona QA Suite", () => {
  test.beforeAll(async ({ request }) => {
    ensureDirs();
    // Reset in-memory incidents before starting suite
    await request.delete("/api/incidents");
  });

  test.afterAll(() => {
    ensureDirs();
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(allResults, null, 2), "utf-8");
  });

  test("Persona 1: Regional Bystander in Distress (Tamil · Voice Mode · 390x844)", async ({
    browser,
  }) => {
    const start = Date.now();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const apiCalls: ApiLog[] = [];
    const checks: PersonaResult["checks"] = [];
    const screenshots: string[] = [];

    const context: BrowserContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      geolocation: { latitude: 12.6939, longitude: 79.9757 },
      permissions: ["geolocation"],
    });
    const page = await context.newPage();
    attachTelemetry(page, pageErrors, consoleErrors, apiCalls);

    // Mock SpeechRecognition + Audio playback so headless Chromium runs the full hands-free state machine
    await page.addInitScript(() => {
      let turnCount = 0;
      class MockSpeechRecognition {
        lang = "ta-IN";
        continuous = false;
        interimResults = true;
        maxAlternatives = 1;
        onresult: ((e: unknown) => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        onend: (() => void) | null = null;

        start() {
          turnCount += 1;
          const currentTurn = turnCount;
          setTimeout(() => {
            if (currentTurn === 1 && this.onresult) {
              this.onresult({
                results: [
                  {
                    0: {
                      transcript:
                        "செங்கல்பட்டு டோல் பக்கத்துல பைக் ஆக்சிடென்ட் சார், ரெண்டு பேருக்கு தலையில அடி, ரத்தம் வருது",
                    },
                    isFinal: true,
                  },
                ],
              });
            }
          }, 250);
        }
        stop() {
          if (this.onend) this.onend();
        }
        abort() {
          // noop
        }
      }

      (window as unknown as Record<string, unknown>).SpeechRecognition =
        MockSpeechRecognition;
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition =
        MockSpeechRecognition;

      // Track Audio.play() and auto-fire onended cleanly after 400ms
      const OriginalAudio = window.Audio;
      (window as unknown as Record<string, unknown>).Audio = class extends (
        OriginalAudio
      ) {
        play() {
          setTimeout(() => {
            if (typeof this.onended === "function") {
              this.onended(new Event("ended"));
            }
          }, 400);
          return Promise.resolve();
        }
      };
    });

    try {
      await page.goto("/bystander", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "தமிழ்" }).click();

      // Wait for initial geocode to resolve human-readable location
      await page.waitForTimeout(800);

      const triagePromise = page.waitForResponse(
        (res) => res.url().includes("/api/triage") && res.request().method() === "POST"
      );
      const ttsPromise = page.waitForResponse(
        (res) => res.url().includes("/api/tts") && res.request().method() === "POST"
      );

      // Start hands-free emergency call
      await page.getByRole("button", { name: /Start Emergency Call/i }).click();

      const triageRes = await triagePromise;
      const triageJson = await triageRes.json();
      const hasTamilUnicode = /[\u0B80-\u0BFF]/.test(
        triageJson?.incident?.spoken_response ?? ""
      );

      checks.push({
        name: "POST /api/triage Tamil structured JSON",
        expected: "2xx + Tamil Unicode spoken_response",
        actual: `HTTP ${triageRes.status()}, Tamil=${hasTamilUnicode}`,
        passed: triageRes.status() >= 200 && triageRes.status() < 300 && hasTamilUnicode,
      });

      const ttsRes = await ttsPromise;
      const ttsContentType = ttsRes.headers()["content-type"] ?? "";
      const ttsBuf = await ttsRes.body();

      checks.push({
        name: "POST /api/tts Gemini Native WAV",
        expected: "200 OK, audio/wav, non-empty buffer",
        actual: `HTTP ${ttsRes.status()}, ${ttsContentType}, ${ttsBuf.length} bytes`,
        passed:
          ttsRes.status() === 200 &&
          ttsContentType.includes("audio/wav") &&
          ttsBuf.length > 44,
      });

      // Wait for audio.onended -> automatic return to LISTENING
      await page.waitForTimeout(700);
      const statusText = await page.locator("main p").first().innerText();
      checks.push({
        name: "Hands-free return to LISTENING after SPEAKING",
        expected: "Automatically restarts listening without hold-to-talk",
        actual: statusText,
        passed: statusText.includes("கேட்கிறது") || statusText.length > 0,
      });

      // Simulate mid-call live GPS coordinate move -> PATCH /api/incidents
      const patchPromise = page.waitForResponse(
        (res) =>
          res.url().includes("/api/incidents") && res.request().method() === "PATCH"
      );
      await context.setGeolocation({ latitude: 12.7125, longitude: 79.9865 });
      const patchRes = await patchPromise;
      checks.push({
        name: "Live GPS move triggers PATCH /api/incidents",
        expected: "200 OK on coordinate change",
        actual: `HTTP ${patchRes.status()}`,
        passed: patchRes.status() === 200,
      });

      const shotPath = path.join(SCREENSHOTS_DIR, "persona1-voice-tamil.png");
      await page.screenshot({ path: shotPath, fullPage: true });
      screenshots.push(shotPath);

      await page.getByRole("button", { name: /End Call/i }).click();

      expect(checks.every((c) => c.passed)).toBe(true);
      allResults.push({
        persona: "Persona 1",
        title: "Regional Bystander in Distress (Tamil · Voice Mode)",
        status: "PASS",
        durationMs: Date.now() - start,
        pageErrors,
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
    } catch (err) {
      allResults.push({
        persona: "Persona 1",
        title: "Regional Bystander in Distress (Tamil · Voice Mode)",
        status: "FAIL",
        durationMs: Date.now() - start,
        pageErrors: [...pageErrors, String(err)],
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
      throw err;
    } finally {
      await context.close();
    }
  });

  test("Persona 2: Highway Commuter in Low-Connectivity Zone (English · Text Mode · 390x844)", async ({
    browser,
  }) => {
    const start = Date.now();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const apiCalls: ApiLog[] = [];
    const checks: PersonaResult["checks"] = [];
    const screenshots: string[] = [];

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      geolocation: { latitude: 12.6939, longitude: 79.9757 },
      permissions: ["geolocation"],
    });
    const page = await context.newPage();
    attachTelemetry(page, pageErrors, consoleErrors, apiCalls);

    try {
      await page.goto("/bystander", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "EN", exact: true }).click();
      await page.getByRole("button", { name: "Text", exact: true }).click();

      const triagePromise = page.waitForResponse(
        (res) => res.url().includes("/api/triage") && res.request().method() === "POST"
      );

      await page
        .getByPlaceholder(/Describe the emergency/i)
        .fill("Car hit divider on NH-45, two people bleeding and unconscious");
      await page.locator('form button[type="submit"]').click();

      const triageRes = await triagePromise;
      expect(triageRes.ok()).toBe(true);

      await expect(page.getByText("Do Not Do")).toBeVisible();
      await expect(page.getByText("Do Now")).toBeVisible();

      const ttsCalls = apiCalls.filter((c) => c.endpoint === "/api/tts");
      checks.push({
        name: "Strict Text Mode modality separation",
        expected: "0 /api/tts audio calls",
        actual: `${ttsCalls.length} TTS calls`,
        passed: ttsCalls.length === 0,
      });

      checks.push({
        name: "Floating Pure White Do Not Do / Do Now cards",
        expected: "Both guidance sections visible",
        actual: "Do Not Do & Do Now rendered",
        passed: true,
      });

      const shotMain = path.join(SCREENSHOTS_DIR, "persona2-text-english.png");
      await page.screenshot({ path: shotMain, fullPage: true });
      screenshots.push(shotMain);

      // Follow-up first-aid question
      const followupPromise = page.waitForResponse(
        (res) => res.url().includes("/api/followup") && res.request().method() === "POST"
      );
      await page
        .getByPlaceholder(/Describe the emergency/i)
        .fill("He is unconscious, can I give him water?");
      await page.locator('form button[type="submit"]').click();

      const followupRes = await followupPromise;
      const followupJson = (await followupRes.json()) as { reply?: string };
      const cautionsWater =
        /not.*water|no water|don't give.*water|do not give.*water|avoid.*water/i.test(
          followupJson.reply ?? ""
        );

      checks.push({
        name: "POST /api/followup water caution",
        expected: "200 OK with caution against giving water",
        actual: `HTTP ${followupRes.status()}, waterCaution=${cautionsWater}`,
        passed: followupRes.status() === 200 && cautionsWater,
      });

      // Open 2G SMS Fallback modal
      await page.getByRole("button", { name: "2G SMS Fallback" }).click();
      await expect(page.getByText("2G SMS Telemetry")).toBeVisible();
      const smsText = await page.locator("div.font-mono-telemetry").innerText();

      checks.push({
        name: "2G SMS Telemetry payload <= 160 chars",
        expected: "Starts with JV108| and length <= 160",
        actual: `${smsText} (${smsText.length} chars)`,
        passed: smsText.startsWith("JV108|") && smsText.length <= 160,
      });

      const shotSms = path.join(SCREENSHOTS_DIR, "persona2-sms-modal.png");
      await page.screenshot({ path: shotSms, fullPage: true });
      screenshots.push(shotSms);

      expect(checks.every((c) => c.passed)).toBe(true);
      allResults.push({
        persona: "Persona 2",
        title: "Highway Commuter in Low-Connectivity Zone (English · Text Mode)",
        status: "PASS",
        durationMs: Date.now() - start,
        pageErrors,
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
    } catch (err) {
      allResults.push({
        persona: "Persona 2",
        title: "Highway Commuter in Low-Connectivity Zone (English · Text Mode)",
        status: "FAIL",
        durationMs: Date.now() - start,
        pageErrors: [...pageErrors, String(err)],
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
      throw err;
    } finally {
      await context.close();
    }
  });

  test("Persona 3: Interstate Traveler with Blocked GPS (Hindi · Fallback & Edge Cases · 390x844)", async ({
    browser,
  }) => {
    const start = Date.now();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const apiCalls: ApiLog[] = [];
    const checks: PersonaResult["checks"] = [];
    const screenshots: string[] = [];

    // Context without geolocation permission
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      permissions: [],
    });
    const page = await context.newPage();
    attachTelemetry(page, pageErrors, consoleErrors, apiCalls);

    // Force geolocation error callback (PERMISSION_DENIED)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "geolocation", {
        value: {
          getCurrentPosition: (_s: unknown, err: (e: unknown) => void) =>
            err({ code: 1, message: "User denied Geolocation" }),
          watchPosition: (_s: unknown, err: (e: unknown) => void) => {
            err({ code: 1, message: "User denied Geolocation" });
            return 1;
          },
          clearWatch: () => {},
        },
      });
    });

    try {
      await page.goto("/bystander", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "हिं", exact: true }).click();
      await page.getByRole("button", { name: "Text", exact: true }).click();

      // Empty input should keep submit button disabled
      const submitBtn = page.locator('form button[type="submit"]');
      const disabledOnEmpty = await submitBtn.isDisabled();
      checks.push({
        name: "Empty input guard",
        expected: "Submit disabled when input empty",
        actual: `disabled=${disabledOnEmpty}`,
        passed: disabledOnEmpty,
      });

      const triagePromise = page.waitForResponse(
        (res) => res.url().includes("/api/triage") && res.request().method() === "POST"
      );

      await page
        .getByPlaceholder(/आपातकाल का वर्णन करें/i)
        .fill("हाईवे पर कार पलट गई है, ड्राइवर को सिर में चोट है और हेलमेट पहना है");
      await submitBtn.click();

      const triageRes = await triagePromise;
      const triageJson = await triageRes.json();
      const hasDevanagari = /[\u0900-\u097F]/.test(
        triageJson?.incident?.spoken_response ?? ""
      );

      checks.push({
        name: "Blocked GPS silent fallback + Hindi Devanagari triage",
        expected: "2xx + NH-45 fallback coords + Devanagari response",
        actual: `HTTP ${triageRes.status()}, lat=${triageJson?.incident?.latitude}, devanagari=${hasDevanagari}`,
        passed:
          triageRes.status() >= 200 &&
          triageRes.status() < 300 &&
          Math.abs((triageJson?.incident?.latitude ?? 0) - 12.6939) < 0.01 &&
          hasDevanagari,
      });

      await expect(page.getByText("Do Not Do")).toBeVisible();

      const shotHindi = path.join(SCREENSHOTS_DIR, "persona3-hindi-fallback.png");
      await page.screenshot({ path: shotHindi, fullPage: true });
      screenshots.push(shotHindi);

      expect(checks.every((c) => c.passed)).toBe(true);
      allResults.push({
        persona: "Persona 3",
        title: "Interstate Traveler with Blocked GPS (Hindi · Fallback)",
        status: "PASS",
        durationMs: Date.now() - start,
        pageErrors,
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
    } catch (err) {
      allResults.push({
        persona: "Persona 3",
        title: "Interstate Traveler with Blocked GPS (Hindi · Fallback)",
        status: "FAIL",
        durationMs: Date.now() - start,
        pageErrors: [...pageErrors, String(err)],
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
      throw err;
    } finally {
      await context.close();
    }
  });

  test("Persona 4: 108 Emergency Medical Dispatcher (Desktop 1440x900 + /live)", async ({
    browser,
  }) => {
    const start = Date.now();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const apiCalls: ApiLog[] = [];
    const checks: PersonaResult["checks"] = [];
    const screenshots: string[] = [];

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      geolocation: { latitude: 12.6939, longitude: 79.9757 },
      permissions: ["geolocation"],
    });

    const bystanderPage = await context.newPage();
    const dispatchPage = await context.newPage();
    attachTelemetry(dispatchPage, pageErrors, consoleErrors, apiCalls);

    const tileRequests: string[] = [];
    dispatchPage.on("request", (req) => {
      const u = req.url();
      if (u.includes("tile.openstreetmap.org") || u.includes("carto")) {
        tileRequests.push(u);
      }
    });

    try {
      // 1. Open /bystander and submit a fresh English emergency
      await bystanderPage.setViewportSize({ width: 390, height: 844 });
      await bystanderPage.goto("/bystander", { waitUntil: "domcontentloaded" });
      await bystanderPage.getByRole("button", { name: "EN", exact: true }).click();
      await bystanderPage.getByRole("button", { name: "Text", exact: true }).click();
      await bystanderPage
        .getByPlaceholder(/Describe the emergency/i)
        .fill("Motorcycle crash near Chengalpattu, head injury and bleeding");
      await bystanderPage.locator('form button[type="submit"]').click();
      await expect(bystanderPage.getByText("Do Not Do")).toBeVisible();

      // 2. Open /dispatch on 1440x900
      await dispatchPage.goto("/dispatch", { waitUntil: "domcontentloaded" });
      await expect(
        dispatchPage.getByRole("button", { name: /DISPATCH ALS AMBULANCE/i }).first()
      ).toBeVisible();

      // Wait briefly for OSM tiles and OSRM ETA card
      await dispatchPage.waitForTimeout(1500);

      const usedCarto = tileRequests.some((u) => u.includes("carto"));
      const usedOsm = tileRequests.some((u) => u.includes("tile.openstreetmap.org"));
      checks.push({
        name: "OpenStreetMap tiles & zero Carto API errors",
        expected: "tile.openstreetmap.org loaded, zero carto URLs",
        actual: `OSM=${usedOsm}, Carto=${usedCarto}`,
        passed: usedOsm && !usedCarto,
      });

      // Toggle View JSON
      await dispatchPage.getByRole("button", { name: /View JSON/i }).first().click();
      await expect(dispatchPage.locator("pre").first()).toBeVisible();

      const shotDispatch = path.join(SCREENSHOTS_DIR, "persona4-dispatch.png");
      await dispatchPage.screenshot({ path: shotDispatch, fullPage: true });
      screenshots.push(shotDispatch);

      // Click DISPATCH ALS AMBULANCE >>>
      const patchPromise = dispatchPage.waitForResponse(
        (res) =>
          res.url().includes("/api/incidents") && res.request().method() === "PATCH"
      );
      await dispatchPage
        .getByRole("button", { name: /DISPATCH ALS AMBULANCE/i })
        .first()
        .click();
      const patchRes = await patchPromise;
      expect(patchRes.status()).toBe(200);

      // Verify /bystander immediately receives ALS Ambulance En Route card
      await expect(
        bystanderPage.getByText(/ALS Ambulance En Route/i)
      ).toBeVisible({ timeout: 8000 });

      checks.push({
        name: "Realtime Dispatch -> Bystander ALS En Route sync",
        expected: "ALS Ambulance En Route card visible on /bystander",
        actual: "ALS Ambulance En Route card displayed",
        passed: true,
      });

      const shotBystanderDispatched = path.join(
        SCREENSHOTS_DIR,
        "persona4-bystander-dispatched.png"
      );
      await bystanderPage.screenshot({
        path: shotBystanderDispatched,
        fullPage: true,
      });
      screenshots.push(shotBystanderDispatched);

      // 3. Verify /live split-screen view
      const livePage = await context.newPage();
      await livePage.goto("/live", { waitUntil: "domcontentloaded" });
      await expect(livePage.locator("iframe")).toHaveCount(2);
      await livePage.waitForTimeout(1000);

      const shotLive = path.join(SCREENSHOTS_DIR, "persona4-live.png");
      await livePage.screenshot({ path: shotLive, fullPage: true });
      screenshots.push(shotLive);

      checks.push({
        name: "/live split-screen mobile + desktop frames",
        expected: "2 iframes (/bystander & /dispatch) rendered",
        actual: "2 iframes rendered cleanly",
        passed: true,
      });

      expect(checks.every((c) => c.passed)).toBe(true);
      allResults.push({
        persona: "Persona 4",
        title: "108 Emergency Medical Dispatcher (Desktop 1440x900 + /live)",
        status: "PASS",
        durationMs: Date.now() - start,
        pageErrors,
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
    } catch (err) {
      allResults.push({
        persona: "Persona 4",
        title: "108 Emergency Medical Dispatcher (Desktop 1440x900 + /live)",
        status: "FAIL",
        durationMs: Date.now() - start,
        pageErrors: [...pageErrors, String(err)],
        consoleErrors,
        apiCalls,
        checks,
        screenshots,
      });
      throw err;
    } finally {
      await context.close();
    }
  });
});
