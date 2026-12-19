import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { LanguageCode, TtsStatus } from "@/types/incident";

const TTS_MODELS = ["gemini-3.8-flash-lite-tts"] as const;
const TTS_TIMEOUT_MS = 2500;
const EDGE_TIMEOUT_MS = 4000;
const MAX_CACHE_SIZE = 100;
const COOLDOWN_MS = 60_000;

export type TtsMimeType = "audio/wav" | "audio/mpeg";
export type TtsProvider = "gemini" | "edge_neural";

export interface TtsCacheEntry {
  audioBase64: string;
  mimeType: TtsMimeType;
  provider: TtsProvider;
}

export interface TtsSynthesisResult {
  audioBase64: string | null;
  mimeType: TtsMimeType | null;
  provider: TtsProvider | null;
  tts_status: TtsStatus;
}

const EDGE_VOICES: Record<LanguageCode, string> = {
  ta: "ta-IN-PallaviNeural",
  hi: "hi-IN-SwaraNeural",
  en: "en-IN-NeerjaNeural",
};

// In-memory LRU cache (Map preserves insertion order; delete+set refreshes recency)
const ttsCache = new Map<string, TtsCacheEntry>();
let ttsCooldownUntil = 0;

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

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function getCachedTts(key: string): TtsCacheEntry | null {
  const hit = ttsCache.get(key);
  if (!hit) return null;
  ttsCache.delete(key);
  ttsCache.set(key, hit);
  return hit;
}

function setCachedTts(key: string, entry: TtsCacheEntry): void {
  if (ttsCache.has(key)) {
    ttsCache.delete(key);
  } else if (ttsCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey !== undefined) {
      ttsCache.delete(oldestKey);
    }
  }
  ttsCache.set(key, entry);
}

async function synthesizeWithGemini(
  cleanText: string,
  language: LanguageCode
): Promise<{ entry: TtsCacheEntry | null; rateLimited: boolean }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.includes("your_gemini_api_key")) {
    return { entry: null, rateLimited: false };
  }

  if (Date.now() < ttsCooldownUntil) {
    return { entry: null, rateLimited: true };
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
        if (res.status === 429 || res.status === 503) {
          rateLimitedCount += 1;
        }
        const errBody = await res.text().catch(() => "");
        console.error(
          `[TTS] ${model} HTTP ${res.status} (${latencyMs}ms): ${errBody.slice(0, 220)}`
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
        continue;
      }

      const rawBuf = Buffer.from(audioPart.inlineData.data, "base64");
      const isRiff =
        rawBuf.length >= 4 && rawBuf.subarray(0, 4).toString("ascii") === "RIFF";
      const wavBuf = isRiff
        ? rawBuf
        : createWavBufferFromPcm(rawBuf, 24000, 1, 16);

      console.info(
        JSON.stringify({
          tag: "TTS",
          provider: "gemini",
          model,
          lang: language,
          chars: cleanText.length,
          latencyMs,
          bytes: wavBuf.length,
          isRiff,
        })
      );

      return {
        entry: {
          audioBase64: wavBuf.toString("base64"),
          mimeType: "audio/wav",
          provider: "gemini",
        },
        rateLimited: false,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      if (err instanceof Error && err.name === "AbortError") {
        rateLimitedCount += 1;
      }
      console.error(`[TTS] ${model} failed (${latencyMs}ms):`, err);
    } finally {
      clearTimeout(timer);
    }
  }

  if (rateLimitedCount >= TTS_MODELS.length) {
    ttsCooldownUntil = Date.now() + COOLDOWN_MS;
    console.warn("[TTS] Gemini TTS unavailable/429/timeout — entering 60s cooldown, falling back to Edge Neural.");
  }

  return { entry: null, rateLimited: rateLimitedCount > 0 };
}

export async function synthesizeWithEdgeNeural(
  cleanText: string,
  language: LanguageCode
): Promise<TtsCacheEntry | null> {
  const startedAt = Date.now();
  const voice = EDGE_VOICES[language] ?? EDGE_VOICES.en;
  const escaped = escapeXml(cleanText);
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: EDGE_TIMEOUT_MS,
    synthesisTimeoutMs: EDGE_TIMEOUT_MS,
  });

  try {
    await tts.setMetadata(
      voice,
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
    );

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("Edge Neural synthesis timed out"));
      }, EDGE_TIMEOUT_MS);

      const { audioStream } = tts.toStream(escaped, { rate: "-4%" });
      const chunks: Buffer[] = [];

      audioStream.on("data", (chunk: Buffer) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      audioStream.on("end", () => {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks));
      });
      audioStream.on("error", (err: Error) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    if (buffer.length === 0) {
      throw new Error("Edge Neural returned empty audio buffer");
    }

    const latencyMs = Date.now() - startedAt;
    console.info(
      JSON.stringify({
        tag: "TTS",
        provider: "edge_neural",
        voice,
        lang: language,
        chars: cleanText.length,
        latencyMs,
        bytes: buffer.length,
      })
    );

    return {
      audioBase64: buffer.toString("base64"),
      mimeType: "audio/mpeg",
      provider: "edge_neural",
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    console.error(`[TTS] Edge Neural (${voice}) failed (${latencyMs}ms):`, err);
    return null;
  } finally {
    try {
      tts.close();
    } catch {
      // ignore close error
    }
  }
}

export async function synthesizeSpeechCascade(
  text: string,
  language: LanguageCode
): Promise<TtsSynthesisResult> {
  const cleanText = normalizeForSpeech(text, language);
  if (!cleanText) {
    return {
      audioBase64: null,
      mimeType: null,
      provider: null,
      tts_status: "failed",
    };
  }

  const cacheKey = `${language}:${cleanText}`;
  const cached = getCachedTts(cacheKey);
  if (cached) {
    console.info(
      JSON.stringify({
        tag: "TTS",
        provider: cached.provider,
        model: "lru-cache",
        lang: language,
        chars: cleanText.length,
        latencyMs: 0,
      })
    );
    return {
      audioBase64: cached.audioBase64,
      mimeType: cached.mimeType,
      provider: cached.provider,
      tts_status: "cached",
    };
  }

  // 1. Try Gemini 3.8 TTS (unless in 429 cooldown)
  const gem = await synthesizeWithGemini(cleanText, language);
  if (gem.entry) {
    setCachedTts(cacheKey, gem.entry);
    return {
      audioBase64: gem.entry.audioBase64,
      mimeType: gem.entry.mimeType,
      provider: gem.entry.provider,
      tts_status: "ok",
    };
  }

  // 2. Immediate automatic failover to Edge Neural TTS
  const edge = await synthesizeWithEdgeNeural(cleanText, language);
  if (edge) {
    setCachedTts(cacheKey, edge);
    return {
      audioBase64: edge.audioBase64,
      mimeType: edge.mimeType,
      provider: edge.provider,
      tts_status: "ok",
    };
  }

  return {
    audioBase64: null,
    mimeType: null,
    provider: null,
    tts_status: gem.rateLimited ? "rate_limited" : "failed",
  };
}
