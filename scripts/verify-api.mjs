const BASE = "http://localhost:3000";

function checkWav(audioBase64) {
  if (!audioBase64) return { size: 0, header: "NONE", valid: false };
  const buf = Buffer.from(audioBase64, "base64");
  const header = buf.subarray(0, 4).toString("ascii");
  return { size: buf.length, header, valid: header === "RIFF" && buf.length > 44 };
}

async function timedFetch(path, options = {}) {
  const start = Date.now();
  const res = await fetch(`${BASE}${path}`, options);
  const latencyMs = Date.now() - start;
  const json = await res.json();
  return { status: res.status, latencyMs, json };
}

async function main() {
  const rows = [];

  // 1. Tamil greeting with null GPS
  const r1 = await timedFetch("/api/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      transcript: "வணக்கம்",
      language: "ta",
      modality: "voice",
      latitude: null,
      longitude: null,
    }),
  });
  const wav1 = checkWav(r1.json.audioBase64);
  const pass1 =
    r1.status === 200 &&
    r1.json.incident?.latitude === null &&
    r1.json.incident?.longitude === null &&
    /[\u0B80-\u0BFF]/.test(r1.json.incident?.spoken_response ?? "") &&
    wav1.valid;

  rows.push({
    test: "1. POST /api/triage (Tamil Greeting, null GPS)",
    status: r1.status,
    latencyMs: r1.latencyMs,
    keys: Object.keys(r1.json).join(","),
    wav: `${wav1.size}B (${wav1.header})`,
    pass: pass1 ? "PASS" : "FAIL",
    detail: r1.json.incident?.spoken_response?.slice(0, 60) || "",
  });

  // 2. English accident
  const r2 = await timedFetch("/api/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      transcript: "Two people fell from a bike near a bus stop, one bleeding",
      language: "en",
      modality: "voice",
    }),
  });
  const wav2 = checkWav(r2.json.audioBase64);
  const incidentId = r2.json.incident?.id;
  const pass2 =
    r2.status === 200 &&
    Boolean(incidentId) &&
    Boolean(r2.json.incident?.severity) &&
    wav2.valid;

  rows.push({
    test: "2. POST /api/triage (English Crash)",
    status: r2.status,
    latencyMs: r2.latencyMs,
    keys: Object.keys(r2.json).join(","),
    wav: `${wav2.size}B (${wav2.header})`,
    pass: pass2 ? "PASS" : "FAIL",
    detail: `sev=${r2.json.incident?.severity} inj=${JSON.stringify(r2.json.incident?.injuries)}`,
  });

  // 3. Follow-up water question
  const r3 = await timedFetch("/api/followup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      incidentId,
      question: "Can I give him water?",
      language: "en",
      modality: "voice",
      context: "Two people fell from a bike near a bus stop, one bleeding",
    }),
  });
  const wav3 = checkWav(r3.json.audioBase64);
  const pass3 = r3.status === 200 && Boolean(r3.json.reply) && wav3.valid;

  rows.push({
    test: "3. POST /api/followup (Water Caution)",
    status: r3.status,
    latencyMs: r3.latencyMs,
    keys: Object.keys(r3.json).join(","),
    wav: `${wav3.size}B (${wav3.header})`,
    pass: pass3 ? "PASS" : "FAIL",
    detail: r3.json.reply?.slice(0, 60) || "",
  });

  // 4a. GET /api/incidents
  const r4a = await timedFetch("/api/incidents");
  const pass4a =
    r4a.status === 200 && Array.isArray(r4a.json.incidents) && r4a.json.incidents.length >= 1;
  rows.push({
    test: "4a. GET /api/incidents",
    status: r4a.status,
    latencyMs: r4a.latencyMs,
    keys: Object.keys(r4a.json).join(","),
    wav: "-",
    pass: pass4a ? "PASS" : "FAIL",
    detail: `count=${r4a.json.incidents?.length} storage=${r4a.json.storage}`,
  });

  // 4b. PATCH /api/incidents
  const r4b = await timedFetch("/api/incidents", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: incidentId, status: "DISPATCHED" }),
  });
  const pass4b =
    r4b.status === 200 && r4b.json.incident?.status === "DISPATCHED";
  rows.push({
    test: "4b. PATCH /api/incidents (DISPATCHED)",
    status: r4b.status,
    latencyMs: r4b.latencyMs,
    keys: Object.keys(r4b.json).join(","),
    wav: "-",
    pass: pass4b ? "PASS" : "FAIL",
    detail: `status=${r4b.json.incident?.status}`,
  });

  // 5. GET /api/geocode
  const r5 = await timedFetch("/api/geocode?lat=13.0827&lon=80.2707");
  const pass5 = r5.status === 200 && Boolean(r5.json.location_name);
  rows.push({
    test: "5. GET /api/geocode (Chennai 13.0827,80.2707)",
    status: r5.status,
    latencyMs: r5.latencyMs,
    keys: Object.keys(r5.json).join(","),
    wav: "-",
    pass: pass5 ? "PASS" : "FAIL",
    detail: `location_name=${r5.json.location_name}`,
  });

  // Cleanup temporary test rows
  await fetch(`${BASE}/api/incidents`, { method: "DELETE" });

  console.table(rows);

  const anyFail = rows.some((r) => r.pass !== "PASS");
  if (anyFail) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
