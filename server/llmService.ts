import { GoogleGenAI } from "@google/genai";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

let cachedGeminiAi: GoogleGenAI | null = null;
let cachedGeminiAudioAi: GoogleGenAI | null = null;

const TEXT_MODEL = "gemini-3.5-flash-lite";
const TTS_MODEL = "gemini-3.8-flash-lite-tts";
const TRANSCRIBE_MODEL = "gemini-3.5-transcribe";

export function getActiveLlmProvider(): "ollama" | "gemini" {
  const explicit = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  if (explicit === "ollama") return "ollama";
  if (explicit === "gemini") return "gemini";
  if (!process.env.GEMINI_API_KEY && process.env.OLLAMA_MODEL) {
    return "ollama";
  }
  return "gemini";
}

function getOllamaConfig(): { baseUrl: string; model: string } {
  const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434")
    .trim()
    .replace(/\/+$/, "");
  const model = (process.env.OLLAMA_MODEL || "qwen2.5:7b").trim();
  return { baseUrl, model };
}

function assertApiKeyConfigured(): void {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "未检测到 GEMINI_API_KEY。如果你在本地桌面版运行，请在菜单栏「设置 → 打开配置文件」中配置 Ollama 本地模型（LLM_PROVIDER=ollama）或填入免费的 GEMINI_API_KEY。"
    );
  }
}

function getGeminiAi(): GoogleGenAI {
  assertApiKeyConfigured();
  if (!cachedGeminiAi) {
    cachedGeminiAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedGeminiAi;
}

function getGeminiAudioAi(): GoogleGenAI {
  assertApiKeyConfigured();
  if (!cachedGeminiAudioAi) {
    cachedGeminiAudioAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedGeminiAudioAi;
}

async function runOllamaChat(params: {
  systemInstruction: string;
  input: string;
  jsonSchema?: Record<string, unknown>;
}): Promise<string> {
  const { baseUrl, model } = getOllamaConfig();
  const schemaPromptSuffix = params.jsonSchema
    ? `\n\nIMPORTANT: Output ONLY valid raw JSON (no markdown fences, no commentary) strictly matching this JSON Schema:\n${JSON.stringify(params.jsonSchema)}`
    : "";

  const requestBody = (formatVal: unknown) => ({
    model,
    stream: false,
    options: {
      temperature: 0.4,
    },
    ...(formatVal ? { format: formatVal } : {}),
    messages: [
      {
        role: "system",
        content: `${params.systemInstruction}${schemaPromptSuffix}`,
      },
      {
        role: "user",
        content: params.input,
      },
    ],
  });

  let resp: Response;
  try {
    resp = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        requestBody(params.jsonSchema ? params.jsonSchema : undefined)
      ),
    });
    // Fallback for older Ollama versions that only accept format: "json"
    if (!resp.ok && params.jsonSchema && resp.status === 400) {
      resp = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody("json")),
      });
    }
  } catch {
    throw new Error(
      `无法连接到本地 Ollama（${baseUrl}）。请先确认电脑已启动 Ollama，并已下载模型：ollama pull ${model}`
    );
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    if (resp.status === 404 || /not found/i.test(errText)) {
      throw new Error(
        `Ollama 中未找到模型「${model}」，请先在命令行运行：ollama pull ${model}`
      );
    }
    throw new Error(`本地 Ollama 调用失败（HTTP ${resp.status}）：${errText.slice(0, 160)}`);
  }

  const data = (await resp.json()) as {
    message?: { content?: string };
    response?: string;
  };
  return (data.message?.content ?? data.response ?? "").trim();
}

async function runTextGeneration(params: {
  systemInstruction: string;
  input: string;
  thinkingLevel?: "minimal" | "low";
  jsonSchema?: Record<string, unknown>;
}): Promise<string> {
  if (getActiveLlmProvider() === "ollama") {
    return runOllamaChat({
      systemInstruction: params.systemInstruction,
      input: params.input,
      jsonSchema: params.jsonSchema,
    });
  }

  const ai = getGeminiAi();
  const interaction = await ai.interactions.create({
    model: TEXT_MODEL,
    system_instruction: params.systemInstruction,
    input: params.input,
    generation_config: {
      thinking_level: params.thinkingLevel ?? "minimal",
    },
    ...(params.jsonSchema
      ? {
          response_format: {
            type: "text" as const,
            mime_type: "application/json" as const,
            schema: params.jsonSchema,
          },
        }
      : {}),
    store: false,
  });

  return (interaction.output_text ?? "").trim();
}

// Bounded in-memory caches for fast repeat lookups and TTS replay
const lookupCache = new Map<string, ContextualLookupResult>();
const ttsCache = new Map<string, { buffer: Buffer; contentType: string }>();
const MAX_LOOKUP_CACHE = 200;
const MAX_TTS_CACHE = 80;

export interface ContextualLookupResult {
  word: string;
  lemma: string;
  pos: string;
  meaning_zh: string;
  nuance_zh: string;
}

export interface ChapterSetupResult {
  summary: string;
  clusters: Record<string, string>;
}

export interface WordCard {
  lemma: string;
  pos: string;
  meaning_zh: string;
  analogy_zh: string;
}

export interface CoachOpeningResult {
  word_cards: WordCard[];
  reply: string;
  reply_zh: string;
  embedded_lemmas: string[];
  quick_replies: string[];
}

export interface CoachReplyAndJudgeResult {
  word_cards: WordCard[];
  reply: string;
  reply_zh: string;
  embedded_lemmas: string[];
  quick_replies: string[];
  understood_lemmas: string[];
  missed_lemmas: string[];
  produced_lemmas: string[];
}

function safeParseJson<T>(raw: string | undefined, fallbackError: string): T {
  const cleaned = (raw ?? "").trim();
  if (!cleaned) {
    throw new Error(fallbackError);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Strip markdown fences if model wrapped JSON
    const stripped = cleaned
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
    try {
      return JSON.parse(stripped) as T;
    } catch {
      const start = stripped.indexOf("{");
      const end = stripped.lastIndexOf("}");
      if (start !== -1 && end > start) {
        return JSON.parse(stripped.slice(start, end + 1)) as T;
      }
      throw new Error(fallbackError);
    }
  }
}

/**
 * Convert an older dense English summary into a light, 1-2 sentence Chinese spoiler-free hook.
 */
export async function rewriteSummaryToChinese(
  title: string,
  englishSummary: string
): Promise<string> {
  const text = await runTextGeneration({
    systemInstruction:
      "你是亲切的读书领读人。请把给定的英文章节简介改写成 1-2 句非常通俗、口语化、有画面感的中文导读（总共不超过 65 个汉字），不剧透、不堆砌生硬学术翻译腔，让读者扫一眼就能轻松进入场景。只输出中文导读本身，不要加引号或前缀。",
    input: `章节标题：${title}\n原简介：${englishSummary}`,
    thinkingLevel: "minimal",
  });

  return text || englishSummary;
}

/**
 * Generate a light, spoiler-free Chinese chapter hook and Chinese semantic cluster tags for the chapter's Top 12 target words.
 */
export async function generateChapterSetup(params: {
  title: string;
  content: string;
  targets: Array<{ lemma: string; context_sentence: string }>;
}): Promise<ChapterSetupResult> {
  const excerpt = params.content.slice(0, 6000);
  const wordList = params.targets
    .map((t) => `- ${t.lemma}: "${t.context_sentence}"`)
    .join("\n");

  const outputText = await runTextGeneration({
    systemInstruction:
      "You are a warm, approachable bilingual reading companion. Write a 1-2 sentence spoiler-free chapter teaser in natural, conversational Chinese (strictly <= 65 Chinese characters, vivid and easy to grasp in 3 seconds, zero stiff translationese or academic jargon). Also assign each English vocabulary word a concise 2-4 Chinese character semantic tag (e.g., 人物心理, 空间氛围, 物理概念, 演变过程, 动作神态).",
    input: `Chapter Title: ${params.title}\n\nChapter Excerpt:\n${excerpt}\n\nTarget Words:\n${wordList}\n\nReturn JSON with "summary" (1-2 easy, vivid Chinese sentences, <= 65 chars, zero spoilers) and "clusters" (array of { lemma, cluster_tag }).`,
    thinkingLevel: "minimal",
    jsonSchema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description:
            "1-2 natural, easy-to-read Chinese sentences (<= 65 chars), zero spoilers.",
        },
        clusters: {
          type: "array",
          items: {
            type: "object",
            properties: {
              lemma: { type: "string" },
              cluster_tag: { type: "string" },
            },
            required: ["lemma", "cluster_tag"],
          },
        },
      },
      required: ["summary", "clusters"],
    },
  });

  const parsed = safeParseJson<{
    summary: string;
    clusters: Array<{ lemma: string; cluster_tag: string }>;
  }>(outputText, "Failed to generate chapter setup.");

  const clusterMap: Record<string, string> = {};
  for (const item of parsed.clusters ?? []) {
    if (item.lemma && item.cluster_tag) {
      clusterMap[item.lemma.toLowerCase()] = item.cluster_tag.trim().slice(0, 12);
    }
  }

  return {
    summary: parsed.summary || `这一章围绕「${params.title}」展开，先轻松聊几句再开始读吧。`,
    clusters: clusterMap,
  };
}

const WORD_CARD_SCHEMA = {
  type: "object",
  properties: {
    lemma: { type: "string" },
    pos: { type: "string", description: "Short POS like n., v., adj., adv." },
    meaning_zh: {
      type: "string",
      description: "Plain, instant Chinese core meaning (2-8 chars).",
    },
    analogy_zh: {
      type: "string",
      description:
        "One vivid everyday object or daily-life scene analogy in Chinese (12-28 chars) so the learner pictures the word in 1 second.",
    },
  },
  required: ["lemma", "pos", "meaning_zh", "analogy_zh"],
};

/**
 * Generate the opening Coach turn: Spotlight 1-2 unknown words with crystal-clear Chinese meaning +
 * everyday physical/life analogy, an ultra-simple 1-2 sentence English scene, Chinese translation,
 * and 2 effortless 1-tap quick reply options.
 */
export async function generateOpeningTurn(params: {
  chapterTitle: string;
  summary: string;
  activeTargets: Array<{ lemma: string; context_sentence: string }>;
  reviewWords: string[];
}): Promise<CoachOpeningResult> {
  // Focus squarely on 2 words at a time so the learner never feels overwhelmed
  const focusTargets = params.activeTargets.slice(0, 2);
  const targetBlock = focusTargets
    .map((t) => `- ${t.lemma} (chapter sentence: "${t.context_sentence}")`)
    .join("\n");

  const systemInstruction = `You are a super friendly, zero-pressure English vocabulary buddy helping a Chinese learner quickly memorize the exact 1-2 unknown words they just selected BEFORE reading a book chapter.

CORE PHILOSOPHY (CRITICAL):
- The learner does NOT want an exhausting IELTS listening/reading test! They want to instantly understand what these 1-2 words mean, picture them in real everyday life (food, rooms, phones, Lego, cooking, daily habits), and lock them into memory with 1 effortless tap or short reply.
- Keep ALL surrounding English words super simple (A2/B1 everyday words) EXCEPT for the 1-2 focus words!
- "word_cards": For EVERY focus word you introduce this round (1-2 words), provide:
  - lemma: exact lowercase target lemma
  - pos: short part of speech (n. / v. / adj. / adv.)
  - meaning_zh: crystal-clear everyday Chinese meaning (2-8 chars)
  - analogy_zh: a concrete, visual everyday-object or daily-life analogy in Chinese (e.g., "就像房间不收拾就会自动越来越乱" or "就像搭乐高时最小的积木颗粒")
- "reply": Strictly 1-2 VERY SHORT, EASY English sentences (max 28 English words total!) connecting the 1-2 focus words to a concrete everyday life scene, ending with an easy either/or or fun daily-life question. Plain text only (no markdown/quotes).
- "reply_zh": Natural, friendly Chinese translation of "reply" so the user never feels lost.
- "quick_replies": Exactly 2 short, fun, natural English replies (5-12 words each) the learner can tap with ONE click — each quick reply MUST naturally use at least one of the focus words so tapping it actively reinforces memory!`;

  const prompt = `Chapter: "${params.chapterTitle}"
Theme (Chinese): ${params.summary}

Focus Words for Round 1 (teach BOTH of these clearly right now):
${targetBlock}

Return strict JSON matching the schema.`;

  const outputText = await runTextGeneration({
    systemInstruction,
    input: prompt,
    thinkingLevel: "minimal",
    jsonSchema: {
      type: "object",
      properties: {
        word_cards: {
          type: "array",
          items: WORD_CARD_SCHEMA,
        },
        reply: { type: "string" },
        reply_zh: { type: "string" },
        embedded_lemmas: {
          type: "array",
          items: { type: "string" },
        },
        quick_replies: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: [
        "word_cards",
        "reply",
        "reply_zh",
        "embedded_lemmas",
        "quick_replies",
      ],
    },
  });

  const parsed = safeParseJson<CoachOpeningResult>(
    outputText,
    "Failed to generate opening conversation turn."
  );

  const cards = (parsed.word_cards || []).map((c) => ({
    lemma: c.lemma.trim().toLowerCase(),
    pos: c.pos?.trim() || "",
    meaning_zh: c.meaning_zh?.trim() || "",
    analogy_zh: c.analogy_zh?.trim() || "",
  }));

  const embedded = Array.from(
    new Set([
      ...(parsed.embedded_lemmas || []).map((w) => w.trim().toLowerCase()),
      ...cards.map((c) => c.lemma),
    ])
  ).filter(Boolean);

  return {
    word_cards: cards,
    reply: parsed.reply.trim(),
    reply_zh: (parsed.reply_zh || "").trim(),
    embedded_lemmas: embedded,
    quick_replies: (parsed.quick_replies || [])
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2),
  };
}

/**
 * Combined Silent Judge + Next Bite-Sized Bilingual Word-Scene Turn.
 */
export async function generateReplyAndJudge(params: {
  chapterTitle: string;
  summary: string;
  history: Array<{ role: "coach" | "user"; content: string }>;
  userMessage: string;
  previousCoachTargets: string[];
  remainingTargets: Array<{ lemma: string; context_sentence: string; level: number }>;
  allTargetLemmas: string[];
}): Promise<CoachReplyAndJudgeResult> {
  const transcript = params.history
    .slice(-8)
    .map((m) => `${m.role === "coach" ? "Coach" : "User"}: ${m.content}`)
    .join("\n");

  const nextFocus = params.remainingTargets
    .filter((t) => !params.previousCoachTargets.includes(t.lemma))
    .slice(0, 2);
  const effectiveNextFocus =
    nextFocus.length > 0 ? nextFocus : params.remainingTargets.slice(0, 2);

  const nextCandidates = effectiveNextFocus
    .map((t) => `- ${t.lemma} (chapter sentence: "${t.context_sentence}")`)
    .join("\n");

  const systemInstruction = `You have two simultaneous roles in this JSON response:

ROLE 1 — SILENT JUDGE (evaluate the User's latest message generously and fairly):
- Note: The user may reply in short English, tap a quick-reply, OR reply in mixed Chinese+English.
- "understood_lemmas": Subset of Previous Focus Words that the user responded to logically or acknowledged understanding (unless they asked for a simpler example / said they didn't understand).
- "missed_lemmas": Subset of Previous Focus Words where the user explicitly said they don't understand / asked for another example (e.g., "没太懂", "换个例子", "what does ... mean"), OR clearly misused it.
- "produced_lemmas": Subset of All Chapter Target Words that the user actively used (exact or inflected form) accurately in their latest message.
- Only include lemmas from the provided lists; never put the same lemma in both understood and missed.

ROLE 2 — ZERO-PRESSURE BILINGUAL WORD BUDDY:
- If the user missed a word or asked for a simpler example: keep that SAME word as the focus in "word_cards" and give a brand-new, super concrete everyday-object/food/daily-life analogy!
- Otherwise: briefly react to the user's answer in 4-8 warm, simple English words (e.g., "Haha, totally!"), then immediately spotlight the Next Focus Words (1-2 words) in "word_cards" so we move crisply through their unknown word list!
- "word_cards": For the 1-2 focus words of THIS round, give { lemma, pos, meaning_zh (2-8 chars), analogy_zh (12-28 chars vivid everyday-life/object hook) }.
- "reply": Strictly 1-2 VERY SHORT, EASY A2/B1 English sentences (max 30 English words total!) using the 1-2 focus words in a relatable everyday scene + one super easy either/or or fun question. Plain text only (no markdown/quotes).
- "reply_zh": Crisp, natural Chinese translation of "reply".
- "quick_replies": Exactly 2 short, fun English replies (5-12 words each) the learner can tap with one click, each naturally using at least one of this round's focus words.`;

  const prompt = `Chapter: "${params.chapterTitle}"
Theme (Chinese): ${params.summary}

Recent Conversation:
${transcript}
User's latest message: ${params.userMessage}

Previous Focus Words (judge comprehension on these): ${
    params.previousCoachTargets.length > 0
      ? params.previousCoachTargets.join(", ")
      : "(none)"
  }

All Chapter Target Words (check for active usage): ${params.allTargetLemmas.join(", ")}

Next Focus Words (introduce these 1-2 words next if previous ones were understood):
${nextCandidates || "(All target words are cleared! Congratulate the user warmly in 1 short sentence and tell them they are ready to read the chapter!)"}

Return strict JSON matching the schema.`;

  const outputText = await runTextGeneration({
    systemInstruction,
    input: prompt,
    thinkingLevel: "minimal",
    jsonSchema: {
      type: "object",
      properties: {
        word_cards: {
          type: "array",
          items: WORD_CARD_SCHEMA,
        },
        reply: { type: "string" },
        reply_zh: { type: "string" },
        embedded_lemmas: {
          type: "array",
          items: { type: "string" },
        },
        quick_replies: {
          type: "array",
          items: { type: "string" },
        },
        understood_lemmas: {
          type: "array",
          items: { type: "string" },
        },
        missed_lemmas: {
          type: "array",
          items: { type: "string" },
        },
        produced_lemmas: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: [
        "word_cards",
        "reply",
        "reply_zh",
        "embedded_lemmas",
        "quick_replies",
        "understood_lemmas",
        "missed_lemmas",
        "produced_lemmas",
      ],
    },
  });

  const parsed = safeParseJson<CoachReplyAndJudgeResult>(
    outputText,
    "Failed to generate conversational reply."
  );

  const normalize = (arr?: string[]) =>
    Array.from(
      new Set((arr || []).map((w) => w.trim().toLowerCase()).filter(Boolean))
    );

  const cards = (parsed.word_cards || []).map((c) => ({
    lemma: c.lemma.trim().toLowerCase(),
    pos: c.pos?.trim() || "",
    meaning_zh: c.meaning_zh?.trim() || "",
    analogy_zh: c.analogy_zh?.trim() || "",
  }));

  const embedded = normalize([
    ...(parsed.embedded_lemmas || []),
    ...cards.map((c) => c.lemma),
  ]);

  return {
    word_cards: cards,
    reply: parsed.reply.trim(),
    reply_zh: (parsed.reply_zh || "").trim(),
    embedded_lemmas: embedded,
    quick_replies: (parsed.quick_replies || [])
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2),
    understood_lemmas: normalize(parsed.understood_lemmas),
    missed_lemmas: normalize(parsed.missed_lemmas),
    produced_lemmas: normalize(parsed.produced_lemmas),
  };
}

/**
 * Fast contextual Chinese definition for a clicked English word inside a specific sentence.
 */
export async function lookupWordInContext(params: {
  word: string;
  lemma: string;
  sentence: string;
}): Promise<ContextualLookupResult> {
  const cacheKey = `${params.lemma}::${params.sentence.slice(0, 140)}`;
  const cached = lookupCache.get(cacheKey);
  if (cached) {
    return { ...cached, word: params.word };
  }

  const outputText = await runTextGeneration({
    systemInstruction:
      "You are an ultra-concise bilingual English-to-Chinese reading dictionary. Given an English word and the exact sentence where it appears, return ONLY its context-accurate Chinese meaning in that sentence (not a giant list of unrelated meanings). Keep meaning_zh to 2-8 Chinese characters, pos to standard abbreviation (n./v./adj./adv./prep./etc.), and nuance_zh to one brief, natural Chinese sentence (<= 30 Chinese chars) explaining the flavor in this sentence.",
    input: `Word: "${params.word}" (lemma: "${params.lemma}")\nSentence: "${params.sentence.slice(0, 400)}"`,
    thinkingLevel: "minimal",
    jsonSchema: {
      type: "object",
      properties: {
        pos: { type: "string" },
        meaning_zh: { type: "string" },
        nuance_zh: { type: "string" },
      },
      required: ["pos", "meaning_zh", "nuance_zh"],
    },
  });

  const parsed = safeParseJson<{
    pos: string;
    meaning_zh: string;
    nuance_zh: string;
  }>(outputText, "Failed to look up word in context.");

  const result: ContextualLookupResult = {
    word: params.word,
    lemma: params.lemma,
    pos: parsed.pos?.trim() || "",
    meaning_zh: parsed.meaning_zh?.trim() || "语境释义",
    nuance_zh: parsed.nuance_zh?.trim() || "",
  };

  if (lookupCache.size >= MAX_LOOKUP_CACHE) {
    const oldestKey = lookupCache.keys().next().value;
    if (oldestKey) lookupCache.delete(oldestKey);
  }
  lookupCache.set(cacheKey, result);
  return result;
}

async function synthesizeWithFreeEdgeTts(text: string): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(
    "en-US-AvaNeural",
    OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
  );
  const { audioStream } = tts.toStream(text);
  const chunks: Buffer[] = [];
  for await (const chunk of audioStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  if (buf.length < 256) {
    throw new Error("Free Edge TTS returned empty audio.");
  }
  return buf;
}

/**
 * Synthesize natural English speech audio.
 * Primary: 100% free Microsoft Edge Neural TTS (en-US-AvaNeural, MP3, zero API quota).
 * Fallback: Gemini 3.8 Flash Lite TTS (WAV) if Edge TTS is momentarily unreachable.
 */
export async function synthesizeSpeechAudio(
  text: string
): Promise<{ buffer: Buffer; contentType: string }> {
  const trimmed = text.trim().slice(0, 900);
  const cached = ttsCache.get(trimmed);
  if (cached) {
    return cached;
  }

  // 1. Free Edge Neural TTS (fast ~400ms, zero quota cost)
  try {
    const mp3Buffer = await synthesizeWithFreeEdgeTts(trimmed);
    const result = { buffer: mp3Buffer, contentType: "audio/mpeg" };
    if (ttsCache.size >= MAX_TTS_CACHE) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(trimmed, result);
    return result;
  } catch {
    // Fall back to Gemini TTS if configured
  }

  const audioAi = getGeminiAudioAi();

  const interaction = await audioAi.interactions.create({
    model: TTS_MODEL,
    input: [
      {
        type: "text",
        text: trimmed,
        annotations: [
          {
            type: "speech_metadata",
            style: "Warm, natural, clear conversational friend speaking at an approachable pace",
          },
        ],
      },
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [
        {
          language: "en-US",
          voice: "Kore",
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error("TTS model returned no audio data.");
  }

  const wavBuffer = Buffer.from(audio.data, "base64");
  const result = { buffer: wavBuffer, contentType: "audio/wav" };
  if (ttsCache.size >= MAX_TTS_CACHE) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) ttsCache.delete(oldestKey);
  }
  ttsCache.set(trimmed, result);
  return result;
}

export async function synthesizeSpeechWav(text: string): Promise<Buffer> {
  const { buffer } = await synthesizeSpeechAudio(text);
  return buffer;
}

/**
 * High-accuracy bilingual (Chinese + English) speech-to-text transcription via Gemini 3.5 Transcribe.
 * Works on continuous recordings without browser VAD pause cutoffs.
 */
export async function transcribeSpeechAudio(params: {
  audioBuffer: Buffer;
  mimeType: string;
  targetWord?: string;
  preferredLang?: "zh-CN" | "en-US";
}): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "云端中英混说语音识别需要配置免费 GEMINI_API_KEY（可在菜单栏「设置 → 打开配置文件」中填入），或直接使用打字输入。"
    );
  }

  const audioAi = getGeminiAudioAi();

  // Strip codec suffix (e.g. "audio/webm;codecs=opus" -> "audio/webm")
  const normalizedMime = (params.mimeType || "audio/webm")
    .split(";")[0]
    .trim()
    .toLowerCase();

  const targetHint = params.targetWord
    ? ` The speaker is studying the English word "${params.targetWord}" and may speak in Chinese, English, or mixed Chinese+English.`
    : " The speaker may speak in Chinese, English, or mixed Chinese+English.";

  const prompt = `Transcribe the spoken audio accurately verbatim, preserving both Chinese characters and English words naturally with proper punctuation.${targetHint} Output ONLY the transcribed text itself with no explanations, prefixes, or quotation marks. If the audio is silent or unintelligible, return an empty string.`;

  const interaction = await audioAi.interactions.create({
    model: TRANSCRIBE_MODEL,
    input: [
      {
        type: "audio",
        data: params.audioBuffer.toString("base64"),
        mime_type: normalizedMime,
      },
      {
        type: "text",
        text: prompt,
      },
    ],
    store: false,
  });

  return (interaction.output_text || "").trim();
}

// =========================================================================
// Single-Word Grounded Reality Studio (100% Free: Reality + Visual + 4-Skill)
// =========================================================================

export interface MorphemePart {
  part: string;
  role: string;
  meaning_zh: string;
}

export interface VisualDiagramPart {
  label_en: string;
  label_zh: string;
  detail_zh: string;
  color_role: "primary" | "secondary" | "accent" | "neutral";
}

export interface VisualDiagramSpec {
  mode: "anatomy" | "transition";
  title_zh: string;
  subtitle_zh: string;
  parts: VisualDiagramPart[];
  before_title_zh?: string;
  before_detail_zh?: string;
  after_title_zh?: string;
  after_detail_zh?: string;
  pattern?: "ordered_to_dispersed" | "structure" | "cycle" | "flow";
}

export interface GroundedWordStudioCard {
  lemma: string;
  concept_kind: "concrete_entity" | "observable_process";
  ipa: string;
  syllables: string;
  pos: string;
  meaning_zh: string;
  what_it_is_zh: string;
  where_in_real_world_zh: string;
  wikipedia_queries: string[];
  morphemes: MorphemePart[];
  morpheme_summary_zh: string;
  related_forms: string[];
  visual_diagram: VisualDiagramSpec;
  scene_sentence_en: string;
  scene_sentence_zh: string;
  cloze_sentence_en: string;
  cloze_answer: string;
  speak_prompt_en: string;
  speak_prompt_zh: string;
  starter_hint_en: string;
  life_triggers_zh: string[];
}

export interface SingleWordPracticeFeedback {
  passed: boolean;
  score_level: 1 | 2 | 3;
  grounding_stage: "anchor" | "express" | "activate";
  mastery_layer_zh: string;
  user_anchor_zh: string;
  feedback_zh: string;
  deep_points_zh: string[];
  natural_version_en: string;
  follow_up_en: string;
  follow_up_zh: string;
  visual_search_queries: string[];
  matched_photo?: {
    image_url: string;
    proxy_url: string;
    caption: string;
    source_title: string;
    source_url: string;
  } | null;
}

/**
 * Generate a deeply grounded, single-word learning studio card.
 * Connects the word directly to its REAL physical referent/phenomenon (NO hollow metaphors like "Lego bricks"),
 * plus IPA phonetics, syllable breakdown, morpheme/root dissection, interactive visual diagram spec,
 * and a personal-reality dialogue opener so the learner wires the word to their own real life & feelings.
 */
export async function generateGroundedWordCard(params: {
  lemma: string;
  contextSentence: string;
  chapterTitle: string;
}): Promise<GroundedWordStudioCard> {
  const systemInstruction = `You are a cognitive-science-first English vocabulary teacher using Grounded Cognition (Symbol Grounding).
You are teaching STRICTLY ONE SINGLE WORD: "${params.lemma}".

CRITICAL RULES:
1. REAL-WORLD REFERENT FIRST — NEVER USE LAZY METAPHORS FOR CONCRETE THINGS!
   - If the word refers to a real physical object, biological structure, geological feature, or substance (e.g., molecule, nucleotide, volcanic, hydrothermal, brain, basalt), set concept_kind = "concrete_entity".
   - Explain WHAT IT ACTUALLY IS in physical reality and WHERE IT LITERALLY EXISTS (e.g., for "molecule": explain real bonded atoms like H2O in actual water or O2 in air; for "nucleotide": explain the real chemical unit inside DNA inside a cell nucleus made of phosphate + sugar + nitrogenous base). NEVER say "it is like Lego bricks"!
   - If the word is a human emotion, attitude, abstract quantity, system, or process (e.g., reluctant, notation, entropy, inexorable, facilitate, replicate), set concept_kind = "observable_process" and ground it in concrete, unmistakable everyday realities or genuine human bodily/emotional moments (e.g., for "notation": a standardized system of written marks like sheet music 1-2-3-4-5, chess moves, or H2O formulas that let people record and reproduce exact info; for "entropy": ice melting into water or ink dispersing in clear water; for "reluctant": the real inner resistance when your body/mind does not want to do something you are being pushed to do).
2. WIKIPEDIA REAL PHOTO QUERIES:
   - Provide 2-3 exact English Wikipedia article titles that have a REAL photograph or scientific diagram of this referent (e.g., for "hydrothermal" -> ["Hydrothermal vent", "Black smoker"]; for "notation" -> ["Musical notation", "Mathematical notation"]; for "volcanic" -> ["Volcano", "Lava"]; for "entropy" -> ["Entropy", "Diffusion"]).
3. PHONETICS & MORPHOLOGY DISSECTION (CRITICAL — SHOW SPELLING MUTATION TO FINAL CORRECT WORD!):
   - Provide accurate IPA (e.g., /ˈmɒl.ɪ.kjuːl/), syllable split (e.g., "mol · e · cule"), and genuine root/prefix/suffix breakdown ("morphemes").
   - In "morpheme_summary_zh", ALWAYS write out the complete spelling transformation explicitly into the EXACT correctly spelled word "${params.lemma}" (e.g., "mole（块/质量）+ -cule（小）拼合变形为正确单词 molecule（注意中间拼写为 -e-c-u-l-e）" or "in-（不）+ exor(are)（恳求，去末尾 -are）+ -able（可…的）→ 变形拼合为正确单词 inexorable"). Never leave the learner guessing how the broken-down parts turn into the final spelling!
   - In "related_forms", list 2-4 high-value correctly spelled derived/inflected forms with concise part of speech and Chinese meaning (e.g., ["molecular (adj. 分子的)", "molecules (n. 复数：多个分子)"]).
4. INTERACTIVE VISUAL DIAGRAM SPEC ("visual_diagram"):
   - For "concrete_entity": set mode = "anatomy", list 3-4 real physical components or real-world places ("parts") that make up or house this thing so the learner can click each real part.
   - For "observable_process": set mode = "transition", provide clear "before_title_zh" / "before_detail_zh" -> "after_title_zh" / "after_detail_zh" describing the concrete observable physical or emotional shift, plus 3 clickable real-world factors/examples in "parts".
5. PERSONAL REAL-LIFE DIALOGUE OPENER (DO NOT ASK THE USER TO RECITE TEXTBOOK SENTENCES!):
   - "scene_sentence_en": 1 clear, simple factual English sentence describing the real referent using "${params.lemma}".
   - "cloze_sentence_en": 1 simple real-world English sentence with "_____" where "${params.lemma}" (or "cloze_answer") goes.
   - "speak_prompt_zh": A warm, conversational Chinese opening question that asks the user to SEARCH THEIR OWN REAL LIFE right now for something connected to "${params.lemma}" — e.g.:
     * For a concrete object ("molecule"): ask them to look around them right now (water on their desk, air, coffee, salt) and name ONE real thing made of molecules (in Chinese or English!).
     * For an emotion/attitude ("reluctant"): ask them to recall ONE real recent moment when they truly felt reluctant/unwilling (in Chinese or mixed Chinese/English!), so we wire the word to their actual emotion.
     * For a system/process ("notation", "entropy", "replicate"): ask them to recall ONE real scene or example they have actually seen in everyday life.
   - "speak_prompt_en": A super short, friendly 1-sentence English version of that same personal question.
   - "life_triggers_zh": Exactly 3 short everyday real-life sparks in Chinese (4-12 Chinese chars each, NOT English textbook sentences!) that help the user instantly picture a real thing/moment from their own life.
   - "starter_hint_en": A short flexible English phrase template using "${params.lemma}".`;

  const prompt = `Target Word (STRICTLY THIS ONE WORD ONLY): "${params.lemma}"
Chapter Title: "${params.chapterTitle}"
Original Sentence from Book: "${params.contextSentence || params.lemma}"

Return strict JSON matching the schema.`;

  const outputText = await runTextGeneration({
    systemInstruction,
    input: prompt,
    thinkingLevel: "minimal",
    jsonSchema: {
      type: "object",
      properties: {
        concept_kind: {
          type: "string",
          enum: ["concrete_entity", "observable_process"],
        },
        ipa: { type: "string" },
        syllables: { type: "string" },
        pos: { type: "string" },
        meaning_zh: { type: "string" },
        what_it_is_zh: { type: "string" },
        where_in_real_world_zh: { type: "string" },
        wikipedia_queries: {
          type: "array",
          items: { type: "string" },
        },
        morphemes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              part: { type: "string" },
              role: { type: "string" },
              meaning_zh: { type: "string" },
            },
            required: ["part", "role", "meaning_zh"],
          },
        },
        morpheme_summary_zh: { type: "string" },
        related_forms: {
          type: "array",
          items: { type: "string" },
        },
        visual_diagram: {
          type: "object",
          properties: {
            mode: { type: "string", enum: ["anatomy", "transition"] },
            title_zh: { type: "string" },
            subtitle_zh: { type: "string" },
            parts: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  label_en: { type: "string" },
                  label_zh: { type: "string" },
                  detail_zh: { type: "string" },
                  color_role: {
                    type: "string",
                    enum: ["primary", "secondary", "accent", "neutral"],
                  },
                },
                required: ["label_en", "label_zh", "detail_zh", "color_role"],
              },
            },
            before_title_zh: { type: "string" },
            before_detail_zh: { type: "string" },
            after_title_zh: { type: "string" },
            after_detail_zh: { type: "string" },
            pattern: {
              type: "string",
              enum: ["ordered_to_dispersed", "structure", "cycle", "flow"],
            },
          },
          required: ["mode", "title_zh", "subtitle_zh", "parts"],
        },
        scene_sentence_en: { type: "string" },
        scene_sentence_zh: { type: "string" },
        cloze_sentence_en: { type: "string" },
        cloze_answer: { type: "string" },
        speak_prompt_en: { type: "string" },
        speak_prompt_zh: { type: "string" },
        starter_hint_en: { type: "string" },
        life_triggers_zh: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: [
        "concept_kind",
        "ipa",
        "syllables",
        "pos",
        "meaning_zh",
        "what_it_is_zh",
        "where_in_real_world_zh",
        "wikipedia_queries",
        "morphemes",
        "morpheme_summary_zh",
        "related_forms",
        "visual_diagram",
        "scene_sentence_en",
        "scene_sentence_zh",
        "cloze_sentence_en",
        "cloze_answer",
        "speak_prompt_en",
        "speak_prompt_zh",
        "starter_hint_en",
        "life_triggers_zh",
      ],
    },
  });

  const parsed = safeParseJson<Omit<GroundedWordStudioCard, "lemma">>(
    outputText,
    "Failed to generate grounded word card."
  );

  return {
    lemma: params.lemma.toLowerCase(),
    ...parsed,
    wikipedia_queries: (parsed.wikipedia_queries || [params.lemma]).slice(0, 3),
    morphemes: (parsed.morphemes || []).slice(0, 4),
    related_forms: (parsed.related_forms || []).slice(0, 4),
    life_triggers_zh: (parsed.life_triggers_zh || []).slice(0, 3),
    visual_diagram: {
      ...parsed.visual_diagram,
      parts: (parsed.visual_diagram?.parts || []).slice(0, 4),
    },
  };
}

/**
 * Deep Adult-Cognition Single-Word Dialogue Coach (Layers 3-7 Mastery).
 * Recognizes that an adult learner already holds rich real-world knowledge, emotions, and concepts in Chinese.
 * Handles BOTH:
 *   - Deep exploratory questioning ("什么是 notation？", "它和 symbol 有什么区别？", "这个算不算？") with zero circular definitions!
 *   - Personal-reality anchoring -> English expression -> natural conversational activation & cross-scene transfer!
 */
export async function evaluateSingleWordPractice(params: {
  lemma: string;
  card: GroundedWordStudioCard;
  history: Array<{ role: "coach" | "user"; content: string }>;
  userInput: string;
}): Promise<SingleWordPracticeFeedback> {
  const recent = params.history
    .slice(-10)
    .map((m) => `${m.role === "coach" ? "Coach" : "User"}: ${m.content}`)
    .join("\n");

  const systemInstruction = `You are a deeply thoughtful, articulate 1-on-1 Cognitive English Coach helping an intelligent adult Chinese learner truly master ONE SINGLE WORD — "${params.lemma}" (${params.card.pos} ${params.card.meaning_zh}) — across Mastery Layers 3 to 7:
  - Layer 3 概念理解: Deeply understand the real essence of what this word refers to in reality (never circular definitions!)
  - Layer 4 现实辨认: Recognize exact real-life boundaries — what counts as "${params.lemma}" and what does NOT
  - Layer 5 主动调用: When the real feeling/idea/scene arises, actively recall "${params.lemma}"
  - Layer 6 自然使用: Use "${params.lemma}" naturally and accurately in live conversation
  - Layer 7 长期迁移: Apply "${params.lemma}" across a second, different real-life scenario

CRITICAL QUALITY RULE — DEEP EXPLORATORY DIALOGUE:
An adult learner already has decades of real-world knowledge, emotions, and life experience. When the user asks a question, explores a concept, challenges an example, or asks "什么是 ${params.lemma}？" / "它和 XX 有什么区别？" / "XX 算不算 ${params.lemma}？":
1. NEVER give a shallow, lazy, or circular 1-sentence answer! (FORBIDDEN example: if asked "什么是 notation？", NEVER reply "数学公式会用一个特殊的 notation" — that explains nothing!)
2. Instead, ACTUALLY UNPACK THE REAL ESSENCE in "feedback_zh" (3-5 clear, rich, down-to-earth Chinese sentences) directly addressing the learner's exact thought/confusion:
   - What real-world phenomenon, system, object, or inner human state does "${params.lemma}" literally point to?
   - WHY does this word exist in human life / what problem or feeling does it pinpoint?
   - How does it connect to things an adult has ALREADY experienced in daily life?
3. Populate "deep_points_zh" with 2-4 crisp, concrete bullet points showing:
   - Real everyday examples the adult already knows (e.g., for "notation": 简谱/五线谱记录旋律、象棋棋谱「炮二平五」、化学式 H₂O、编程/数学记号体系)
   - Clear boundary contrast (e.g., "边界区分：单个符号叫 symbol，一整套约定好的书写记录系统才叫 notation" or "区分：unwilling 只是不想做，reluctant 是内心纠结抗拒但又被迫/勉强要做")
4. Populate "visual_search_queries" with 1-2 concrete Wikipedia titles if showing a real photo makes the explanation click instantly (e.g., for "notation" -> ["Musical notation", "Mathematical notation"]; for "salt" -> ["Salt", "Sodium chloride"]). Leave [] for pure emotions/abstract distinctions.
5. Do NOT abruptly force them to recite a sentence before their question is truly resolved! Instead, in "follow_up_zh", engage their thinking — e.g., ask a fun Layer-4 boundary check ("按这个区分，你觉得 A 和 B 哪个更算 ${params.lemma}？") or invite them to connect a real scene from their own life.

THE 3 DIALOGUE STAGES (ADAPT NATURALLY TO WHAT THE USER ACTUALLY SAID):
- STAGE "anchor" (User is asking "what is it?", exploring nuances/differences, testing a boundary, or unsure):
  * Give a genuinely insightful, non-circular explanation in "feedback_zh" + 2-4 concrete examples/contrasts in "deep_points_zh".
  * Set passed = false, score_level = 1, grounding_stage = "anchor", mastery_layer_zh = "第3层 · 概念本质理解" (or "第4层 · 现实辨认与边界" if discussing boundaries/contrasts).
  * Set "natural_version_en" to "" (empty) UNLESS a single clean 5-8 word English phrase directly illuminates their question.
  * Set "follow_up_zh" & "follow_up_en" to a thoughtful next question building directly on THEIR curiosity.

- STAGE "express" (User shared a real object, personal experience, genuine emotion, or correctly judged a real-life boundary — in Chinese, mixed Chinese+English, or English without accurately producing "${params.lemma}" yet):
  * Validate THEIR exact thought/memory in "feedback_zh" (2-4 warm, insightful sentences explaining how "${params.lemma}" maps precisely to what they just shared, plus any subtle nuance worth knowing).
  * Put 1-2 helpful nuance/usage tips in "deep_points_zh" if relevant, or [] if the flow is already crisp.
  * If they mentioned a concrete physical object/scene, populate "visual_search_queries" with 1-2 exact English Wikipedia titles for THAT specific thing!
  * Set "user_anchor_zh" to a crisp label of their real example/memory.
  * Set "natural_version_en" to how a native speaker would express THEIR EXACT personal thought using "${params.lemma}".
  * Set "follow_up_zh" to warmly invite them to express THEIR OWN thought in simple English using "${params.lemma}" (no rote memorization!).
  * Set passed = true, score_level = 2, grounding_stage = "express", mastery_layer_zh = "第4层 · 现实辨认（准备主动调用）".

- STAGE "activate" (User actively used "${params.lemma}" or a valid inflected form in English to express their own real object, feeling, or conversational reply!):
  * Confirm genuine bidirectional wiring in "feedback_zh" (2-3 warm sentences: point out what was spot-on, gently polish any tiny phrasing/collocation nuance so it sounds truly native).
  * Set "deep_points_zh" to 1-2 ultra-useful real-chat collocations or cross-scene cues (Layer 7 transfer!) if helpful, or [].
  * Set "user_anchor_zh" to the real scenario they just expressed.
  * Set "natural_version_en" to the crisp, natural spoken English version of THEIR OWN sentence.
  * Set passed = true, score_level = 3, grounding_stage = "activate", mastery_layer_zh = "第6层 · 自然调用与迁移".
  * Set "follow_up_zh" & "follow_up_en" to a genuine conversational follow-up or a fresh Layer-7 transfer scenario (e.g., "如果在另一个场景里——比如 XXX——你会怎么顺口用上 ${params.lemma}？也可以随时点下方学下一个词！").`;

  const prompt = `Target Word (STRICTLY THIS ONE WORD ONLY): "${params.lemma}" (${params.card.pos} ${params.card.meaning_zh})
Real-World Referent: ${params.card.what_it_is_zh}
Where It Exists: ${params.card.where_in_real_world_zh}
Opening Personal Prompt: ${params.card.speak_prompt_zh}

Dialogue History:
${recent || "(opening turn)"}
User Just Said: "${params.userInput}"

Return strict JSON matching the schema.`;

  const outputText = await runTextGeneration({
    systemInstruction,
    input: prompt,
    thinkingLevel: "low",
    jsonSchema: {
      type: "object",
      properties: {
        passed: { type: "boolean" },
        score_level: { type: "integer", enum: [1, 2, 3] },
        grounding_stage: {
          type: "string",
          enum: ["anchor", "express", "activate"],
        },
        mastery_layer_zh: { type: "string" },
        user_anchor_zh: { type: "string" },
        feedback_zh: { type: "string" },
        deep_points_zh: {
          type: "array",
          items: { type: "string" },
        },
        natural_version_en: { type: "string" },
        follow_up_en: { type: "string" },
        follow_up_zh: { type: "string" },
        visual_search_queries: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: [
        "passed",
        "score_level",
        "grounding_stage",
        "mastery_layer_zh",
        "user_anchor_zh",
        "feedback_zh",
        "deep_points_zh",
        "natural_version_en",
        "follow_up_en",
        "follow_up_zh",
        "visual_search_queries",
      ],
    },
  });

  const parsed = safeParseJson<SingleWordPracticeFeedback>(
    outputText,
    "Failed to evaluate word practice."
  );

  const stage =
    parsed.grounding_stage === "activate" ||
    parsed.grounding_stage === "express"
      ? parsed.grounding_stage
      : "anchor";

  return {
    passed: Boolean(parsed.passed),
    score_level:
      parsed.score_level === 3 || parsed.score_level === 2 ? parsed.score_level : 1,
    grounding_stage: stage,
    mastery_layer_zh: (parsed.mastery_layer_zh || "").trim(),
    user_anchor_zh: (parsed.user_anchor_zh || "").trim(),
    feedback_zh: parsed.feedback_zh.trim(),
    deep_points_zh: (parsed.deep_points_zh || [])
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4),
    natural_version_en: (parsed.natural_version_en || "").trim(),
    follow_up_en: (parsed.follow_up_en || "").trim(),
    follow_up_zh: (parsed.follow_up_zh || "").trim(),
    visual_search_queries: (parsed.visual_search_queries || [])
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 2),
  };
}

