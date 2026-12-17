import { NextRequest, NextResponse } from "next/server";
import { LanguageCode } from "@/types/incident";
import { synthesizeSpeechWav } from "@/lib/tts";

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

    const wavBuffer = await synthesizeSpeechWav(text, language);
    if (!wavBuffer) {
      return NextResponse.json(
        { error: "Failed to synthesize speech with Gemini TTS." },
        { status: 502 }
      );
    }

    return new NextResponse(new Uint8Array(wavBuffer), {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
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
