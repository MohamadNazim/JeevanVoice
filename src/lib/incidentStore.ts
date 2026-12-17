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
  // Always keep memory fallback in sync so optional fields (driver_status, etc.) survive even if Supabase lacks columns
  const memUpdated = updateFallbackIncident(id, patch);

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
        return { incident: { ...(data as Incident), ...patch }, storage: "supabase" };
      }

      if (error) {
        const {
          driver_status: _ds,
          driver_brief_text: _db,
          dispatched_at: _da,
          location_name: _ln,
          ...corePatch
        } = patch;
        const retry = await supabase
          .from("incidents")
          .update(corePatch)
          .eq("id", id)
          .select()
          .single();
        if (!retry.error && retry.data) {
          return {
            incident: { ...(retry.data as Incident), ...patch },
            storage: "supabase",
          };
        }
      }
    } catch {
      // fall back to memory
    }
  }
  return { incident: memUpdated, storage: "memory_fallback" };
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
