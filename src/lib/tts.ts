import { LanguageCode, TtsStatus } from "@/types/incident";

const TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"] as const;
const TTS_TIMEOUT_MS = 8000;
const MAX_CACHE_SIZE = 50;
const COOLDOWN_MS = 60_000;

// In-memory LRU cache (Map preserves insertion order; delete+set refreshes recency)
const ttsCache = new Map<string, Buffer>();
let ttsCooldownUntil = 0;

export interface TtsResult {
  buffer: Buffer | null;
  status: TtsStatus;
}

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

export function normalizeForSpeech(
  raw: string,
  language: LanguageCode
): string {
  let text = raw
    .replace(/[*_`~#•]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}]/gu, "")
    .replace(/^(Voice|Response|Reply|Tamil|Hindi|English)\s*:\s*/i, "")
    .replace(/\b\d{1,2}\.\d{3,}\s*,\s*\d{1,2}\.\d{3,}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (language === "en") {
    text = text
      .replace(/\bALS\b/g, "Advanced Life Support")
      .replace(/\bBLS\b/g, "Basic Life Support");
  }

  return text;
}

function getCachedWav(key: string): Buffer | null {
  const hit = ttsCache.get(key);
  if (!hit) return null;
  ttsCache.delete(key);
  ttsCache.set(key, hit);
  return hit;
}

function setCachedWav(key: string, buf: Buffer): void {
  if (ttsCache.has(key)) {
    ttsCache.delete(key);
  } else if (ttsCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey !== undefined) {
      ttsCache.delete(oldestKey);
    }
  }
  ttsCache.set(key, buf);
}

export async function synthesizeSpeechWithStatus(
  text: string,
  language: LanguageCode
): Promise<TtsResult> {
  const cleanText = normalizeForSpeech(text, language);
  if (!cleanText) return { buffer: null, status: "failed" };

  const cacheKey = `${language}:${cleanText}`;
  const cached = getCachedWav(cacheKey);
  if (cached) {
    console.info(
      JSON.stringify({
        tag: "TTS",
        model: "lru-cache",
        lang: language,
        chars: cleanText.length,
        latencyMs: 0,
        bytes: cached.length,
        isRiff: true,
      })
    );
    return { buffer: cached, status: "cached" };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) {
    console.error("[TTS] GEMINI_API_KEY is not configured.");
    return { buffer: null, status: "failed" };
  }

  if (Date.now() < ttsCooldownUntil) {
    return { buffer: null, status: "rate_limited" };
  }

  let rateLimitedCount = 0;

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
                      "warm, calm, empathetic, steady 108 emergency dispatcher",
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
        if (res.status === 429) {
          rateLimitedCount += 1;
        }
        const errBody = await res.text().catch(() => "");
        console.error(
          `[TTS] ${model} HTTP ${res.status} (${latencyMs}ms): ${errBody.slice(0, 260)}`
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
      const isRiff =
        rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString("ascii") === "RIFF";

      const wavBuf = isRiff
        ? rawBuf
        : createWavBufferFromPcm(rawBuf, 24000, 1, 16);

      setCachedWav(cacheKey, wavBuf);

      console.info(
        JSON.stringify({
          tag: "TTS",
          model,
          lang: language,
          chars: cleanText.length,
          latencyMs,
          bytes: wavBuf.length,
          isRiff,
        })
      );
      return { buffer: wavBuf, status: "ok" };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      console.error(`[TTS] ${model} failed (${latencyMs}ms):`, err);
    } finally {
      clearTimeout(timer);
    }
  }

  if (rateLimitedCount >= TTS_MODELS.length) {
    ttsCooldownUntil = Date.now() + COOLDOWN_MS;
    console.warn("[TTS] Both TTS models returned 429 — entering 60s cooldown.");
  }

  return { buffer: null, status: rateLimitedCount > 0 ? "rate_limited" : "failed" };
}

export async function synthesizeSpeechWav(
  text: string,
  language: LanguageCode
): Promise<Buffer | null> {
  const res = await synthesizeSpeechWithStatus(text, language);
  return res.buffer;
}
