# JeevanVoice – Cognu Medical AI & Emergency Response Coordination

**Every second counts. Every voice is heard.**

JeevanVoice is a multilingual, AI-assisted emergency triage and ambulance-response coordination platform designed to address communication gaps during road accidents. Built for the Tamil Nadu emergency-response context, it connects roadside bystanders, emergency dispatchers and ambulance drivers through a synchronized digital workflow.

The platform supports voice and text-based emergency reporting in Tamil, English and Hindi, AI-assisted injury assessment, incident deduplication, hospital matching and simulated ambulance coordination.

**Theme 3: Emergency Care That Saves Crash Victims**

- **Live Demo:** https://jeevanvoice.vercel.app/live
- **GitHub Repository:** https://github.com/MohamadNazim/JeevanVoice
- **Team:** Sustainers

---

# PART 1 – HACKATHON PROOF OF CONCEPT (PoC)

## 1. Theme

**Theme 3 – Emergency Care That Saves Crash Victims**

JeevanVoice focuses on improving post-crash emergency communication, preliminary injury assessment and response coordination. It aims to help emergency responders receive structured incident information and make more informed response decisions.

## 2. Problem Definition

During road accidents, bystanders often struggle to communicate the exact accident location, number of injured people and severity of injuries to emergency responders. Panic, language barriers, incomplete information and duplicate emergency reports can make incident assessment and response coordination more difficult.

These communication gaps can affect how quickly responders understand the situation and organise appropriate emergency assistance.

## 3. Road Users and Place

JeevanVoice focuses on people affected by road accidents, including:

- Two-wheeler riders and pillion passengers.
- Pedestrians and cyclists.
- Car occupants and other vehicle users.
- Bystanders reporting accidents.
- Emergency dispatchers and ambulance personnel.

The solution is designed for roadside emergencies across urban, suburban, highway and rural environments in Tamil Nadu.

It considers situations where callers may have limited time, poor network connectivity, difficulty identifying their location or difficulty communicating in a language understood by responders.

## 4. Proposed Solution

JeevanVoice provides a connected emergency-response workflow through three primary interfaces.

**Bystander Interface**

Allows witnesses to report accidents using voice or text in Tamil, English or Hindi. It captures incident information, identifies reported injuries and supports GPS-based location detection or manual location adjustment.

**108 Dispatcher Interface**

Presents incoming incidents with structured information, AI-assisted severity classification, victim details, hospital recommendations and ambulance-response information. It helps dispatchers review and manage incidents through a centralised console.

**Ambulance Driver Interface**

Provides ambulance crews with an incident briefing, relevant clinical alerts, route information and mission-status controls through a Driver Mobile Data Terminal (MDT).

The platform also includes a unified split-screen interface to demonstrate the interaction between the different roles.

## 5. Novelty

JeevanVoice combines emergency reporting, AI-assisted triage and response coordination in a single platform.

Its key distinguishing features include:

- **Multilingual emergency reporting:** Voice and text interaction in Tamil, English and Hindi.
- **Structured AI-assisted triage:** Extracts reported symptoms, victim count and critical injury indicators.
- **Context-aware follow-up:** Supports additional questions and updates during an emergency conversation.
- **Duplicate incident detection:** Identifies potentially related reports and combines them into an existing incident.
- **Severity escalation:** Updates incident severity and response requirements when additional critical information is received.
- **Capability-based hospital matching:** Evaluates hospital records against the medical capabilities indicated by the reported injuries.
- **Ambulance tier matching:** Matches incidents with simulated ALS or BLS units based on response requirements.
- **Three-role coordination:** Connects the bystander, dispatcher and driver interfaces through a common incident workflow.

Unlike a conventional emergency reporting interface, JeevanVoice aims to structure information from the initial report through the response-coordination process.

## 6. Road Safety Impact

The intended impact is to improve the quality and organisation of emergency information available to responders following road accidents.

The prototype can be evaluated using the following indicators:

| Evaluation indicator | What it measures |
|---|---|
| Emergency reporting time | Time required to submit an incident report |
| Victim-count extraction | Correct identification of the number of reported victims |
| Injury extraction | Identification of reported injuries and critical symptoms |
| Severity classification | Agreement between expected scenario severity and system output |
| Duplicate report handling | Ability to identify and merge related reports |
| Hospital matching | Suitability of recommended hospitals against configured requirements |
| Ambulance matching | Suitability of assigned demo units against response requirements |
| Dispatch workflow time | Time taken to progress an incident through the prototype workflow |

These indicators can be assessed through controlled test scenarios and future pilot evaluations.

The current prototype demonstrates technical functionality; real-world reductions in response time, fatalities or injury severity have not yet been established.

## 7. Evidence

The need for improved road-safety and post-crash emergency response is supported by official road-accident statistics.

According to the Ministry of Road Transport and Highways (MoRTH), *Road Accidents in India 2023*:

- India recorded **4,80,583 road accidents** during 2023.
- These accidents resulted in **1,72,890 fatalities** and **4,62,825 injuries**.
- Tamil Nadu recorded **67,213 road accidents**, the highest among Indian states in the report.
- Tamil Nadu also recorded **20,582 accidents on National Highways**, the highest among states.

These figures highlight the scale of road-safety challenges and the importance of effective emergency communication and response coordination.

**Primary reference:**

[Ministry of Road Transport and Highways – Road Accidents in India 2023 (Official Report)](https://morth.gov.in/sites/default/files/Road-Accident-in-India-2023-Publications.pdf)

The statistics establish the context for the problem addressed by JeevanVoice. They do not represent measured outcomes of the JeevanVoice prototype.

## 8. Feasibility

JeevanVoice is developed using web technologies, AI services, open mapping tools and database infrastructure, making it suitable for further development and controlled pilot evaluation.

**Potential deployment stakeholders:**

- State emergency-response authorities and ambulance service operators.
- Hospitals and emergency departments.
- Ambulance fleet operators.
- Road-safety organisations and government agencies.

**Technical feasibility:**

- Next.js and React provide the web application infrastructure.
- Gemini provides AI-assisted triage and speech synthesis functionality.
- Supabase supports incident persistence and realtime updates.
- OpenStreetMap-based services support geocoding, mapping and route estimation.
- The modular architecture allows individual components to be tested and improved.

**Cost considerations:**

The current prototype can be evaluated using development environments, available free-tier services and usage-based APIs. A production deployment would require a separate cost assessment covering hosting, AI API usage, database capacity, mapping services, security, maintenance and integration with existing emergency infrastructure.

The current ambulance fleet and hospital availability information are represented through simulated or configured demo data. The prototype is not connected to the official Tamil Nadu 108 dispatch network.

A real-world deployment would require clinical validation, emergency-authority approval, data-protection safeguards and integration with authorised ambulance and hospital systems.

---

# PART 2 – SOLUTION OVERVIEW

## Key Capabilities

### 1. Multilingual Voice and Text Triage – `/bystander`

- Browser-based speech recognition supporting Tamil (`ta-IN`), English (`en-IN`) and Hindi (`hi-IN`).
- Text input as an alternative to voice interaction.
- Structured AI-assisted triage using Gemini.
- Severity classification: RED, AMBER, GREEN and NONE.
- Extraction of reported symptoms, victim count and clinical risk indicators.
- Follow-up questions and contextual incident updates.
- First-aid guidance and safety cautions.
- Multilingual audio responses using a Gemini TTS and Microsoft Edge Neural TTS fallback.
- GPS-based location detection and manual map-pin adjustment.
- Nominatim-based location search.
- Compact offline SMS payload generation for future integration.

### 2. 108 Dispatch Command Console – `/dispatch`

- Centralised incident queue.
- Severity indicators, witness count and incident timeline.
- Interactive Leaflet map displaying incident locations, ambulance bases and receiving hospitals.
- Curated Tamil Nadu hospital registry containing 62 hospital records.
- Hospital capability and availability information represented through configured records and demo overrides.
- Trauma Anatomy Wireframe highlighting reported injury regions.
- Incident and hospital audit information.
- Ambulance assignment and response-status management.
- Driver briefing information.

### 3. In-Cab Driver MDT – `/driver`

- Dedicated mobile-friendly ambulance driver interface.
- Assigned incident information.
- Scene and hospital route display.
- Clinical red-flag information.
- Dynamically generated equipment checklist.
- Audible alert and spoken briefing.
- Mission-status progression:
  - STANDBY
  - ACCEPTED
  - ARRIVED_SCENE
  - TRANSPORTING
  - HANDOVER_COMPLETE
- Unit release after handover completion in the simulated fleet workflow.

### 4. Unified Split-Screen Studio – `/live`

The unified interface provides access to the three primary roles through a common command studio.

Available views:

- Split View – Bystander and dispatcher interfaces side by side.
- Bystander – Emergency reporting interface.
- 108 Dispatch – Incident management console.
- Driver MDT – Ambulance driver interface.

The root route (`/`) redirects to `/live`.

---

# PART 3 – HOW THE SYSTEM WORKS

## Overall Workflow

1. A bystander reports a road accident through voice or text.
2. The application captures the incident location through GPS or manual map adjustment.
3. The triage engine processes the reported information and extracts important injury indicators.
4. The system classifies incident severity and generates relevant guidance.
5. The deduplication engine checks whether the report may belong to an existing incident.
6. The hospital-matching engine evaluates configured hospital records against the reported medical requirements.
7. The ambulance-matching engine selects a suitable available unit from the simulated fleet.
8. The dispatcher reviews the incident and manages the response workflow.
9. The driver interface displays the assigned mission information and route.

The system is designed as decision support. Human review remains important in emergency-response decisions.

## 1. Clinical Triage Engine

**Implementation:** `src/lib/clinicalEngine.ts`

Each conversational turn is processed to identify its intent and relevant emergency information.

**Turn intent classification:**

- GREETING_OR_UNCLEAR
- NEW_PRIMARY_INCIDENT
- NEW_DISTINCT_INCIDENT
- UPDATE_CURRENT_INCIDENT
- FOLLOWUP_QUESTION
- STATUS_CHECK

**Clinical indicators:**

- Unconsciousness.
- Breathing difficulty.
- Severe bleeding.
- Head injury.
- Possible spine injury.
- Chest trauma.
- Burns.
- Helmet-related information.
- Paediatric injury indicators.

The engine assigns a severity category based on the reported information:

- RED
- AMBER
- GREEN
- NONE

The system tracks previously provided guidance to reduce repetition during follow-up conversations.

A deterministic keyword-based fallback is available when the Gemini API is not configured or unavailable.

**Important:** The triage engine provides preliminary AI-assisted decision support. It does not diagnose medical conditions or replace professional medical assessment.

## 2. Cross-Caller Deduplication and Escalation

**Implementation:** `src/lib/deduplication.ts`

Multiple bystanders may report the same accident. Processing each report as an entirely new incident can create duplicate entries.

JeevanVoice uses a deduplication mechanism to identify potentially related reports within a configured 45-minute window.

It evaluates factors such as:

- Geographic proximity.
- Incident similarity.
- Reported keywords and symptoms.
- Existing incident information.

Related reports can be merged into an existing incident, with witness information and reporter counts updated.

When additional critical information is received, the system can update severity and response requirements.

## 3. Hospital Discovery and Matching

**Implementation:**
- `src/lib/hospitalDiscovery.ts`
- `src/lib/hospitalMatcher.ts`
- `src/lib/hospitals.ts`

The hospital-matching component combines:

- A curated registry of 62 Tamil Nadu hospital records.
- Nearby hospital discovery through OpenStreetMap Overpass API.

The system derives required capabilities from reported injuries, including:

- Trauma care.
- Neurosurgery.
- CT availability.
- Intensive care.
- Blood bank.
- Emergency operation theatre.
- Orthopaedics.
- Spine care.
- Cardiology.
- Burns care.
- Paediatric intensive care.
- General emergency care.

**Two-stage matching approach:**

**Gate 1 – Clinical Fit**

Evaluates whether the hospital's configured capabilities match the requirements derived from the incident.

**Gate 2 – Availability**

Evaluates configured emergency-room availability and ICU bed information when applicable.

The system also supports partial-capability matching and closer stabilisation-hospital recommendations under configured conditions.

Route estimates use OSRM where available.

Hospital availability and capability records are not guaranteed to represent live hospital-system information. They must be independently verified before any real-world use.

## 4. Simulated Ambulance Fleet

**Implementation:** `src/lib/ambulanceFleet.ts`

The prototype maintains a simulated fleet of 39 ambulance units across selected Tamil Nadu districts.

The fleet includes:

- Advanced Life Support (ALS).
- Basic Life Support (BLS).

The assignment engine considers response requirements, configured unit availability and OSRM-based route estimates.

It records selection and rejection reasons in the ambulance audit information and supports unit release after the mission reaches its configured completion state.

**Note:** These are simulated ambulance units, not live vehicles connected to the official 108 network.

## 5. Speech Synthesis

**Implementation:** `src/lib/tts.ts`

The speech synthesis module provides multilingual audio responses.

The implementation includes:

- Text normalisation before synthesis.
- In-memory LRU caching.
- Gemini text-to-speech integration.
- Microsoft Edge Neural TTS fallback through `msedge-tts`.
- Tamil, Hindi and English voice configurations.
- Rate-limit handling and fallback responses.

The TTS API is implemented through `/api/tts`.

---

# PART 4 – SYSTEM ARCHITECTURE AND TECH STACK

| Layer | Technologies |
|---|---|
| Framework | Next.js 15, App Router |
| Frontend | React 19, TypeScript 5 |
| Styling | Tailwind CSS v4 |
| Icons | Lucide React |
| AI and language processing | Google Gemini API |
| Speech recognition | Browser Web Speech API |
| Speech synthesis | Gemini TTS, Microsoft Edge Neural TTS |
| Maps | Leaflet, OpenStreetMap |
| Routing | OSRM |
| Geocoding | Nominatim |
| Hospital discovery | Overpass API |
| Database | Supabase |
| Realtime communication | Supabase Realtime, BroadcastChannel |
| Testing | Playwright |
| Additional verification | Custom Node.js scripts |

## Application Architecture

The application is organised into four primary layers:

1. **Presentation Layer:** Bystander, dispatcher, driver and split-screen interfaces.
2. **Processing Layer:** Clinical triage, intent classification, deduplication and matching logic.
3. **Integration Layer:** Gemini, speech services, mapping services and Supabase.
4. **Data Layer:** Incident records, hospital registry, ambulance fleet state and audit information.

Supabase provides persistence and realtime functionality when configured. An in-memory fallback supports local development and demonstration without Supabase credentials.

---

# PART 5 – PROJECT STRUCTURE

```text
JeevanVoice/
│
├── qa-audit/
│
├── scripts/
│   ├── seed-hospitals.mjs
│   ├── smoke-ui.mjs
│   ├── verify-api.mjs
│   ├── verify-backend.mjs
│   ├── verify-dispatch-matching.mjs
│   └── generate-qa-report.mjs
│
├── tests/
│   └── jeevanvoice.qa.spec.ts
│
├── src/
│   ├── app/
│   │   ├── layout.tsx
│   │   ├── page.tsx
│   │   ├── live/
│   │   ├── bystander/
│   │   ├── dispatch/
│   │   ├── driver/
│   │   └── api/
│   │
│   ├── components/
│   │   ├── DispatchMap.tsx
│   │   ├── JeevanVoiceBrand.tsx
│   │   ├── PinPickerMap.tsx
│   │   └── TraumaAnatomyMap.tsx
│   │
│   ├── data/
│   │   ├── tnHospitals.ts
│   │   └── tnHospitals.json
│   │
│   ├── hooks/
│   │   └── useAccurateLocation.ts
│   │
│   ├── lib/
│   │   ├── ambulanceFleet.ts
│   │   ├── clinicalEngine.ts
│   │   ├── deduplication.ts
│   │   ├── fallbackStore.ts
│   │   ├── hospitalAvailability.ts
│   │   ├── hospitalDiscovery.ts
│   │   ├── hospitalMatcher.ts
│   │   ├── hospitals.ts
│   │   ├── incidentStore.ts
│   │   ├── smsTelemetry.ts
│   │   ├── supabase.ts
│   │   └── tts.ts
│   │
│   └── types/
│       └── incident.ts
│
├── .env.example
├── .gitignore
├── README.md
├── eslint.config.mjs
├── next-env.d.ts
├── next.config.ts
├── package.json
├── package-lock.json
├── playwright.config.ts
├── postcss.config.mjs
└── tsconfig.json
```

The repository may contain additional QA documentation and generated reports.

---

# PART 6 – GETTING STARTED

## Prerequisites

Install the following before running the application:

- Node.js (compatible with the project dependencies).
- npm.
- Git (optional, for cloning the repository).

## 1. Clone the Repository

```bash
git clone https://github.com/MohamadNazim/JeevanVoice.git
```

Navigate into the project directory:

```bash
cd JeevanVoice
```

## 2. Install Dependencies

```bash
npm install
```

## 3. Environment Configuration

The project includes an `.env.example` file.

Create a local environment file named `.env.local` and configure the required credentials.

```env
GEMINI_API_KEY=your_gemini_api_key_here

NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co

NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key_here

VOICE_ENGINE_MODE=cascade
```

Replace the placeholder values with valid credentials where required.

Do not commit `.env.local` or expose API keys in the repository.

### Running Without Environment Credentials

The application includes fallback mechanisms for local interface development and demonstration.

Depending on the feature, these include:

- In-memory incident storage.
- Deterministic keyword-based triage fallback.
- Local cross-interface synchronisation.
- Fallback speech synthesis.

Full AI and persistent database functionality requires the relevant API credentials and configuration.

## 4. Start the Development Server

```bash
npm run dev
```

Open the following URL in your browser:

```text
http://localhost:3000
```

The root route redirects to the unified live interface.

### Application Routes

| Route | Description |
|---|---|
| `/live` | Unified split-screen studio |
| `/bystander` | Bystander emergency reporting |
| `/dispatch` | 108 dispatcher console |
| `/driver` | Ambulance driver MDT |

---

# PART 7 – API REFERENCE

| Endpoint | Methods | Purpose |
|---|---|---|
| `/api/voice-turn` | POST | Processes conversational emergency triage, incident updates and response coordination |
| `/api/triage` | POST | Alias for the main voice-turn processing workflow |
| `/api/followup` | POST | Handles follow-up questions associated with an incident |
| `/api/incidents` | GET, PATCH, DELETE | Retrieves, updates or resets incident information |
| `/api/hospitals` | GET, PATCH, DELETE | Retrieves hospital records, manages demo availability overrides or resets them |
| `/api/geocode` | GET | Performs forward and reverse geocoding |
| `/api/tts` | POST | Generates multilingual audio responses |

The API routes support the application's internal prototype workflows. They do not provide a direct connection to the official 108 emergency dispatch infrastructure.

---

# PART 8 – TESTING AND QUALITY ASSURANCE

JeevanVoice includes Playwright end-to-end testing and custom Node.js verification scripts.

The repository contains:

- A four-persona Playwright QA suite.
- UI smoke testing.
- API verification.
- Backend scenario verification.
- Ambulance and hospital matching verification.
- QA report generation.

## Available Commands

### Production Build

```bash
npm run build
```

### Lint

```bash
npm run lint
```

### Run Playwright Tests

```bash
npx playwright test
```

### Run UI Smoke Tests

```bash
node scripts/smoke-ui.mjs
```

### Verify APIs

```bash
node scripts/verify-api.mjs
```

### Verify Backend Scenarios

```bash
node scripts/verify-backend.mjs
```

### Verify Dispatch Matching

```bash
node scripts/verify-dispatch-matching.mjs
```

### Regenerate Hospital Data

```bash
node scripts/seed-hospitals.mjs
```

### Generate QA Report

```bash
node scripts/generate-qa-report.mjs
```

The generated QA report is intended to document the results of the project's verification process. Test results should be interpreted within the scope of the scenarios and environments covered.

---

# PART 9 – LIMITATIONS AND FUTURE SCOPE

## Current Prototype Limitations

- The ambulance fleet represents simulated units and is not connected to live 108 vehicles.
- Hospital records and availability information are configured demo data, not guaranteed live hospital-system feeds.
- AI-assisted triage is preliminary decision support and is not a medical diagnosis.
- Actual emergency dispatch requires authorised human operation and integration with official emergency services.
- Real-world deployment requires clinical validation, operational testing, privacy safeguards and infrastructure integration.
- Network availability and third-party API access can affect some application features.

## Future Scope

1. Integration with authorised emergency-response systems.
2. Collaboration with hospitals for verified emergency-room and ICU availability.
3. Field testing with ambulance operators and emergency-response personnel.
4. Improved offline reporting and reliable low-connectivity communication.
5. Expanded support for additional Indian languages.
6. Integration with vehicle crash-detection systems.
7. Enhanced analytics for emergency-response performance evaluation.
8. Security, privacy and clinical validation for production deployment.

---

# DISCLAIMER

JeevanVoice is a hackathon Proof of Concept developed to demonstrate multilingual emergency reporting, AI-assisted triage and ambulance-response coordination.

It is not an official 108 service, does not replace emergency medical professionals and must not be relied upon as a substitute for contacting authorised emergency services.

All ambulance fleet assignments and hospital availability representations within the prototype should be treated as simulated or configured demonstration data unless independently verified.

---

# PROJECT INFORMATION

**Project:** JeevanVoice – Cognu Medical AI & Emergency Response Coordination

**Hackathon Theme:** Theme 3 – Emergency Care That Saves Crash Victims

**Team:** Sustainers

**GitHub:** https://github.com/MohamadNazim/JeevanVoice

**Live Prototype:** https://jeevanvoice.vercel.app/live

**Built with:** Next.js · React · TypeScript · Gemini · Supabase · Leaflet · OpenStreetMap

**Goal:** To improve emergency communication and support better-coordinated post-crash response.

*Every second counts. Every voice is heard.*
