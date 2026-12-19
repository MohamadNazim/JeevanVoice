import { NextRequest, NextResponse } from "next/server";
import { LanguageCode } from "@/types/incident";
import { synthesizeSpeechCascade } from "@/lib/tts";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      text?: string;
      language?: LanguageCode;
    };
    const text = (body.text ?? "").trim();
    const language: LanguageCode =
      body.language === "ta" || body.language === "hi" ? body.language : "en";

    if (!text) {
      return NextResponse.json({ error: "Text is required." }, { status: 400 });
    }

    const result = await synthesizeSpeechCascade(text, language);
    if (!result.audioBase64 || !result.mimeType) {
      return NextResponse.json(
        {
          error: "Failed to synthesize speech.",
          tts_status: result.tts_status,
        },
        { status: 502 }
      );
    }

    const buf = Buffer.from(result.audioBase64, "base64");
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": result.mimeType,
        "X-TTS-Provider": result.provider ?? "unknown",
        "X-Voice-Provider": result.provider ?? "unknown",
        "X-Voice-Name": result.voiceName ?? "unknown",
        "X-TTS-Status": result.tts_status,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[/api/tts] Unexpected route error:", err);
    return NextResponse.json(
      { error: "Failed to synthesize speech." },
      { status: 500 }
    );
  }
}
