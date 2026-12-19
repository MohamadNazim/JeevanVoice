import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { LanguageCode, TtsStatus } from "@/types/incident";

const EDGE_TIMEOUT_MS = 4500;
const MAX_CACHE_SIZE = 50;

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

  // 1. Primary: Edge Neural TTS (zero Gemini quota, fast Indian pronunciation)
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
    tts_status: "failed",
  };
}
