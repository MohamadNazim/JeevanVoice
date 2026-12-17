import { NextRequest } from "next/server";
import { POST as voiceTurnPost } from "@/app/api/voice-turn/route";

export async function POST(req: NextRequest) {
  return voiceTurnPost(req);
}
