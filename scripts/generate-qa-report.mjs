import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const ARTIFACTS_DIR = path.join(ROOT, "qa-artifacts");
const RESULTS_FILE = path.join(ARTIFACTS_DIR, "results.json");
const HTML_FILE = path.join(ARTIFACTS_DIR, "report.html");
const PDF_FILE = path.join(ROOT, "JeevanVoice_Master_QA_Report.pdf");

function avgLatency(results, endpoint) {
  const calls = results
    .flatMap((r) => r.apiCalls || [])
    .filter((c) => c.endpoint === endpoint);
  if (calls.length === 0) return "N/A";
  const avg = Math.round(
    calls.reduce((sum, c) => sum + c.durationMs, 0) / calls.length
  );
  return `${avg} ms (${calls.length} calls)`;
}

function toDataUri(filePath) {
  if (!fs.existsSync(filePath)) return "";
  const buf = fs.readFileSync(filePath);
  return `data:image/png;base64,${buf.toString("base64")}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function main() {
  if (!fs.existsSync(RESULTS_FILE)) {
    throw new Error(`Missing ${RESULTS_FILE}. Run Playwright tests first.`);
  }

  const results = JSON.parse(fs.readFileSync(RESULTS_FILE, "utf-8"));
  const total = results.length;
  const passed = results.filter((r) => r.status === "PASS").length;
  const passRate = total > 0 ? Math.round((passed / total) * 100) : 0;

  const totalPageErrors = results.reduce(
    (s, r) => s + (r.pageErrors?.length || 0),
    0
  );
  const totalConsoleErrors = results.reduce(
    (s, r) => s + (r.consoleErrors?.length || 0),
    0
  );

  const allApiCalls = results.flatMap((r) => r.apiCalls || []);
  const failedApiCalls = allApiCalls.filter((c) => c.status >= 400);

  const defectItems = [];
  for (const r of results) {
    if (r.status === "FAIL") {
      defectItems.push(
        `<strong>${escapeHtml(r.persona)}</strong> failed: ${escapeHtml(
          (r.pageErrors || []).join("; ") || "See failed check rows above."
        )}`
      );
    }
    for (const err of r.consoleErrors || []) {
      defectItems.push(
        `<strong>${escapeHtml(r.persona)} Console Error</strong>: ${escapeHtml(err)}`
      );
    }
  }
  for (const api of failedApiCalls) {
    defectItems.push(
      `<strong>API ${escapeHtml(api.method)} ${escapeHtml(api.endpoint)}</strong> returned HTTP ${api.status} (${api.durationMs} ms)`
    );
  }

  const screenshotLabels = {
    "persona1-voice-tamil.png": "Persona 1 · /bystander (Tamil Voice Mode)",
    "persona2-text-english.png": "Persona 2 · /bystander (English Text Mode)",
    "persona2-sms-modal.png": "Persona 2 · 2G SMS Telemetry Modal",
    "persona3-hindi-fallback.png": "Persona 3 · /bystander (Hindi Fallback)",
    "persona4-dispatch.png": "Persona 4 · /dispatch (Dark OSM Map + Trauma Card)",
    "persona4-bystander-dispatched.png": "Persona 4 · /bystander (ALS En Route)",
    "persona4-live.png": "Persona 4 · /live (Split-Screen Overview)",
  };

  const allScreenshots = results.flatMap((r) => r.screenshots || []);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>JeevanVoice Master QA Report</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px;
    font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
    color: #041A3B;
    background: #FFFFFF;
    line-height: 1.45;
  }
  .header {
    background: #041A3B;
    color: #FFFFFF;
    padding: 24px 28px;
    border-radius: 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .header h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
  .header p { margin: 4px 0 0; font-size: 12px; color: #CBD5E1; }
  .badge-pass {
    display: inline-block;
    background: #10B981;
    color: #FFFFFF;
    font-weight: 700;
    font-size: 11px;
    padding: 4px 10px;
    border-radius: 999px;
  }
  .badge-fail {
    display: inline-block;
    background: #DC2626;
    color: #FFFFFF;
    font-weight: 700;
    font-size: 11px;
    padding: 4px 10px;
    border-radius: 999px;
  }
  h2 {
    margin: 28px 0 12px;
    font-size: 16px;
    border-bottom: 2px solid #E2E8F0;
    padding-bottom: 6px;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
  }
  .kpi {
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 14px;
    background: #F8FAFC;
  }
  .kpi .label { font-size: 11px; color: #64748B; text-transform: uppercase; font-weight: 600; }
  .kpi .val { font-size: 20px; font-weight: 700; margin-top: 4px; color: #041A3B; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    margin-top: 8px;
  }
  th, td {
    border: 1px solid #E2E8F0;
    padding: 8px 10px;
    text-align: left;
    vertical-align: top;
  }
  th { background: #F1F5F9; font-weight: 600; }
  .shots-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 16px;
    margin-top: 12px;
  }
  .shot-card {
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 10px;
    background: #F8FAFC;
    break-inside: avoid;
  }
  .shot-card img {
    width: 100%;
    max-height: 300px;
    object-fit: contain;
    border-radius: 8px;
    background: #041A3B;
  }
  .shot-card .cap {
    font-size: 11px;
    font-weight: 600;
    margin-top: 6px;
    color: #334155;
  }
  .page-break { page-break-before: always; }
  ul.defects { margin: 8px 0; padding-left: 18px; font-size: 12px; }
  ul.defects li { margin-bottom: 6px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>JeevanVoice · Master QA &amp; Playwright Verification Report</h1>
      <p>Automated 4-Persona E2E Suite · Generated ${new Date().toISOString()}</p>
    </div>
    <span class="${passRate === 100 ? "badge-pass" : "badge-fail"}">
      ${passRate}% PASS (${passed}/${total})
    </span>
  </div>

  <h2>1. Executive Summary</h2>
  <div class="kpi-grid">
    <div class="kpi">
      <div class="label">Personas Passed</div>
      <div class="val">${passed} / ${total} (${passRate}%)</div>
    </div>
    <div class="kpi">
      <div class="label">Page / Console Errors</div>
      <div class="val">${totalPageErrors} / ${totalConsoleErrors}</div>
    </div>
    <div class="kpi">
      <div class="label">Avg /api/triage</div>
      <div class="val" style="font-size:15px;">${avgLatency(results, "/api/triage")}</div>
    </div>
    <div class="kpi">
      <div class="label">Avg /api/tts &amp; /api/followup</div>
      <div class="val" style="font-size:13px;">TTS: ${avgLatency(results, "/api/tts")}<br/>Followup: ${avgLatency(results, "/api/followup")}</div>
    </div>
  </div>

  <h2>2. 4-Persona Test Matrix</h2>
  <table>
    <thead>
      <tr>
        <th style="width:14%;">Persona</th>
        <th style="width:24%;">Verification Check</th>
        <th style="width:24%;">Expected</th>
        <th style="width:28%;">Actual</th>
        <th style="width:10%;">Status</th>
      </tr>
    </thead>
    <tbody>
      ${results
        .map((r) =>
          (r.checks || [])
            .map(
              (c, idx) => `
        <tr>
          <td>${idx === 0 ? `<strong>${escapeHtml(r.persona)}</strong><br/><span style="color:#64748B;font-size:11px;">${r.durationMs} ms</span>` : ""}</td>
          <td>${escapeHtml(c.name)}</td>
          <td>${escapeHtml(c.expected)}</td>
          <td>${escapeHtml(c.actual)}</td>
          <td><span class="${c.passed ? "badge-pass" : "badge-fail"}">${c.passed ? "PASS" : "FAIL"}</span></td>
        </tr>`
            )
            .join("")
        )
        .join("")}
    </tbody>
  </table>

  <div class="page-break"></div>
  <h2>3. Visual Proof (Automated Screenshots)</h2>
  <div class="shots-grid">
    ${allScreenshots
      .map((s) => {
        const base = path.basename(s);
        const cap = screenshotLabels[base] || base;
        const src = toDataUri(s);
        return src
          ? `<div class="shot-card"><img src="${src}" alt="${escapeHtml(cap)}" /><div class="cap">${escapeHtml(cap)}</div></div>`
          : "";
      })
      .join("")}
  </div>

  <h2>4. Defects &amp; Recommendations</h2>
  ${
    defectItems.length === 0
      ? `<p style="font-size:12px;color:#10B981;font-weight:600;">Zero test-breaking defects, zero uncaught page errors, and zero failed API assertions detected.</p>`
      : `<ul class="defects">${defectItems.map((d) => `<li>${d}</li>`).join("")}</ul>`
  }
</body>
</html>`;

  fs.writeFileSync(HTML_FILE, html, "utf-8");

  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.pdf({
    path: PDF_FILE,
    format: "A4",
    printBackground: true,
    margin: { top: "14mm", right: "12mm", bottom: "14mm", left: "12mm" },
  });
  await browser.close();

  console.log(`Generated PDF report at: ${PDF_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
