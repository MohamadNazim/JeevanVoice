import { LanguageCode } from "@/types/incident";

const TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"] as const;
const TTS_TIMEOUT_MS = 8000;

export function createWavBufferFromPcm(
  pcmData: Buffer,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Buffer {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmData.length;
  const header = Buffer.alloc(44);

  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmData]);
}

function sanitizeSpokenText(raw: string): string {
  return raw
    .replace(/[*_`~#]/g, "")
    .replace(/^(Voice|Response|Reply|Tamil|Hindi|English)\s*:\s*/i, "")
    .trim();
}

export async function synthesizeSpeechWav(
  text: string,
  _language: LanguageCode
): Promise<Buffer | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) {
    console.error("[TTS] GEMINI_API_KEY is not configured.");
    return null;
  }

  const cleanText = sanitizeSpokenText(text);
  if (!cleanText) return null;

  for (const model of TTS_MODELS) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: cleanText,
                  speech_metadata: {
                    style:
                      "calm, warm, steady, reassuring emergency responder",
                  },
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: "Kore",
                },
              },
            },
          },
        }),
      });

      const latencyMs = Date.now() - startedAt;

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        console.error(
          `[TTS] ${model} HTTP ${res.status} (${latencyMs}ms): ${errBody.slice(0, 300)}`
        );
        continue;
      }

      const json = (await res.json()) as {
        candidates?: {
          content?: {
            parts?: {
              inlineData?: { data?: string; mimeType?: string };
            }[];
          };
        }[];
      };

      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const audioPart = parts.find((p) => p.inlineData?.data);
      if (!audioPart?.inlineData?.data) {
        console.error(
          `[TTS] ${model} HTTP ${res.status} (${latencyMs}ms): missing inlineData`
        );
        continue;
      }

      const rawBuf = Buffer.from(audioPart.inlineData.data, "base64");
      const isAlreadyRiff =
        rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString("ascii") === "RIFF";

      const wavBuf = isAlreadyRiff
        ? rawBuf
        : createWavBufferFromPcm(rawBuf, 24000, 1, 16);

      console.info(
        `[TTS] ${model} HTTP ${res.status} in ${latencyMs}ms · ${wavBuf.length} bytes (RIFF=${isAlreadyRiff})`
      );
      return wavBuf;
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      console.error(`[TTS] ${model} failed (${latencyMs}ms):`, err);
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}
