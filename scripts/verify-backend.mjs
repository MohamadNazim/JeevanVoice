const BASE = "http://localhost:3000";

function checkWav(audioBase64) {
  if (!audioBase64) return { size: 0, header: "NONE", valid: false };
  const buf = Buffer.from(audioBase64, "base64");
  const header = buf.subarray(0, 4).toString("ascii");
  return { size: buf.length, header, valid: header === "RIFF" && buf.length > 44 };
}

async function callVoiceTurn(payload) {
  const start = Date.now();
  const res = await fetch(`${BASE}/api/voice-turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const latencyMs = Date.now() - start;
  const json = await res.json();
  return { status: res.status, latencyMs, json };
}

async function main() {
  await fetch(`${BASE}/api/incidents`, { method: "DELETE" });
  const results = [];

  // A1: Madurai head bleed + unconscious -> Madurai verified trauma/neuro, ALS
  const a1 = await callVoiceTurn({
    caller_session_id: "qa-a1",
    transcript: "Motorcycle crash, victim is unconscious and bleeding from head",
    language: "en",
    modality: "text",
    latitude: 9.9252,
    longitude: 78.1198,
    location_name: "Madurai Ring Road",
  });
  const h1 = a1.json.incident?.recommended_hospital;
  const passA1 =
    a1.status === 200 &&
    h1?.district === "Madurai" &&
    a1.json.incident?.ambulance_tier === "ALS" &&
    Boolean(h1?.capability_source);
  results.push({
    case: "A1. Madurai Head/Unconscious -> ALS",
    status: a1.status,
    ms: a1.latencyMs,
    pass: passA1 ? "PASS" : "FAIL",
    detail: `${h1?.shortName} (${h1?.district}, ${h1?.capability_source}, ETA ${h1?.eta_minutes}m) | ${a1.json.incident?.hospital_match_reason}`,
  });

  // A2: Coimbatore severe polytrauma -> Coimbatore verified, ALS
  const a2 = await callVoiceTurn({
    caller_session_id: "qa-a2",
    transcript: "Severe polytrauma crush injury on highway, heavy bleeding",
    language: "en",
    modality: "text",
    latitude: 11.0168,
    longitude: 76.9558,
    location_name: "Avinashi Road, Coimbatore",
  });
  const h2 = a2.json.incident?.recommended_hospital;
  const passA2 =
    a2.status === 200 &&
    h2?.district === "Coimbatore" &&
    a2.json.incident?.ambulance_tier === "ALS";
  results.push({
    case: "A2. Coimbatore Polytrauma -> ALS",
    status: a2.status,
    ms: a2.latencyMs,
    pass: passA2 ? "PASS" : "FAIL",
    detail: `${h2?.shortName} (${h2?.district}, ${h2?.capability_source}, ETA ${h2?.eta_minutes}m)`,
  });

  // A3: Trichy alert minor wrist cut -> Trichy area, BLS
  const a3 = await callVoiceTurn({
    caller_session_id: "qa-a3",
    transcript: "Person is fully alert and breathing normally, just a minor wrist cut",
    language: "en",
    modality: "text",
    latitude: 10.7905,
    longitude: 78.7047,
    location_name: "Thillai Nagar, Trichy",
  });
  const h3 = a3.json.incident?.recommended_hospital;
  const passA3 =
    a3.status === 200 &&
    (h3?.district === "Tiruchirappalli" || h3?.zone === "Central-Delta" || h3?.zone === "OSM-Live") &&
    a3.json.incident?.ambulance_tier === "BLS";
  results.push({
    case: "A3. Trichy Minor Wrist Cut -> BLS",
    status: a3.status,
    ms: a3.latencyMs,
    pass: passA3 ? "PASS" : "FAIL",
    detail: `tier=${a3.json.incident?.ambulance_tier} | ${h3?.shortName} (${h3?.district})`,
  });

  // A4: Null GPS -> recommended_hospital === null
  const a4 = await callVoiceTurn({
    caller_session_id: "qa-a4",
    transcript: "Car accident, one person has leg pain",
    language: "en",
    modality: "text",
    latitude: null,
    longitude: null,
  });
  const passA4 =
    a4.status === 200 &&
    a4.json.incident?.recommended_hospital === null &&
    a4.json.incident?.latitude === null;
  results.push({
    case: "A4. Null GPS -> No Fake Coordinates",
    status: a4.status,
    ms: a4.latencyMs,
    pass: passA4 ? "PASS" : "FAIL",
    detail: `lat=${a4.json.incident?.latitude} reason=${a4.json.incident?.hospital_match_reason}`,
  });

  // B1: Car crash, conscious, bleeding from ear -> ZERO mention of helmets
  const b1 = await callVoiceTurn({
    caller_session_id: "qa-b1",
    transcript: "Car crash, driver is conscious and bleeding from his ear",
    language: "en",
    modality: "text",
    latitude: 13.0827,
    longitude: 80.2707,
  });
  const noHelmet = !/helmet/i.test(
    `${b1.json.spoken_response} ${(b1.json.incident?.cautions || []).join(" ")}`
  );
  results.push({
    case: "B1. Car Ear Bleed (No Helmet Mention)",
    status: b1.status,
    ms: b1.latencyMs,
    pass: b1.status === 200 && noHelmet ? "PASS" : "FAIL",
    detail: b1.json.spoken_response,
  });

  // B2: Follow-up on B1: sitting up + juice
  const b2 = await callVoiceTurn({
    caller_session_id: "qa-b1",
    active_incident_id: b1.json.incident?.id,
    transcript: "He wants to sit up and drink juice, should I let him?",
    language: "en",
    modality: "text",
    recent_turns: [
      { role: "caller", text: "Car crash, driver is conscious and bleeding from his ear" },
      { role: "assistant", text: b1.json.spoken_response },
    ],
  });
  const answersQuestion = /sit|juice|drink|water|fluid|lie|flat|no|do not|don't/i.test(
    b2.json.spoken_response ?? ""
  );
  const noEarRepeat = !/ear/i.test(b2.json.spoken_response ?? "");
  results.push({
    case: "B2. Follow-up (Sit up + Juice, Non-Repetitive)",
    status: b2.status,
    ms: b2.latencyMs,
    pass: b2.status === 200 && answersQuestion && noEarRepeat ? "PASS" : "FAIL",
    detail: b2.json.spoken_response,
  });

  // B3: Tamil greeting "வணக்கம்" -> GREETING_OR_UNCLEAR, no incident created
  const b3 = await callVoiceTurn({
    caller_session_id: "qa-b3",
    transcript: "வணக்கம்",
    language: "ta",
    modality: "voice",
    latitude: null,
    longitude: null,
  });
  const wavB3 = checkWav(b3.json.audioBase64);
  const passB3 =
    b3.status === 200 &&
    b3.json.turn_intent === "GREETING_OR_UNCLEAR" &&
    b3.json.incident === null &&
    /[\u0B80-\u0BFF]/.test(b3.json.spoken_response ?? "") &&
    wavB3.valid;
  results.push({
    case: "B3. Tamil Greeting + WAV (No Fake Incident)",
    status: b3.status,
    ms: b3.latencyMs,
    pass: passB3 ? "PASS" : "FAIL",
    detail: `intent=${b3.json.turn_intent} wav=${wavB3.size}B(${wavB3.header}) | ${b3.json.spoken_response}`,
  });

  // C: Multi-Incident Same Call
  const c1 = await callVoiceTurn({
    caller_session_id: "qa-c-multi",
    transcript: "A bike hit a lorry near Tambaram, rider is bleeding",
    language: "en",
    modality: "text",
    latitude: 12.9249,
    longitude: 80.1165,
  });
  const c2 = await callVoiceTurn({
    caller_session_id: "qa-c-multi",
    active_incident_id: c1.json.incident?.id,
    transcript:
      "Wait, another car hit a pedestrian separately down the road, send another ambulance!",
    language: "en",
    modality: "text",
    latitude: 12.9249,
    longitude: 80.1165,
    recent_turns: [
      { role: "caller", text: "A bike hit a lorry near Tambaram, rider is bleeding" },
      { role: "assistant", text: c1.json.spoken_response },
    ],
  });
  const passC =
    c2.status === 200 &&
    c2.json.turn_intent === "NEW_DISTINCT_INCIDENT" &&
    Boolean(c1.json.incident?.id) &&
    Boolean(c2.json.incident?.id) &&
    c1.json.incident?.id !== c2.json.incident?.id &&
    c1.json.incident?.ambulance_unit_id !== c2.json.incident?.ambulance_unit_id;
  results.push({
    case: "C. Multi-Incident Same Call (2 Distinct Units)",
    status: c2.status,
    ms: c2.latencyMs,
    pass: passC ? "PASS" : "FAIL",
    detail: `intent=${c2.json.turn_intent} unit1=${c1.json.incident?.ambulance_unit_id} unit2=${c2.json.incident?.ambulance_unit_id}`,
  });

  // D: Cross-Caller Deduplication + Escalation
  const d1 = await callVoiceTurn({
    caller_session_id: "sess-A",
    transcript: "Bike crash near Taramani, 1 alert rider with minor scrape",
    language: "en",
    modality: "text",
    latitude: 12.9716,
    longitude: 80.2207,
    location_name: "Taramani Link Road",
  });
  const d2 = await callVoiceTurn({
    caller_session_id: "sess-B",
    transcript: "Bike accident on Taramani road, 1 person fell down",
    language: "en",
    modality: "text",
    latitude: 12.9722,
    longitude: 80.2209,
    location_name: "Taramani Link Road",
  });
  const d3 = await callVoiceTurn({
    caller_session_id: "sess-C",
    transcript:
      "At the Taramani bike crash, he just stopped breathing and a second person is unconscious",
    language: "en",
    modality: "text",
    latitude: 12.9718,
    longitude: 80.2208,
  });
  const passD2 =
    d2.status === 200 &&
    d2.json.deduplicated === true &&
    d2.json.incident?.reporter_count === 2;
  const passD3 =
    d3.status === 200 &&
    d3.json.deduplicated === true &&
    d3.json.escalated === true &&
    d3.json.incident?.severity === "RED" &&
    d3.json.incident?.ambulance_tier === "ALS" &&
    (d3.json.incident?.escalation_notes?.length ?? 0) > 0;
  results.push({
    case: "D1. Cross-Caller Dedup (80m away)",
    status: d2.status,
    ms: d2.latencyMs,
    pass: passD2 ? "PASS" : "FAIL",
    detail: `dedup=${d2.json.deduplicated} reporters=${d2.json.incident?.reporter_count}`,
  });
  results.push({
    case: "D2. Cross-Caller Escalation (BLS -> ALS RED)",
    status: d3.status,
    ms: d3.latencyMs,
    pass: passD3 ? "PASS" : "FAIL",
    detail: `escalated=${d3.json.escalated} sev=${d3.json.incident?.severity} tier=${d3.json.incident?.ambulance_tier}`,
  });

  // E: Voice TTS & WAV Integrity (Hindi + English; Tamil already checked in B3)
  const eHi = await callVoiceTurn({
    caller_session_id: "qa-e-hi",
    transcript: "नमस्ते",
    language: "hi",
    modality: "voice",
  });
  const wavHi = checkWav(eHi.json.audioBase64);
  results.push({
    case: "E1. Hindi TTS WAV Integrity",
    status: eHi.status,
    ms: eHi.latencyMs,
    pass: eHi.status === 200 && wavHi.valid ? "PASS" : "FAIL",
    detail: `wav=${wavHi.size}B(${wavHi.header}) | ${eHi.json.spoken_response}`,
  });

  const eEn = await callVoiceTurn({
    caller_session_id: "qa-e-en",
    transcript: "Hello",
    language: "en",
    modality: "voice",
  });
  const wavEn = checkWav(eEn.json.audioBase64);
  results.push({
    case: "E2. English TTS WAV Integrity",
    status: eEn.status,
    ms: eEn.latencyMs,
    pass: eEn.status === 200 && wavEn.valid ? "PASS" : "FAIL",
    detail: `wav=${wavEn.size}B(${wavEn.header}) | ${eEn.json.spoken_response}`,
  });

  // Cleanup synthetic test incidents
  await fetch(`${BASE}/api/incidents`, { method: "DELETE" });

  console.table(results);
  if (results.some((r) => r.pass !== "PASS")) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
