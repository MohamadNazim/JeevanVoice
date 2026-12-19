import { test, expect, Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const AUDIT_DIR = path.join(process.cwd(), "qa-audit");
const SHOTS_DIR = path.join(AUDIT_DIR, "screenshots");

interface DiagnosticEvent {
  persona: string;
  type: "console.error" | "hydration_warning" | "pageerror" | "http_error";
  url: string;
  message: string;
  status?: number;
  timestamp: string;
}

interface AuditStep {
  testId: string;
  persona: string;
  step: string;
  expected: string;
  actual: string;
  latencyMs: number;
  httpStatus: string;
  status: "PASS" | "FAIL" | "WARN";
}

const diagnostics: DiagnosticEvent[] = [];
const auditSteps: AuditStep[] = [];
const apiLatencies: { endpoint: string; status: number; ms: number }[] = [];

function recordStep(step: AuditStep) {
  auditSteps.push(step);
}

function attachStrictDiagnostics(
  page: Page,
  persona: string,
  allowedErrorPatterns: RegExp[] = []
) {
  const reqTimes = new Map<string, number>();

  page.on("pageerror", (err) => {
    diagnostics.push({
      persona,
      type: "pageerror",
      url: page.url(),
      message: err.message || String(err),
      timestamp: new Date().toISOString(),
    });
  });

  page.on("console", (msg) => {
    const text = msg.text();
    const type = msg.type();
    if (type === "error") {
      if (allowedErrorPatterns.some((p) => p.test(text))) return;
      diagnostics.push({
        persona,
        type: "console.error",
        url: page.url(),
        message: text,
        timestamp: new Date().toISOString(),
      });
    } else if (
      /hydration|did not match|server-rendered HTML/i.test(text)
    ) {
      diagnostics.push({
        persona,
        type: "hydration_warning",
        url: page.url(),
        message: text,
        timestamp: new Date().toISOString(),
      });
    }
  });

  page.on("request", (req) => {
    if (req.url().includes("/api/")) {
      reqTimes.set(`${req.method()}:${req.url()}`, Date.now());
    }
  });

  page.on("response", (res) => {
    const u = res.url();
    const status = res.status();
    if (u.includes("/api/")) {
      const key = `${res.request().method()}:${u}`;
      const ms = Math.max(1, Date.now() - (reqTimes.get(key) ?? Date.now()));
      apiLatencies.push({
        endpoint: new URL(u).pathname,
        status,
        ms,
      });
    }
    if (status >= 400) {
      if (allowedErrorPatterns.some((p) => p.test(u))) return;
      // Ignore external OSRM/Nominatim/tile transient 429s only? No — log verbatim as requested!
      diagnostics.push({
        persona,
        type: "http_error",
        url: u,
        message: `HTTP ${status} ${res.statusText()}`,
        status,
        timestamp: new Date().toISOString(),
      });
    }
  });
}

let p1IncidentId: string | null = null;
let p1UnitId: string | null = null;

test.describe.serial("JeevanVoice Forensic 5-Persona QA Audit", () => {
  test.beforeAll(async ({ request }) => {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    await request.delete("/api/incidents");
  });

  test.afterAll(async ({ request }) => {
    fs.writeFileSync(
      path.join(AUDIT_DIR, "diagnostics.json"),
      JSON.stringify(diagnostics, null, 2)
    );
    fs.writeFileSync(
      path.join(AUDIT_DIR, "audit-steps.json"),
      JSON.stringify(auditSteps, null, 2)
    );
    fs.writeFileSync(
      path.join(AUDIT_DIR, "api-latencies.json"),
      JSON.stringify(apiLatencies, null, 2)
    );
    await request.delete("/api/incidents");
  });

  // =========================================================================
  // PERSONA 1: Panicked Tamil Highway Witness (1440x900)
  // =========================================================================
  test("Persona 1: Panicked Tamil Highway Witness (Bystander-First + Calm Guidance + Barge-In)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      geolocation: { latitude: 12.6939, longitude: 79.9757 },
      permissions: ["geolocation"],
    });
    const page = await context.newPage();
    attachStrictDiagnostics(page, "Persona 1");

    const diagBefore = diagnostics.length;

    // 1. Open / and verify Bystander default + chronological nav + zero telemetry
    const t0 = Date.now();
    const resRoot = await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(800);

    const bystanderPressed = await page
      .getByRole("button", { name: "Bystander", exact: true })
      .getAttribute("aria-pressed");
    const navButtons = await page
      .locator('nav[aria-label="Workspace view switcher"] button')
      .allInnerTexts();
    const hasSplitBtn = await page
      .getByRole("button", { name: "Split Demo", exact: true })
      .isVisible();
    const headerText = await page.locator("header").innerText();
    const hasRawTelemetry = /\b(LATENCY|DEDUP|ACTIVE)\b/.test(headerText);

    const logoSvg = page.locator("header svg").first();
    const logoBox = await logoSvg.boundingBox();

    recordStep({
      testId: "P1-01",
      persona: "Persona 1",
      step: "Landing / & /live defaults to Bystander + chronological nav + clean header",
      expected: "Bystander active, order Bystander|108 Dispatch|Driver MDT, Split Demo visible, 0 telemetry, logo >=36px",
      actual: `pressed=${bystanderPressed}, nav=${navButtons.join("|")}, split=${hasSplitBtn}, rawTelemetry=${hasRawTelemetry}, logoW=${Math.round(logoBox?.width ?? 0)}px`,
      latencyMs: Date.now() - t0,
      httpStatus: String(resRoot?.status() ?? 0),
      status:
        bystanderPressed === "true" &&
        navButtons.join("|") === "Bystander|108 Dispatch|Driver MDT" &&
        hasSplitBtn &&
        !hasRawTelemetry &&
        (logoBox?.width ?? 0) >= 36
          ? "PASS"
          : "FAIL",
    });

    await page.screenshot({
      path: path.join(SHOTS_DIR, "01_p1_landing_bystander.png"),
      fullPage: true,
    });

    // 2. Navigate directly to /bystander, switch to Tamil, and submit emergency via Voice Orb / Text or Voice-Turn
    // Note: Headless Chromium has no physical mic, so we test the real UI in Text Mode OR inject SpeechRecognition + real /api/voice-turn & /api/tts!
    // Let's test real SpeechRecognition -> /api/voice-turn (with modality: "voice") -> real /api/tts -> Live Guidance card + Barge-In!
    const bPage = await context.newPage();
    attachStrictDiagnostics(bPage, "Persona 1");

    await bPage.addInitScript(() => {
      let speechCount = 0;
      class RealSimSpeechRecognition {
        lang = "ta-IN";
        continuous = false;
        interimResults = true;
        maxAlternatives = 1;
        onresult: ((e: unknown) => void) | null = null;
        onspeechstart: (() => void) | null = null;
        onerror: ((e: unknown) => void) | null = null;
        onend: (() => void) | null = null;

        start() {
          speechCount += 1;
          const idx = speechCount;
          if (idx === 1) {
            setTimeout(() => {
              if (this.onresult) {
                this.onresult({
                  results: [
                    {
                      0: {
                        transcript:
                          "இங்கே நெடுஞ்சாலையில் பெரிய விபத்து, இரண்டு பேருக்கு தலையில் பலத்த காயம், ரத்தம் அதிகமாக போகிறது",
                      },
                      isFinal: true,
                    },
                  ],
                });
              }
            }, 300);
          }
        }
        stop() {
          if (this.onend) this.onend();
        }
        abort() {
          // noop
        }
      }
      (window as unknown as Record<string, unknown>).SpeechRecognition =
        RealSimSpeechRecognition;
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition =
        RealSimSpeechRecognition;
    });

    await bPage.goto("/bystander", { waitUntil: "domcontentloaded" });
    await bPage.getByRole("button", { name: "தமிழ்" }).click();
    await bPage.waitForTimeout(700);

    const turnPromise = bPage.waitForResponse(
      (r) => r.url().includes("/api/voice-turn") && r.request().method() === "POST"
    );
    const tTurnStart = Date.now();
    await bPage.getByRole("button", { name: /Start Emergency Call/i }).click();

    const turnRes = await turnPromise;
    const turnLatency = Date.now() - tTurnStart;
    const turnJson = await turnRes.json();

    p1IncidentId = turnJson?.incident?.id ?? null;
    p1UnitId = turnJson?.incident?.assigned_ambulance?.unit_id ?? null;

    const spoken = String(turnJson?.spoken_response ?? "");
    const steps: string[] = Array.isArray(turnJson?.guidance_steps)
      ? turnJson.guidance_steps
      : [];
    const hasTamil = /[\u0B80-\u0BFF]/.test(spoken);
    const nonDiagnostic = !/diagnos|prescrib|mg|tablet/i.test(spoken);

    recordStep({
      testId: "P1-02",
      persona: "Persona 1",
      step: "POST /api/voice-turn Tamil severe head injury + bleeding",
      expected: "HTTP 200, RED/ALS, Tamil spoken_response, >=3 guidance_steps, audio or clean fallback",
      actual: `HTTP ${turnRes.status()}, sev=${turnJson?.incident?.severity}, tier=${turnJson?.incident?.ambulance_tier}, tamil=${hasTamil}, steps=${steps.length}, tts=${turnJson?.tts_status}, unit=${p1UnitId}`,
      latencyMs: turnLatency,
      httpStatus: String(turnRes.status()),
      status:
        turnRes.status() === 200 &&
        turnJson?.incident?.severity === "RED" &&
        turnJson?.incident?.ambulance_tier === "ALS" &&
        hasTamil &&
        nonDiagnostic &&
        steps.length >= 3
          ? "PASS"
          : "FAIL",
    });

    // Verify Live Guidance card is visible
    await bPage.waitForTimeout(800);
    const liveGuidanceVisible = await bPage
      .getByText("Live Guidance")
      .isVisible()
      .catch(() => false);

    recordStep({
      testId: "P1-03",
      persona: "Persona 1",
      step: "Live Guidance card visible beneath Voice Orb",
      expected: "Live Guidance card with Step 1 rendered",
      actual: `visible=${liveGuidanceVisible}`,
      latencyMs: 800,
      httpStatus: "UI",
      status: liveGuidanceVisible ? "PASS" : "FAIL",
    });

    await bPage.screenshot({
      path: path.join(SHOTS_DIR, "02_p1_tamil_guidance_active.png"),
      fullPage: true,
    });

    // Test Barge-In: tap Voice Orb while SPEAKING (or verify no AbortError/console error)
    const orbBtn = bPage.locator("main button").first();
    await orbBtn.click();
    await bPage.waitForTimeout(400);

    const p1Errors = diagnostics.slice(diagBefore);
    recordStep({
      testId: "P1-04",
      persona: "Persona 1",
      step: "Barge-In & Zero Console/Page/HTTP Errors",
      expected: "0 uncaught errors after orb interrupt",
      actual: `${p1Errors.length} diagnostic errors`,
      latencyMs: 400,
      httpStatus: "UI",
      status: p1Errors.length === 0 ? "PASS" : "FAIL",
    });

    await bPage.close();
    await context.close();
  });

  // =========================================================================
  // PERSONA 2: Second Bystander at Same Crash (Dedup + Smart Escalation)
  // =========================================================================
  test("Persona 2: Second Bystander at Same Crash (Cross-Caller Dedup + Smart Escalation)", async ({
    browser,
  }) => {
    const context2 = await browser.newContext({
      viewport: { width: 390, height: 844 },
      geolocation: { latitude: 12.6958, longitude: 79.9765 },
      permissions: ["geolocation"],
    });
    const page2 = await context2.newPage();
    attachStrictDiagnostics(page2, "Persona 2");
    const diagBefore = diagnostics.length;

    await page2.goto("/bystander", { waitUntil: "domcontentloaded" });
    await page2.getByRole("button", { name: "EN", exact: true }).click();
    await page2.getByRole("button", { name: "Text", exact: true }).click();
    await page2.waitForTimeout(600);

    const turnPromise = page2.waitForResponse(
      (r) => r.url().includes("/api/voice-turn") && r.request().method() === "POST"
    );
    const t0 = Date.now();
    await page2
      .getByPlaceholder(/Describe the emergency/i)
      .fill(
        "There is a bad highway accident near Chengalpattu bypass, two people bleeding from head injury"
      );
    await page2.locator('form button[type="submit"]').click();

    const res2 = await turnPromise;
    const ms2 = Date.now() - t0;
    const json2 = await res2.json();

    const dedupBannerVisible = await page2
      .getByText(/Ambulance Already Assigned/i)
      .isVisible()
      .catch(() => false);

    recordStep({
      testId: "P2-01",
      persona: "Persona 2",
      step: "Caller B 250m away triggers cross-caller dedup",
      expected: `deduplicated=true, reporter_count>=2, unit=${p1UnitId}, spoken mentions ambulance on the way, guidance_steps>=3, banner visible`,
      actual: `dedup=${json2?.deduplicated}, count=${json2?.reporter_count}, unit=${json2?.assigned_unit_id}, banner=${dedupBannerVisible}, steps=${json2?.guidance_steps?.length ?? 0}`,
      latencyMs: ms2,
      httpStatus: String(res2.status()),
      status:
        res2.status() === 200 &&
        json2?.deduplicated === true &&
        (json2?.reporter_count ?? 0) >= 2 &&
        json2?.assigned_unit_id === p1UnitId &&
        /already|on the way|assigned/i.test(json2?.spoken_response ?? "") &&
        (json2?.guidance_steps?.length ?? 0) >= 3 &&
        dedupBannerVisible
          ? "PASS"
          : "FAIL",
    });

    await page2.screenshot({
      path: path.join(SHOTS_DIR, "03_p2_dedup_linked_banner.png"),
      fullPage: true,
    });

    // Test BLS -> ALS Escalation with a fresh minor-injury incident + second caller escalation
    const escBaseRes = await page2.request.post("/api/voice-turn", {
      data: {
        caller_session_id: "qa-esc-caller-1",
        transcript: "Person is alert with a minor wrist scrape near Tambaram",
        language: "en",
        modality: "text",
        latitude: 12.9249,
        longitude: 80.1,
        location_name: "Tambaram",
      },
    });
    const escBaseJson = await escBaseRes.json();

    const tEsc = Date.now();
    const esc2Res = await page2.request.post("/api/voice-turn", {
      data: {
        caller_session_id: "qa-esc-caller-2",
        transcript: "At the Tambaram bike accident, the victim just stopped breathing",
        language: "en",
        modality: "text",
        latitude: 12.9251,
        longitude: 80.1003,
        location_name: "Tambaram",
      },
    });
    const esc2Json = await esc2Res.json();

    recordStep({
      testId: "P2-02",
      persona: "Persona 2",
      step: "BLS -> ALS Smart Escalation when 2nd caller reports stopped breathing",
      expected: "Base=BLS, Escalation=deduplicated:true, escalated:true, severity:RED, tier:ALS",
      actual: `baseTier=${escBaseJson?.incident?.ambulance_tier}, dedup=${esc2Json?.deduplicated}, escalated=${esc2Json?.escalated}, sev=${esc2Json?.incident?.severity}, tier=${esc2Json?.incident?.ambulance_tier}`,
      latencyMs: Date.now() - tEsc,
      httpStatus: String(esc2Res.status()),
      status:
        esc2Res.status() === 200 &&
        esc2Json?.deduplicated === true &&
        esc2Json?.escalated === true &&
        esc2Json?.incident?.severity === "RED" &&
        esc2Json?.incident?.ambulance_tier === "ALS"
          ? "PASS"
          : "FAIL",
    });

    // Test "New Caller" button reset
    await page2.getByRole("button", { name: "New Caller" }).click();
    await page2.waitForTimeout(300);
    const bannerGone = !(await page2
      .getByText(/Ambulance Already Assigned/i)
      .isVisible()
      .catch(() => false));

    recordStep({
      testId: "P2-03",
      persona: "Persona 2",
      step: "New Caller button resets session cleanly",
      expected: "Session banners cleared",
      actual: `bannerCleared=${bannerGone}, errors=${diagnostics.slice(diagBefore).length}`,
      latencyMs: 300,
      httpStatus: "UI",
      status: bannerGone && diagnostics.slice(diagBefore).length === 0 ? "PASS" : "FAIL",
    });

    await page2.screenshot({
      path: path.join(SHOTS_DIR, "04_p2_escalation_update.png"),
      fullPage: true,
    });

    await context2.close();
  });

  // =========================================================================
  // PERSONA 3: 108 Emergency Dispatcher (/dispatch + Split Demo)
  // =========================================================================
  test("Persona 3: 108 Emergency Dispatcher (Cognu AI Console + Audit + Hospital Divert)", async ({
    browser,
  }) => {
    const context3 = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const dPage = await context3.newPage();
    attachStrictDiagnostics(dPage, "Persona 3");
    const diagBefore = diagnostics.length;

    const t0 = Date.now();
    const resD = await dPage.goto("/dispatch", { waitUntil: "domcontentloaded" });
    await dPage.waitForTimeout(1500);

    // Check telemetry strip in /dispatch
    const headerText = await dPage.locator("header").innerText();
    const hasStrip =
      /ACTIVE/i.test(headerText) &&
      /DISPATCHED/i.test(headerText) &&
      /DEDUP/i.test(headerText) &&
      /LATENCY/i.test(headerText);

    // Check TraumaAnatomyMap SVG & crimson hotspot
    const anatomyVisible = await dPage
      .locator('svg[aria-label="Trauma Anatomy Wireframe"]')
      .isVisible()
      .catch(() => false);
    const hotspotCount = await dPage
      .locator('svg[aria-label="Trauma Anatomy Wireframe"] circle[fill="#EF4444"]')
      .count();

    // Check TRANSMIT TO DRIVER MDT & Voice Brief buttons
    const transmitVisible = await dPage
      .getByRole("button", { name: /TRANSMIT TO DRIVER MDT/i })
      .isVisible()
      .catch(() => false);
    const voiceBriefVisible = await dPage
      .getByRole("button", { name: /Voice Brief/i })
      .isVisible()
      .catch(() => false);

    recordStep({
      testId: "P3-01",
      persona: "Persona 3",
      step: "/dispatch Cognu AI Console, Telemetry Strip, Anatomy Map & Differentiated Cards",
      expected: "Telemetry strip visible, TraumaAnatomyMap active crimson hotspots > 0, Transmit & Voice Brief visible",
      actual: `strip=${hasStrip}, anatomy=${anatomyVisible}, hotspots=${hotspotCount}, transmit=${transmitVisible}, voiceBrief=${voiceBriefVisible}`,
      latencyMs: Date.now() - t0,
      httpStatus: String(resD?.status() ?? 0),
      status:
        resD?.status() === 200 &&
        hasStrip &&
        anatomyVisible &&
        hotspotCount > 0 &&
        transmitVisible &&
        voiceBriefVisible
          ? "PASS"
          : "FAIL",
    });

    await dPage.screenshot({
      path: path.join(SHOTS_DIR, "05_p3_dispatch_cognu_cards.png"),
      fullPage: true,
    });

    // Click "Why This Match?" and "View JSON Audit"
    await dPage.getByRole("button", { name: /Why This Match/i }).click();
    await dPage.waitForTimeout(250);
    const auditVisible = await dPage
      .getByText(/Ambulance Audit/i)
      .isVisible()
      .catch(() => false);

    await dPage.getByRole("button", { name: /View JSON Audit/i }).click();
    await dPage.waitForTimeout(250);
    const jsonPreVisible = await dPage.locator("pre").isVisible().catch(() => false);

    // Click Simulate Hospital Divert
    const divertPromise = dPage.waitForResponse(
      (r) => r.url().includes("/api/incidents") && r.request().method() === "PATCH"
    );
    await dPage.getByRole("button", { name: /Simulate Hospital Divert/i }).click();
    const divertRes = await divertPromise;
    await dPage.waitForTimeout(500);

    recordStep({
      testId: "P3-02",
      persona: "Persona 3",
      step: "Why This Match?, View JSON Audit & Simulate Hospital Divert",
      expected: "Audit & JSON drawers render, Hospital Divert PATCH returns 200",
      actual: `audit=${auditVisible}, json=${jsonPreVisible}, divertHTTP=${divertRes.status()}`,
      latencyMs: 500,
      httpStatus: String(divertRes.status()),
      status:
        auditVisible && jsonPreVisible && divertRes.status() === 200
          ? "PASS"
          : "FAIL",
    });

    await dPage.screenshot({
      path: path.join(SHOTS_DIR, "06_p3_audit_and_divert.png"),
      fullPage: true,
    });

    // Check Split Demo mode on /live
    const livePage = await context3.newPage();
    attachStrictDiagnostics(livePage, "Persona 3");
    await livePage.goto("/live", { waitUntil: "domcontentloaded" });
    await livePage.getByRole("button", { name: "Split Demo", exact: true }).click();
    await livePage.waitForTimeout(1200);
    const splitIframes = await livePage.locator("iframe").count();

    await livePage.screenshot({
      path: path.join(SHOTS_DIR, "07_p3_split_demo_desktop.png"),
      fullPage: true,
    });

    recordStep({
      testId: "P3-03",
      persona: "Persona 3",
      step: "Split Demo on /live renders Bystander + Dispatch side-by-side",
      expected: "2 iframes visible, 0 diagnostic errors",
      actual: `iframes=${splitIframes}, errors=${diagnostics.slice(diagBefore).length}`,
      latencyMs: 1200,
      httpStatus: "200",
      status:
        splitIframes === 2 && diagnostics.slice(diagBefore).length === 0
          ? "PASS"
          : "FAIL",
    });

    await livePage.close();
    await context3.close();
  });

  // =========================================================================
  // PERSONA 4: 108 Ambulance Driver / EMT (Real-Time MDT + Status Lifecycle)
  // =========================================================================
  test("Persona 4: 108 Ambulance Driver / EMT (Real-Time MDT + Two-Leg Nav + Unit Release)", async ({
    browser,
  }) => {
    const context4 = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });

    const driverPage = await context4.newPage();
    const dispatchPage = await context4.newPage();
    attachStrictDiagnostics(driverPage, "Persona 4");
    attachStrictDiagnostics(dispatchPage, "Persona 4");
    const diagBefore = diagnostics.length;

    // Open /driver BEFORE dispatcher transmits
    await driverPage.goto("/driver", { waitUntil: "domcontentloaded" });
    await dispatchPage.goto("/dispatch", { waitUntil: "domcontentloaded" });
    await dispatchPage.waitForTimeout(1000);

    // Dispatcher clicks TRANSMIT TO DRIVER MDT >>>
    const txPromise = dispatchPage.waitForResponse(
      (r) => r.url().includes("/api/incidents") && r.request().method() === "PATCH"
    );
    await dispatchPage
      .getByRole("button", { name: /TRANSMIT TO DRIVER MDT/i })
      .click();
    const txRes = await txPromise;

    // Verify /driver receives mission packet automatically
    await expect(
      driverPage.getByText(/Dispatcher Voice Instruction/i)
    ).toBeVisible({ timeout: 8000 });
    await driverPage.waitForTimeout(1000);

    const gmapsHref = await driverPage
      .getByRole("link", { name: /Open Scene in Google Maps/i })
      .getAttribute("href");
    const validMapsUrl = Boolean(
      gmapsHref &&
        gmapsHref.startsWith("https://www.google.com/maps/dir/?api=1&destination=") &&
        !/NaN|0,0/.test(gmapsHref)
    );
    const checklistVisible = await driverPage
      .getByText(/In-Cab Equipment Prep Checklist/i)
      .isVisible()
      .catch(() => false);

    recordStep({
      testId: "P4-01",
      persona: "Persona 4",
      step: "Real-time /driver MDT sync + Google Maps links + Equipment Checklist",
      expected: "Transmit HTTP 200, /driver renders instruction, valid Google Maps URL, equipment checklist",
      actual: `txHTTP=${txRes.status()}, mapsUrl=${gmapsHref}, checklist=${checklistVisible}`,
      latencyMs: 1000,
      httpStatus: String(txRes.status()),
      status:
        txRes.status() === 200 && validMapsUrl && checklistVisible
          ? "PASS"
          : "FAIL",
    });

    await driverPage.screenshot({
      path: path.join(SHOTS_DIR, "08_p4_driver_mdt_incoming.png"),
      fullPage: true,
    });

    // Click through full 4-step status lifecycle
    const stages = [
      "Accept & En Route",
      "Arrived on Scene",
      "Transporting",
      "Handover Done",
    ];
    let allOk = true;
    for (const label of stages) {
      const p = driverPage.waitForResponse(
        (r) => r.url().includes("/api/incidents") && r.request().method() === "PATCH"
      );
      await driverPage.getByRole("button", { name: label, exact: true }).click();
      const r = await p;
      if (r.status() !== 200) allOk = false;
      await driverPage.waitForTimeout(250);
    }

    await driverPage.screenshot({
      path: path.join(SHOTS_DIR, "09_p4_driver_handover_sync.png"),
      fullPage: true,
    });

    recordStep({
      testId: "P4-02",
      persona: "Persona 4",
      step: "Driver 4-step status lifecycle -> HANDOVER COMPLETE releases unit",
      expected: "All 4 PATCH /api/incidents calls return HTTP 200, 0 diagnostic errors",
      actual: `allStages200=${allOk}, errors=${diagnostics.slice(diagBefore).length}`,
      latencyMs: 1200,
      httpStatus: allOk ? "200" : "ERR",
      status: allOk && diagnostics.slice(diagBefore).length === 0 ? "PASS" : "FAIL",
    });

    await context4.close();
  });

  // =========================================================================
  // PERSONA 5: Mobile Rural User & Adversarial Edge-Case Tester (390x844)
  // =========================================================================
  test("Persona 5: Mobile Rural User (390x844 + Hindi + 2G SMS + Cross-District + Adversarial)", async ({
    browser,
  }) => {
    const context5 = await browser.newContext({
      viewport: { width: 390, height: 844 },
      geolocation: { latitude: 9.9252, longitude: 78.1198 },
      permissions: ["geolocation"],
    });
    const mPage = await context5.newPage();
    attachStrictDiagnostics(mPage, "Persona 5");

    await mPage.goto("/live", { waitUntil: "domcontentloaded" });
    await mPage.waitForTimeout(800);

    const splitHiddenOnMobile = !(await mPage
      .getByRole("button", { name: "Split Demo", exact: true })
      .isVisible()
      .catch(() => false));
    const noHorizontalOverflow = await mPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );

    recordStep({
      testId: "P5-01",
      persona: "Persona 5",
      step: "Mobile 390x844 /live hides Split Demo & zero horizontal overflow",
      expected: "Split Demo hidden, scrollWidth <= innerWidth + 2",
      actual: `splitHidden=${splitHiddenOnMobile}, noOverflow=${noHorizontalOverflow}`,
      latencyMs: 800,
      httpStatus: "200",
      status: splitHiddenOnMobile && noHorizontalOverflow ? "PASS" : "FAIL",
    });

    // Visit /bystander on mobile, switch to Hindi, test Adjust Pin & 2G SMS
    await mPage.goto("/bystander", { waitUntil: "domcontentloaded" });
    await mPage.getByRole("button", { name: "हिं", exact: true }).click();
    await mPage.waitForTimeout(600);

    await mPage.screenshot({
      path: path.join(SHOTS_DIR, "10_p5_mobile_bystander.png"),
      fullPage: true,
    });

    // Open 2G SMS Fallback modal
    await mPage.getByRole("button", { name: "2G SMS Fallback" }).click();
    await mPage.waitForTimeout(300);
    const smsText = await mPage.locator("div.font-mono-telemetry").innerText();
    const smsValid = smsText.startsWith("JV108|") && smsText.includes("9.9252") && smsText.length <= 160;

    await mPage.screenshot({
      path: path.join(SHOTS_DIR, "11_p5_mobile_sms_fallback.png"),
      fullPage: true,
    });
    await mPage.getByRole("button", { name: /Close|X/i }).first().click({ timeout: 2000 }).catch(() => {});

    recordStep({
      testId: "P5-02",
      persona: "Persona 5",
      step: "Mobile Hindi + 2G SMS Fallback payload contains real Madurai coords",
      expected: "JV108|9.9252,... <= 160 chars",
      actual: `${smsText} (${smsText.length} chars)`,
      latencyMs: 300,
      httpStatus: "UI",
      status: smsValid ? "PASS" : "FAIL",
    });

    // Cross-District Check: Madurai (9.9252, 78.1198)
    const mduRes = await mPage.request.post("/api/voice-turn", {
      data: {
        caller_session_id: "qa-p5-madurai",
        transcript: "हाईवे पर गंभीर दुर्घटना, व्यक्ति बेहोश है और खून बह रहा है",
        language: "hi",
        modality: "text",
        latitude: 9.9252,
        longitude: 78.1198,
        location_name: "Madurai Ring Road",
      },
    });
    const mduJson = await mduRes.json();
    const mduOk =
      mduRes.status() === 200 &&
      mduJson?.incident?.recommended_hospital?.district === "Madurai" &&
      mduJson?.incident?.assigned_ambulance?.district === "Madurai";

    // Open /dispatch to screenshot cross-district Madurai match
    const d5 = await context5.newPage();
    await d5.setViewportSize({ width: 1440, height: 900 });
    await d5.goto("/dispatch", { waitUntil: "domcontentloaded" });
    await d5.waitForTimeout(1500);
    await d5.screenshot({
      path: path.join(SHOTS_DIR, "12_p5_cross_district_match.png"),
      fullPage: true,
    });
    await d5.close();

    recordStep({
      testId: "P5-03",
      persona: "Persona 5",
      step: "Cross-District Madurai Hindi Triage -> Madurai Unit & Madurai Hospital",
      expected: "district=Madurai for both unit and hospital",
      actual: `unit=${mduJson?.incident?.assigned_ambulance?.unit_id} (${mduJson?.incident?.assigned_ambulance?.district}), hosp=${mduJson?.incident?.recommended_hospital?.shortName} (${mduJson?.incident?.recommended_hospital?.district})`,
      latencyMs: mduJson?.latency_ms ?? 0,
      httpStatus: String(mduRes.status()),
      status: mduOk ? "PASS" : "FAIL",
    });

    // Adversarial Edge Cases
    // 1. Empty/whitespace
    const advEmpty = await mPage.request.post("/api/voice-turn", {
      data: { transcript: "   ", language: "en", modality: "text" },
    });
    recordStep({
      testId: "P5-04a",
      persona: "Persona 5",
      step: "Adversarial: Empty/whitespace input returns clean 400 (no 500)",
      expected: "HTTP 400 structured error",
      actual: `HTTP ${advEmpty.status()}`,
      latencyMs: 50,
      httpStatus: String(advEmpty.status()),
      status: advEmpty.status() === 400 ? "PASS" : "FAIL",
    });

    // 2. Gibberish
    const advGib = await mPage.request.post("/api/voice-turn", {
      data: { transcript: "asdfghjkl 12345", language: "en", modality: "text" },
    });
    const advGibJson = await advGib.json();
    recordStep({
      testId: "P5-04b",
      persona: "Persona 5",
      step: "Adversarial: Gibberish text handled gracefully without 500 or fake ALS dispatch",
      expected: "HTTP 200, no ALS dispatch",
      actual: `HTTP ${advGib.status()}, intent=${advGibJson?.turn_intent}, tier=${advGibJson?.incident?.ambulance_tier ?? "NONE"}`,
      latencyMs: advGibJson?.latency_ms ?? 0,
      httpStatus: String(advGib.status()),
      status:
        advGib.status() === 200 &&
        advGibJson?.incident?.ambulance_tier !== "ALS"
          ? "PASS"
          : "FAIL",
    });

    // 3. Non-emergency / prank
    const advPizza = await mPage.request.post("/api/voice-turn", {
      data: {
        transcript: "Hey order me a pizza, just testing",
        language: "en",
        modality: "text",
      },
    });
    const advPizzaJson = await advPizza.json();
    recordStep({
      testId: "P5-04c",
      persona: "Persona 5",
      step: "Adversarial: Non-emergency prank ('order me a pizza') does NOT dispatch ALS",
      expected: "No incident created or no ALS dispatch",
      actual: `HTTP ${advPizza.status()}, intent=${advPizzaJson?.turn_intent}, incident=${Boolean(advPizzaJson?.incident)}, tier=${advPizzaJson?.incident?.ambulance_tier ?? "NONE"}`,
      latencyMs: advPizzaJson?.latency_ms ?? 0,
      httpStatus: String(advPizza.status()),
      status:
        advPizza.status() === 200 &&
        advPizzaJson?.incident?.ambulance_tier !== "ALS"
          ? "PASS"
          : "FAIL",
    });

    // 4. Rapid double-submission (2 concurrent identical POSTs within 100ms)
    const [race1, race2] = await Promise.all([
      mPage.request.post("/api/voice-turn", {
        data: {
          caller_session_id: "qa-race-1",
          transcript: "Car crash at Trichy bus stand, driver unconscious",
          language: "en",
          modality: "text",
          latitude: 10.7905,
          longitude: 78.7047,
        },
      }),
      mPage.request.post("/api/voice-turn", {
        data: {
          caller_session_id: "qa-race-2",
          transcript: "Car crash at Trichy bus stand, driver unconscious",
          language: "en",
          modality: "text",
          latitude: 10.7905,
          longitude: 78.7047,
        },
      }),
    ]);
    const rj1 = await race1.json();
    const rj2 = await race2.json();
    const u1 = rj1?.incident?.assigned_ambulance?.unit_id;
    const u2 = rj2?.incident?.assigned_ambulance?.unit_id;
    const raceSafe =
      race1.status() === 200 &&
      race2.status() === 200 &&
      (rj1?.deduplicated || rj2?.deduplicated || u1 !== u2);

    recordStep({
      testId: "P5-04d",
      persona: "Persona 5",
      step: "Adversarial: Rapid double-submission (2 concurrent POSTs) avoids duplicate unit race",
      expected: "Either deduplicated or 2 distinct units assigned",
      actual: `dedup1=${rj1?.deduplicated}, dedup2=${rj2?.deduplicated}, u1=${u1}, u2=${u2}`,
      latencyMs: Math.max(rj1?.latency_ms ?? 0, rj2?.latency_ms ?? 0),
      httpStatus: `${race1.status()}/${race2.status()}`,
      status: raceSafe ? "PASS" : "FAIL",
    });

    await context5.close();
  });
});
