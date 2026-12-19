import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { LanguageCode, TtsStatus } from "@/types/incident";

const EDGE_TIMEOUT_MS = 3000;
const GOOGLE_TTS_TIMEOUT_MS = 2500;
const MAX_CACHE_SIZE = 50;

export type TtsMimeType = "audio/wav" | "audio/mpeg";
export type TtsProvider = "gemini" | "edge_neural" | "google_tts";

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
    .replace(/[*_`~#•<>[\]{}]/g, "")
    .replace(/[—–]/g, ", ")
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

function splitIntoTtsChunks(text: string, maxLen = 180): string[] {
  const sentences = text
    .split(/(?<=[.!?।,])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";

  for (const s of sentences) {
    if (s.length <= maxLen) {
      if (!current) {
        current = s;
      } else if (current.length + 1 + s.length <= maxLen) {
        current = `${current} ${s}`;
      } else {
        chunks.push(current);
        current = s;
      }
    } else {
      if (current) {
        chunks.push(current);
        current = "";
      }
      const words = s.split(/\s+/);
      let part = "";
      for (const w of words) {
        if (!part) {
          part = w.slice(0, maxLen);
        } else if (part.length + 1 + w.length <= maxLen) {
          part = `${part} ${w}`;
        } else {
          chunks.push(part);
          part = w.slice(0, maxLen);
        }
      }
      if (part) chunks.push(part);
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [text.slice(0, maxLen)];
}

export async function synthesizeWithGoogleTts(
  cleanText: string,
  language: LanguageCode
): Promise<TtsCacheEntry | null> {
  const startedAt = Date.now();
  const chunks = splitIntoTtsChunks(cleanText, 180);
  const buffers: Buffer[] = [];

  try {
    for (const chunk of chunks) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GOOGLE_TTS_TIMEOUT_MS);
      try {
        const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${language}&q=${encodeURIComponent(
          chunk
        )}`;
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
            Referer: "https://translate.google.com/",
          },
        });
        clearTimeout(timer);
        if (!res.ok) {
          throw new Error(`Google TTS HTTP ${res.status}`);
        }
        const ab = await res.arrayBuffer();
        if (ab.byteLength === 0) {
          throw new Error("Google TTS returned empty chunk");
        }
        buffers.push(Buffer.from(ab));
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    }

    const combined = Buffer.concat(buffers);
    if (combined.length === 0) return null;

    const latencyMs = Date.now() - startedAt;
    console.info(
      JSON.stringify({
        tag: "TTS",
        provider: "google_tts",
        lang: language,
        chunks: chunks.length,
        chars: cleanText.length,
        latencyMs,
        bytes: combined.length,
      })
    );

    return {
      audioBase64: combined.toString("base64"),
      mimeType: "audio/mpeg",
      provider: "google_tts",
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    console.error(`[TTS] Google TTS (${language}) failed (${latencyMs}ms):`, err);
    return null;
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

  // 1. Primary: Edge Neural TTS (3,000ms strict timeout)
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

  // 2. Secondary: Guaranteed real Tamil/Hindi/English Google Translate TTS backup
  const gtts = await synthesizeWithGoogleTts(cleanText, language);
  if (gtts) {
    setCachedTts(cacheKey, gtts);
    return {
      audioBase64: gtts.audioBase64,
      mimeType: gtts.mimeType,
      provider: gtts.provider,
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
