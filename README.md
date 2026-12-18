# JeevanVoice · Cognu Medical AI 108 Command

**JeevanVoice** is a multilingual, real-time emergency voice triage, clinical decision-support, and 108 ambulance dispatch platform built for Tamil Nadu emergency response. It connects roadside bystanders, 108 dispatchers, and ambulance drivers in a synchronized command loop—supporting voice and text triage in **Tamil (`ta`)**, **English (`en`)**, and **Hindi (`hi`)**.

---

## Key Capabilities

- **Multilingual Voice & Text Triage (`/bystander`)**:
  - Hands-free browser speech recognition (`ta-IN`, `en-IN`, `hi-IN`) and text chat fallback.
  - Structured Gemini clinical triage (`RED`, `AMBER`, `GREEN`, `NONE`) with non-repeating first-aid steps, cautions, and direct follow-up Q&A.
  - Multilingual audio responses via a **Gemini TTS → Edge Neural TTS (`msedge-tts`)** cascade.
  - High-accuracy GPS tracking (`useAccurateLocation`), manual **Adjust Pin** Leaflet map, Nominatim place search, and a compact `<=160`-character offline SMS fallback payload (`JV108|...`).
- **108 Dispatch Command Console (`/dispatch`)**:
  - Live incident queue with severity badges, witness count, triage latency, and stage timeline (`Triage` → `Unit Locked` → `Dispatched` → `En Route` → `Trauma Bay`).
  - Interactive Leaflet geospatial map plotting **Ambulance Base → Scene → Receiving Hospital** routes and all 62 curated Tamil Nadu hospitals.
  - **Trauma Anatomy Wireframe** (`TraumaAnatomyMap`) highlighting head/neuro, chest/airway, spine, and vascular/burn injuries.
  - Full clinical & routing audit trails (`ambulance_audit`, `hospital_audit`), capability provenance badges (`TAEI Level-1 Verified`, `Verified Registry`, `OSM Unverified`), ER diversion/availability toggles, and one-click driver briefing transmission.
- **In-Cab Driver MDT (`/driver`)**:
  - Mobile Data Terminal view for ambulance crews with turn-by-turn scene/hospital route map, active clinical red flags, and a dynamically generated in-cab equipment checklist.
  - Audible alert chime and auto-read English voice brief via `/api/tts`.
  - One-tap mission status progression: `STANDBY` → `ACCEPTED` → `ARRIVED_SCENE` → `TRANSPORTING` → `HANDOVER_COMPLETE` (automatically releasing the unit upon handover).
- **Unified Split-Screen Studio (`/live`)**:
  - Default entry view (`/`) redirects to `/live`, presenting a top command bar with a switcher for **Split View** (mobile bystander frame + 108 dispatch console side-by-side), **Bystander**, **108 Dispatch**, and **Driver MDT**.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Framework** | Next.js 15 (App Router), React 19, TypeScript 5 |
| **Styling & UI** | Tailwind CSS v4, Lucide React icons |
| **AI & Speech** | `@google/genai` (Gemini 3.5 Flash-Lite / 2.5 Flash clinical triage & Gemini TTS), `msedge-tts`, Web Speech API |
| **Maps & Routing** | Leaflet, OpenStreetMap tiles, OSRM (`router.project-osrm.org`) driving ETAs, Nominatim geocoding, Overpass API hospital discovery |
| **State & Realtime** | Supabase (`@supabase/supabase-js` + Realtime `postgres_changes`) with automatic in-memory fallback + `BroadcastChannel("jeevanvoice-sync")` |
| **Testing & QA** | Playwright (`@playwright/test`), custom Node verification scripts |

---

## How the System Works

### 1. Clinical Triage Engine (`src/lib/clinicalEngine.ts`)
Every turn sent to `/api/voice-turn` is evaluated against a strict JSON schema:
- **Turn Intent Classification**: `GREETING_OR_UNCLEAR`, `NEW_PRIMARY_INCIDENT`, `NEW_DISTINCT_INCIDENT`, `UPDATE_CURRENT_INCIDENT`, `FOLLOWUP_QUESTION`, or `STATUS_CHECK`.
- **Clinical Flags & Severity**: Extracts `unconscious`, `breathing_issue`, `severe_bleeding`, `head_injury`, `spine_risk`, `chest_trauma`, `burns`, `helmet_present`, and `pediatric` flags, assigning `RED` / `AMBER` / `GREEN` / `NONE`.
- **Zero-Repetition Guidance**: Tracks canonical `already_advised` keys across conversation turns so callers receive only new cautions and first-aid actions.
- **Zero-Key Fallback**: If `GEMINI_API_KEY` is missing or placeholder, `buildFallbackOutput` uses deterministic keyword matching and localized canned responses so all UI and dispatch flows remain runnable.

### 2. Cross-Caller Deduplication & Escalation (`src/lib/deduplication.ts`)
When a new emergency report arrives within a **45-minute window** (`DEDUP_WINDOW_MS`), the backend checks spatial/location overlap and semantic similarity (via Gemini or signature/keyword fallback) against active incidents. Duplicate reports from multiple bystanders merge into the existing incident's `witness_reports`, increment `reporter_count`, and automatically escalate severity or upgrade ambulance tier (`BLS` → `ALS`) and re-match the receiving hospital if new critical symptoms are reported.

### 3. Hospital Discovery & Two-Gate Matching (`src/lib/hospitalDiscovery.ts`, `src/lib/hospitalMatcher.ts`)
1. **Hospital Pool**: Combines **62 curated Tamil Nadu hospitals** (`src/data/tnHospitals.json`) with nearby hospitals discovered dynamically via OpenStreetMap Overpass API.
2. **Required Capabilities**: Derives needed capabilities (`trauma_l1`, `neurosurgery`, `ct_24x7`, `icu`, `blood_bank`, `emergency_ot`, `orthopaedics`, `spine`, `cardiology`, `burns`, `pediatrics_picu`, `general_er`) and ambulance tier (`ALS` vs `BLS`).
3. **Nearest-First Two-Gate Waterfall**:
   - Sorts candidates by distance and fetches OSRM driving ETAs for the 8 nearest hospitals.
   - **Gate 1 (Clinical Fit)**: Requires all derived capabilities, and requires `capability_verified` for `RED` / `ALS` emergencies (skipping unverified OSM clinics).
   - **Gate 2 (Availability)**: Requires `er_status === "AVAILABLE"` and `icu_beds_available > 0` when ICU is needed.
   - **Fallbacks & Hub-and-Spoke**: If no hospital passes 100% within 60 km, selects the best partial-capability match (`partial_capability_match = true`). If the chosen definitive hospital is > 20 km away, also identifies a closer `<=10 km` available **stabilization hospital**.

### 4. Simulated 108 Ambulance Fleet (`src/lib/ambulanceFleet.ts`)
Maintains **39 simulated 108 units** (`ALS` and `BLS`) stationed across Tamil Nadu districts (Chennai, Chengalpattu, Kancheepuram, Thiruvallur, Vellore, Villupuram, Cuddalore, Salem, Krishnagiri, Dharmapuri, Coimbatore, Erode, Tiruppur, Tiruchirappalli, Thanjavur, Karur, Madurai, Dindigul, Tirunelveli, Kanyakumari). Assigns the nearest available unit of the required tier using OSRM pickup ETAs, records skipped/selected reasons in `ambulance_audit`, and releases the unit when an incident is marked `RESOLVED` or `HANDOVER_COMPLETE`.

### 5. Speech Synthesis Cascade (`src/lib/tts.ts`)
- Checks an in-memory LRU cache (50 entries) after normalizing text for speech (stripping markdown, emojis, raw coordinates, and expanding `ALS`/`BLS` in English).
- Attempts Gemini TTS (`gemini-3.8-flash-lite-tts`, `gemini-3.8-flash-tts`) returning `audio/wav` (with a 60s cooldown on rate limits).
- Falls back to Microsoft Edge Neural TTS (`msedge-tts` with `ta-IN-PallaviNeural`, `hi-IN-SwaraNeural`, `en-IN-NeerjaNeural`) returning `audio/mpeg`.

---

## API Reference

| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/api/voice-turn` | `POST` | Core conversational triage turn: runs clinical engine, geocoding, deduplication, hospital & ambulance matching, persistence, and optional TTS audio synthesis. |
| `/api/triage` | `POST` | Alias delegating directly to `/api/voice-turn`. |
| `/api/followup` | `POST` | Normalizes `{ incidentId, question, language, modality, caller_session_id }` and forwards to `/api/voice-turn`. |
| `/api/incidents` | `GET`, `PATCH`, `DELETE` | Lists active incidents, updates status/location/driver telemetry (with optional hospital re-matching), or resets in-memory incidents, fleet units, and hospital overrides. |
| `/api/hospitals` | `GET`, `PATCH`, `DELETE` | Returns all 62 curated hospitals with live availability overrides, updates a hospital's `er_status` / `icu_beds_available`, or resets overrides. |
| `/api/geocode` | `GET` | Forward search (`?q=...`) bounded to Tamil Nadu and reverse geocoding (`?lat=...&lon=...`) via Nominatim with caching. |
| `/api/tts` | `POST` | Synthesizes speech for arbitrary text/language using the Gemini → Edge Neural TTS cascade. |

---

## Project Structure

```text
JeevanVoice/
├── .env.example                          # Environment template
├── next.config.ts                        # Next.js config (serverExternalPackages: ["msedge-tts"])
├── playwright.config.ts                  # Playwright QA suite config (port 3005)
├── scripts/
│   ├── seed-hospitals.mjs                # Generates src/data/tnHospitals.json from tnHospitals.ts
│   ├── smoke-ui.mjs                      # Playwright UI smoke check across all 4 routes
│   ├── verify-api.mjs                    # Direct API check for triage/tts/incidents
│   ├── verify-backend.mjs                # End-to-end backend scenario verification
│   ├── verify-dispatch-matching.mjs      # Ambulance & hospital matching audit verification
│   └── generate-qa-report.mjs            # Builds qa-artifacts/report.html & JeevanVoice_Master_QA_Report.pdf
├── tests/
│   └── jeevanvoice.qa.spec.ts            # 4-persona Playwright end-to-end QA suite
└── src/
    ├── app/
    │   ├── layout.tsx                    # Root layout & Google Fonts (Plus Jakarta Sans, Tamil, Devanagari, JetBrains Mono)
    │   ├── page.tsx                      # Redirects "/" -> "/live"
    │   ├── live/page.tsx                 # Split-view command studio
    │   ├── bystander/page.tsx            # Mobile bystander voice/text triage UI
    │   ├── dispatch/page.tsx             # 108 dispatcher console & audit UI
    │   ├── driver/page.tsx               # Driver Mobile Data Terminal (MDT) UI
    │   └── api/                          # Route handlers (voice-turn, triage, followup, incidents, hospitals, geocode, tts)
    ├── components/
    │   ├── DispatchMap.tsx               # Leaflet map for hospitals, ambulance base, scene & route polylines
    │   ├── JeevanVoiceBrand.tsx          # SVG brand mark & wordmark
    │   ├── PinPickerMap.tsx              # Interactive Leaflet pin-drop map for bystander location adjustment
    │   └── TraumaAnatomyMap.tsx          # SVG trauma anatomy wireframe highlighting injured regions
    ├── data/
    │   ├── tnHospitals.ts                # District centers & hospital seed definitions
    │   └── tnHospitals.json              # Pre-generated 62 Tamil Nadu hospital records
    ├── hooks/
    │   └── useAccurateLocation.ts        # Geolocation watcher, accuracy refinement & throttled backend sync
    ├── lib/
    │   ├── ambulanceFleet.ts             # 39-unit TN 108 fleet state & nearest-first OSRM assignment
    │   ├── clinicalEngine.ts             # Gemini clinical triage + deterministic fallback
    │   ├── deduplication.ts              # Cross-caller deduplication & severity/tier escalation
    │   ├── fallbackStore.ts              # In-memory incident store when Supabase is not configured
    │   ├── hospitalAvailability.ts       # In-memory ER status / ICU bed overrides
    │   ├── hospitalDiscovery.ts          # Curated pool + OpenStreetMap Overpass API discovery
    │   ├── hospitalMatcher.ts            # Capability derivation & two-gate hospital/ambulance matcher
    │   ├── hospitals.ts                  # Curated TN hospital loader & Haversine helpers
    │   ├── incidentStore.ts              # Unified Supabase + memory-fallback incident persistence
    │   ├── smsTelemetry.ts               # Compact <=160-char offline SMS payload builder
    │   ├── supabase.ts                   # Supabase client & configuration check
    │   └── tts.ts                        # Gemini TTS + msedge-tts cascade & LRU cache
    └── types/
        └── incident.ts                   # Shared TypeScript domain & API interfaces
```

---

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Environment Configuration (Optional for UI Development)

Create a `.env.local` file from `.env.example` if you want full AI triage and Supabase persistence:

```env
GEMINI_API_KEY=your_gemini_api_key_here
NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key_here
VOICE_ENGINE_MODE=cascade
```

- **Running without `.env.local`**: The app runs cleanly in fallback mode—incidents are stored in memory (`fallbackStore.ts`), `BroadcastChannel` + polling keep `/bystander`, `/dispatch`, and `/driver` synchronized locally, TTS falls back to `msedge-tts`, and triage uses deterministic keyword fallback (`buildFallbackOutput`). This is sufficient for UI work and local layout/interaction testing.
- **Running with `.env.local`**: Enables Gemini AI clinical reasoning (`GEMINI_API_KEY`) and persistent database + Realtime sync across clients (`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`).

### 3. Run the Development Server

```bash
npm run dev
```

Open **http://localhost:3000** (redirects to `/live`), or visit any persona view directly:
- **Live Studio**: `http://localhost:3000/live`
- **Bystander App**: `http://localhost:3000/bystander`
- **108 Dispatch Console**: `http://localhost:3000/dispatch`
- **Driver MDT**: `http://localhost:3000/driver`

---

## Scripts & Verification

```bash
# Production build & lint
npm run build
npm run lint

# Regenerate src/data/tnHospitals.json from src/data/tnHospitals.ts
node scripts/seed-hospitals.mjs

# Run the 4-persona Playwright end-to-end QA suite (starts server on port 3005)
npx playwright test

# Run standalone verification scripts against a running server on http://localhost:3000
node scripts/smoke-ui.mjs
node scripts/verify-api.mjs
node scripts/verify-backend.mjs
node scripts/verify-dispatch-matching.mjs
```
