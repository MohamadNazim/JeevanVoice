import { NextRequest, NextResponse } from "next/server";
import { FollowupRequest } from "@/types/incident";
import { POST as voiceTurnPost } from "@/app/api/voice-turn/route";

export async function POST(req: NextRequest) {
  let body: Partial<FollowupRequest>;
  try {
    body = (await req.json()) as Partial<FollowupRequest>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body", code: "BAD_JSON", stage: "parse_request" },
      { status: 400 }
    );
  }

  const forwarded = new NextRequest(req.url, {
    method: "POST",
    headers: req.headers,
    body: JSON.stringify({
      caller_session_id: body.caller_session_id,
      active_incident_id: body.incidentId ?? null,
      transcript: body.question ?? "",
      language: body.language ?? "en",
      modality: body.modality ?? "voice",
    }),
  });

  return voiceTurnPost(forwarded);
}
