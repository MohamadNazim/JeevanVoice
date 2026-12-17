import { Incident } from "@/types/incident";
import { getSupabaseClient } from "@/lib/supabase";
import {
  addFallbackIncident,
  getFallbackIncidents,
  updateFallbackIncident,
} from "@/lib/fallbackStore";

export async function listActiveIncidents(): Promise<{
  incidents: Incident[];
  storage: "supabase" | "memory_fallback";
}> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("incidents")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);

      if (!error && data) {
        return { incidents: data as Incident[], storage: "supabase" };
      }
    } catch {
      // fall back to memory
    }
  }
  return { incidents: getFallbackIncidents(), storage: "memory_fallback" };
}

export async function getIncidentById(id: string): Promise<Incident | null> {
  const { incidents } = await listActiveIncidents();
  return incidents.find((i) => i.id === id) ?? null;
}

export async function saveNewIncident(
  incident: Incident
): Promise<{ incident: Incident; storage: "supabase" | "memory_fallback" }> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("incidents")
        .insert(incident)
        .select()
        .single();

      if (!error && data) {
        return { incident: data as Incident, storage: "supabase" };
      }
    } catch {
      // fall back to memory
    }
  }
  addFallbackIncident(incident);
  return { incident, storage: "memory_fallback" };
}

export async function patchIncident(
  id: string,
  patch: Partial<Incident>
): Promise<{ incident: Incident | null; storage: "supabase" | "memory_fallback" }> {
  const supabase = getSupabaseClient();
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("incidents")
        .update(patch)
        .eq("id", id)
        .select()
        .single();

      if (!error && data) {
        return { incident: data as Incident, storage: "supabase" };
      }
    } catch {
      // fall back to memory
    }
  }
  const updated = updateFallbackIncident(id, patch);
  return { incident: updated, storage: "memory_fallback" };
}

export async function getUsedAmbulanceUnitIds(): Promise<Set<string>> {
  const { incidents } = await listActiveIncidents();
  const used = new Set<string>();
  for (const inc of incidents) {
    if (inc.status !== "RESOLVED" && inc.ambulance_unit_id) {
      used.add(inc.ambulance_unit_id);
    }
  }
  return used;
}
