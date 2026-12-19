export type LanguageCode = "ta" | "en" | "hi";
export type Modality = "voice" | "text";
export type Severity = "RED" | "AMBER" | "GREEN" | "NONE";
export type IncidentStatus =
  | "REPORTED"
  | "NEW"
  | "DISPATCHED"
  | "EN_ROUTE"
  | "RESOLVED";

export type AmbulanceTier = "ALS" | "BLS";
export type TtsStatus = "ok" | "cached" | "rate_limited" | "failed";
export type ErStatus = "AVAILABLE" | "LIMITED" | "DIVERT";
export type DriverStatus =
  | "STANDBY"
  | "DISPATCHED"
  | "EN_ROUTE"
  | "ARRIVED_ON_SCENE"
  | "ACCEPTED"
  | "ARRIVED_SCENE"
  | "TRANSPORTING"
  | "HANDOVER_COMPLETE";

export interface UnitTimelineEntry {
  status: DriverStatus;
  timestamp: string;
  note: string;
}

export interface UnitStatusTimestamps {
  dispatched_at?: string;
  en_route_at?: string;
  arrived_at?: string;
  transporting_at?: string;
  handover_at?: string;
  updated_at: string;
}

export type CapabilityTag =
  | "trauma_l1"
  | "neurosurgery"
  | "ct_24x7"
  | "icu"
  | "blood_bank"
  | "emergency_ot"
  | "orthopaedics"
  | "spine"
  | "cardiology"
  | "burns"
  | "pediatrics_picu"
  | "general_er";

export type CapabilitySource =
  | "verified_taei"
  | "verified_registry"
  | "unverified_osm";

export interface HospitalRecord {
  id: string;
  name: string;
  shortName: string;
  district: string;
  zone: string;
  lat: number;
  lng: number;
  capabilities: CapabilityTag[];
  capability_source: CapabilitySource;
  capability_verified: boolean;
  er_status: ErStatus;
  icu_beds_available: number;
  specialists_on_call: string[];
  ambulance_bay_available: boolean;
  phone?: string;
}

export interface MatchedHospital extends HospitalRecord {
  distance_km: number;
  eta_minutes: number;
  coverage_score: number;
  total_score: number;
}

export interface AmbulanceUnit {
  unit_id: string;
  base_name: string;
  district: string;
  latitude: number;
  longitude: number;
  tier: AmbulanceTier;
  equipment: string[];
  status: "AVAILABLE" | "DISPATCHED" | "EN_ROUTE";
  assigned_incident_id: string | null;
}

export interface AmbulanceAuditEntry {
  unit_id: string;
  base_name: string;
  tier: AmbulanceTier;
  distance_km: number;
  eta_mins: number;
  decision: "SELECTED" | "SKIPPED";
  reason: string;
}

export interface HospitalAuditEntry {
  hospital_id: string;
  hospital_name: string;
  distance_km: number;
  eta_mins: number;
  capability_source: CapabilitySource;
  er_status: ErStatus;
  decision: "SELECTED" | "SKIPPED";
  reason: string;
}

export interface AssignedAmbulanceInfo {
  unit_id: string;
  base_name: string;
  district: string;
  latitude: number;
  longitude: number;
  tier: AmbulanceTier;
  pickup_distance_km: number;
  pickup_eta_mins: number;
  assigned_hospital_id?: string | null;
  assigned_hospital_name?: string | null;
  assigned_hospital_lat?: number | null;
  assigned_hospital_lng?: number | null;
  transfer_distance_km?: number | null;
  transfer_eta_mins?: number | null;
  driver_status?: DriverStatus;
  transmitted_at?: string | null;
  status_timestamps?: UnitStatusTimestamps;
  unit_timeline?: UnitTimelineEntry[];
}

export interface HospitalMatchResult {
  recommended_hospital: MatchedHospital | null;
  stabilization_hospital: MatchedHospital | null;
  target_hospitals?: MatchedHospital[];
  hospital_match_reason: string;
  partial_capability_match?: boolean;
  required_capabilities: CapabilityTag[];
  ambulance_tier: AmbulanceTier;
  ambulance_unit_id: string | null;
  assigned_ambulance: AssignedAmbulanceInfo | null;
  assigned_units?: AssignedAmbulanceInfo[];
  required_ambulances?: number;
  is_mci?: boolean;
  ambulance_audit: AmbulanceAuditEntry[];
  hospital_audit: HospitalAuditEntry[];
  dispatch_mode: "simulated_108_unit";
}

export type TurnIntent =
  | "GREETING_OR_UNCLEAR"
  | "NEW_PRIMARY_INCIDENT"
  | "NEW_DISTINCT_INCIDENT"
  | "UPDATE_CURRENT_INCIDENT"
  | "FOLLOWUP_QUESTION"
  | "STATUS_CHECK"
  | "STEP_CONFIRMATION";

export type CallStage =
  | "GREETING"
  | "GATHERING_DETAILS"
  | "DISPATCHED_COACHING"
  | "HOLDING_LINE";

export interface ClinicalFlags {
  unconscious: boolean;
  breathing_issue: boolean;
  severe_bleeding: boolean;
  head_injury: boolean;
  spine_risk: boolean;
  chest_trauma: boolean;
  burns: boolean;
  helmet_present: boolean;
  pediatric: boolean;
}

export interface ClinicalEngineOutput {
  turn_intent: TurnIntent;
  needs_clarification?: boolean;
  should_dispatch?: boolean;
  severity: Severity;
  victim_count: number;
  critical_victim_count?: number;
  accident_signature: string;
  injuries: string[];
  clinical_flags: ClinicalFlags;
  mentioned_location: string | null;
  cautions: string[];
  first_aid_steps: string[];
  guidance_steps: string[];
  next_checkin_prompt?: string;
  new_advice_keys: string[];
  spoken_response: string;
  triage_source?: "gemini" | "deterministic_fallback";
}

export interface WitnessReport {
  caller_session_id: string;
  timestamp: string;
  summary: string;
  victim_count: number;
}

export interface Incident {
  id: string;
  created_at: string;
  caller_session_id?: string;
  parent_incident_id?: string | null;
  incident_label?: string;
  transcript: string;
  language: LanguageCode;
  modality: Modality;
  latitude: number | null;
  longitude: number | null;
  accuracy?: number | null;
  is_manual_pin?: boolean;
  location_name: string | null;
  needs_location_confirmation?: boolean;
  severity: Severity;
  victim_count: number;
  critical_victim_count?: number;
  required_ambulances?: number;
  is_mci?: boolean;
  accident_signature?: string;
  injuries: string[];
  clinical_flags?: ClinicalFlags;
  als_required: boolean;
  ambulance_tier?: AmbulanceTier;
  ambulance_unit_id?: string | null;
  assigned_ambulance?: AssignedAmbulanceInfo | null;
  assigned_units?: AssignedAmbulanceInfo[];
  ambulance_audit?: AmbulanceAuditEntry[];
  hospital_audit?: HospitalAuditEntry[];
  partial_capability_match?: boolean;
  dispatch_mode?: "simulated_108_unit";
  required_capabilities?: CapabilityTag[];
  cautions: string[];
  first_aid_steps: string[];
  guidance_steps?: string[];
  already_advised?: string[];
  spoken_response: string;
  nearest_hospital: string | null;
  hospital_lat: number | null;
  hospital_lng: number | null;
  eta_minutes: number | null;
  recommended_hospital?: MatchedHospital | null;
  stabilization_hospital?: MatchedHospital | null;
  target_hospitals?: MatchedHospital[];
  hospital_match_reason?: string;
  reporter_count?: number;
  witness_reports?: WitnessReport[];
  escalation_notes?: string[];
  status: IncidentStatus;
  status_summary?: string;
  unit_audit_log?: string[];
  driver_status?: DriverStatus;
  driver_brief_text?: string | null;
  dispatched_at?: string | null;
  triage_latency_ms?: number;
}

export interface VoiceTurnRequest {
  caller_session_id?: string;
  active_incident_id?: string | null;
  transcript: string;
  language: LanguageCode;
  modality: Modality;
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
  is_manual_pin?: boolean;
  location_name?: string | null;
  recent_turns?: { role: "caller" | "assistant"; text: string }[];
  conversation_history?: { role: "assistant" | "user"; text: string }[];
  call_stage?: CallStage;
  gathering_turns?: number;
  current_step_index?: number;
  last_ai_utterance?: string;
}

export interface TriageRequest {
  transcript: string;
  language: LanguageCode;
  modality: Modality;
  latitude?: number | null;
  longitude?: number | null;
  location_name?: string | null;
  caller_session_id?: string;
}

export interface FollowupRequest {
  incidentId?: string;
  question: string;
  language: LanguageCode;
  modality: Modality;
  context?: string;
  caller_session_id?: string;
}

export type TraumaHospital = HospitalRecord;
