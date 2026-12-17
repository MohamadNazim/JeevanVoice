export type LanguageCode = "ta" | "en" | "hi";
export type Modality = "voice" | "text";
export type Severity = "RED" | "AMBER" | "GREEN";
export type IncidentStatus = "NEW" | "DISPATCHED" | "RESOLVED";

export interface TraumaHospital {
  id: string;
  name: string;
  shortName: string;
  lat: number;
  lng: number;
  traumaLevel: string;
  phone: string;
}

export interface Incident {
  id: string;
  created_at: string;
  transcript: string;
  language: LanguageCode;
  modality: Modality;
  latitude: number | null;
  longitude: number | null;
  location_name: string | null;
  severity: Severity;
  victim_count: number;
  injuries: string[];
  als_required: boolean;
  cautions: string[];
  first_aid_steps: string[];
  spoken_response: string;
  nearest_hospital: string | null;
  hospital_lat: number | null;
  hospital_lng: number | null;
  eta_minutes: number | null;
  status: IncidentStatus;
  triage_latency_ms?: number;
}

export interface TriageRequest {
  transcript: string;
  language: LanguageCode;
  modality: Modality;
  latitude?: number | null;
  longitude?: number | null;
  location_name?: string | null;
}

export interface GeminiTriageResult {
  severity: Severity;
  victim_count: number;
  injuries: string[];
  als_required: boolean;
  cautions: string[];
  first_aid_steps: string[];
  spoken_response: string;
}

export interface FollowupRequest {
  incidentId?: string;
  question: string;
  language: LanguageCode;
  modality: Modality;
  context?: string;
}
