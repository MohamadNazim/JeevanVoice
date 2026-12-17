const BASE = "http://localhost:3000";

async function callTurn(payload) {
  const start = Date.now();
  const res = await fetch(`${BASE}/api/voice-turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, modality: "text" }),
  });
  const ms = Date.now() - start;
  const json = await res.json();
  return { status: res.status, ms, json };
}

function printAudit(label, inc) {
  console.log(`\n=== ${label} ===`);
  console.log(
    "Assigned Ambulance:",
    inc.assigned_ambulance
      ? `${inc.assigned_ambulance.unit_id} (${inc.assigned_ambulance.tier}) from ${inc.assigned_ambulance.base_name} · ${inc.assigned_ambulance.pickup_distance_km} km / ${inc.assigned_ambulance.pickup_eta_mins}m`
      : "NONE"
  );
  console.log(
    "Receiving Hospital:",
    inc.recommended_hospital
      ? `${inc.recommended_hospital.shortName} (${inc.recommended_hospital.district}, ${inc.recommended_hospital.capability_source}) · ${inc.recommended_hospital.distance_km} km / ${inc.recommended_hospital.eta_minutes}m`
      : "NONE"
  );
  console.log("Ambulance Audit:");
  console.table(inc.ambulance_audit || []);
  console.log("Hospital Audit:");
  console.table(inc.hospital_audit || []);
}

async function main() {
  await fetch(`${BASE}/api/incidents`, { method: "DELETE" });

  const summary = [];

  // Scenario 1: Chengalpattu / Kattankulathur (12.8230, 80.0444), Severe Head Bleed (ALS)
  const s1 = await callTurn({
    caller_session_id: "dm-s1",
    transcript: "Bike crash at Kattankulathur, victim has severe head injury and is unconscious",
    language: "en",
    latitude: 12.823,
    longitude: 80.0444,
    location_name: "GST Road, Kattankulathur",
  });
  const inc1 = s1.json.incident;
  const amb1 = inc1?.assigned_ambulance;
  const hosp1 = inc1?.recommended_hospital;
  const pass1 =
    s1.status === 200 &&
    amb1?.tier === "ALS" &&
    amb1?.pickup_distance_km <= 15 &&
    hosp1?.district === "Chengalpattu" &&
    (inc1?.hospital_audit?.length ?? 0) > 0;
  printAudit("Scenario 1: Kattankulathur Head Bleed (ALS)", inc1);
  summary.push({
    scenario: "1. Kattankulathur ALS",
    status: s1.status,
    ms: s1.ms,
    unit: amb1 ? `${amb1.unit_id} (${amb1.pickup_distance_km}km)` : "NONE",
    hospital: hosp1 ? `${hosp1.shortName} (${hosp1.distance_km}km)` : "NONE",
    pass: pass1 ? "PASS" : "FAIL",
  });

  // Scenario 2: Busy-Unit Failover (2nd distinct crash at exact same Kattankulathur spot)
  const s2 = await callTurn({
    caller_session_id: "dm-s2",
    active_incident_id: inc1?.id,
    transcript: "Wait, another separate car crash happened right here down the road, send another ambulance!",
    language: "en",
    latitude: 12.823,
    longitude: 80.0444,
    location_name: "GST Road, Kattankulathur",
  });
  const inc2 = s2.json.incident;
  const amb2 = inc2?.assigned_ambulance;
  const busyLogged = (inc2?.ambulance_audit || []).some(
    (a) => a.unit_id === amb1?.unit_id && a.decision === "SKIPPED"
  );
  const pass2 =
    s2.status === 200 &&
    Boolean(amb2?.unit_id) &&
    amb2?.unit_id !== amb1?.unit_id &&
    busyLogged;
  printAudit("Scenario 2: Busy-Unit Failover (2nd Crash Same Spot)", inc2);
  summary.push({
    scenario: "2. Busy-Unit Failover",
    status: s2.status,
    ms: s2.ms,
    unit: amb2 ? `${amb2.unit_id} (${amb2.pickup_distance_km}km)` : "NONE",
    hospital: inc2?.recommended_hospital?.shortName || "NONE",
    pass: pass2 ? "PASS" : "FAIL",
  });

  // Scenario 3: Minor Alert Wrist Cut in Tambaram (12.9249, 80.1000) -> BLS
  const s3 = await callTurn({
    caller_session_id: "dm-s3",
    transcript: "Person is fully alert and breathing normally, just a minor wrist cut with a small scrape",
    language: "en",
    latitude: 12.9249,
    longitude: 80.1,
    location_name: "Tambaram",
  });
  const inc3 = s3.json.incident;
  const amb3 = inc3?.assigned_ambulance;
  const hosp3 = inc3?.recommended_hospital;
  const pass3 =
    s3.status === 200 &&
    amb3?.tier === "BLS" &&
    amb3?.pickup_distance_km <= 8 &&
    hosp3?.distance_km <= 10;
  printAudit("Scenario 3: Tambaram Minor Wrist Cut (BLS)", inc3);
  summary.push({
    scenario: "3. Tambaram Minor BLS",
    status: s3.status,
    ms: s3.ms,
    unit: amb3 ? `${amb3.unit_id} (${amb3.pickup_distance_km}km)` : "NONE",
    hospital: hosp3 ? `${hosp3.shortName} (${hosp3.distance_km}km)` : "NONE",
    pass: pass3 ? "PASS" : "FAIL",
  });

  // Scenario 4: Madurai (9.9252, 78.1198), Severe Trauma
  const s4 = await callTurn({
    caller_session_id: "dm-s4",
    transcript: "Severe highway crash in Madurai, victim unconscious with heavy bleeding",
    language: "en",
    latitude: 9.9252,
    longitude: 78.1198,
    location_name: "Madurai",
  });
  const inc4 = s4.json.incident;
  const amb4 = inc4?.assigned_ambulance;
  const hosp4 = inc4?.recommended_hospital;
  const pass4 =
    s4.status === 200 &&
    amb4?.district === "Madurai" &&
    amb4?.tier === "ALS" &&
    hosp4?.district === "Madurai";
  printAudit("Scenario 4: Madurai Severe Trauma (ALS)", inc4);
  summary.push({
    scenario: "4. Madurai ALS + TAEI",
    status: s4.status,
    ms: s4.ms,
    unit: amb4 ? `${amb4.unit_id} (${amb4.pickup_distance_km}km)` : "NONE",
    hospital: hosp4 ? `${hosp4.shortName} (${hosp4.distance_km}km)` : "NONE",
    pass: pass4 ? "PASS" : "FAIL",
  });

  await fetch(`${BASE}/api/incidents`, { method: "DELETE" });

  console.log("\n=== DISPATCH MATCHING SUMMARY ===");
  console.table(summary);
  if (summary.some((r) => r.pass !== "PASS")) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
