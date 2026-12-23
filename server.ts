import "dotenv/config";
import express from "express";
import multer from "multer";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  db,
  clampProb,
  getVocabByLemma,
  upsertUserVocab,
  logInteraction,
  getChapterTargetsWithVocab,
  getReviewWordsForChapter,
  type ChapterRow,
  type ChatTurnRow,
} from "./server/database.ts";
import { extractChapterCandidates, lemmatizeWord } from "./server/nlpEngine.ts";
import { extractChaptersFromPdf } from "./server/pdfExtractor.ts";
import {
  fetchAllowlistedWikimediaImage,
  fetchFreeRealWorldPhoto,
  isAllowedWikimediaUrl,
  type WikimediaVisual,
} from "./server/visualService.ts";
import {
  evaluateSingleWordPractice,
  generateChapterSetup,
  generateGroundedWordCard,
  generateOpeningTurn,
  generateReplyAndJudge,
  getActiveLlmProvider,
  lookupWordInContext,
  rewriteSummaryToChinese,
  synthesizeSpeechAudio,
  transcribeSpeechAudio,
  type GroundedWordStudioCard,
} from "./server/llmService.ts";

const uploadPdf = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, _file, cb) =>
      cb(null, `contextread-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`),
  }),
  limits: { fileSize: 150 * 1024 * 1024 }, // 150MB max server fallback (browser parses even larger PDFs locally)
});

const uploadAudio = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max audio recording
});

const inFlightChatStart = new Map<number, Promise<unknown>>();

async function ensureChineseSummary(chapter: ChapterRow): Promise<string | null> {
  if (!chapter.summary) return null;
  // Already contains Chinese characters
  if (/[\u4e00-\u9fff]/.test(chapter.summary)) {
    return chapter.summary;
  }
  try {
    const zh = await rewriteSummaryToChinese(chapter.title, chapter.summary);
    db.prepare(`UPDATE chapters SET summary = ? WHERE id = ?`).run(zh, chapter.id);
    return zh;
  } catch {
    return chapter.summary;
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT =
  process.env.PORT !== undefined && process.env.PORT !== ""
    ? Number(process.env.PORT)
    : 3000;

function parsePositiveInt(raw: string | number | undefined): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function computeProgress(chapterId: number) {
  const targets = getChapterTargetsWithVocab(chapterId);
  const total = targets.length;
  const cleared = targets.filter((t) => t.level >= 2).length;
  const ratio = total > 0 ? cleared / total : 1;
  return {
    cleared_count: cleared,
    total_count: total,
    clearance_ratio: Math.round(ratio * 1000) / 1000,
    ready_to_read: total > 0 && ratio >= 0.85,
  };
}

function getChapterChatTurns(chapterId: number) {
  const rows = db
    .prepare(
      `SELECT id, chapter_id, role, content, target_lemmas, meta_json, created_at
       FROM chat_turns
       WHERE chapter_id = ?
       ORDER BY id ASC`
    )
    .all(chapterId) as unknown as ChatTurnRow[];

  return rows.map((r) => {
    let embedded: string[] = [];
    try {
      embedded = JSON.parse(r.target_lemmas || "[]");
    } catch {
      embedded = [];
    }
    let meta: {
      word_cards?: Array<{
        lemma: string;
        pos: string;
        meaning_zh: string;
        analogy_zh: string;
      }>;
      reply_zh?: string;
      quick_replies?: string[];
      cleared_lemmas?: string[];
    } = {};
    try {
      if (r.meta_json) meta = JSON.parse(r.meta_json);
    } catch {
      meta = {};
    }
    return {
      id: r.id,
      role: r.role,
      content: r.content,
      embedded_lemmas: embedded,
      word_cards: meta.word_cards || [],
      reply_zh: meta.reply_zh || "",
      quick_replies: meta.quick_replies || [],
      cleared_lemmas: meta.cleared_lemmas || [],
      created_at: r.created_at,
    };
  });
}

function extractApiErrorMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("API_KEY_INVALID") || msg.includes("PERMISSION_DENIED") || msg.includes("403")) {
    return {
      status: 403,
      message: "Gemini API key 无效或权限不足，请在 Settings > Secrets 中检查您的 API Key。",
    };
  }
  if (msg.includes("RESOURCE_EXHAUSTED") || msg.includes("429")) {
    return {
      status: 429,
      message: "API 请求配额已达上限，请稍后再试或在 Settings > Secrets 中检查配额。",
    };
  }
  return { status: 500, message: msg || "服务器处理失败，请重试。" };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "25mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      provider: getActiveLlmProvider(),
    });
  });

  // =========================================================================
  // Library & Vocab Inspection Endpoints
  // =========================================================================

  app.get("/api/chapters", (_req, res) => {
    try {
      const chapters = db
        .prepare(
          `SELECT c.id, c.title, c.summary, c.created_at,
                  LENGTH(c.content) AS char_count,
                  (SELECT COUNT(*) FROM chapter_targets ct WHERE ct.chapter_id = c.id) AS target_count,
                  (SELECT COUNT(*) FROM chat_turns ch WHERE ch.chapter_id = c.id) AS chat_turn_count,
                  (SELECT COUNT(*) FROM chapter_targets ct
                     LEFT JOIN user_vocab uv ON ct.lemma = uv.lemma
                     WHERE ct.chapter_id = c.id AND COALESCE(uv.level, 0) >= 2) AS cleared_count
           FROM chapters c
           ORDER BY c.id DESC`
        )
        .all();

      const vocabSummary = db
        .prepare(
          `SELECT
             COUNT(*) AS total,
             SUM(CASE WHEN prob >= 0.85 OR level >= 2 THEN 1 ELSE 0 END) AS mastered,
             SUM(CASE WHEN level = 3 THEN 1 ELSE 0 END) AS produced,
             SUM(CASE WHEN prob < 0.5 THEN 1 ELSE 0 END) AS needs_review
           FROM user_vocab`
        )
        .get();

      res.json({ chapters, vocab_summary: vocabSummary });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/chapters/:id", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter id." });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title, content, summary, created_at FROM chapters WHERE id = ?`)
        .get(chapterId) as ChapterRow | undefined;

      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      const targets = getChapterTargetsWithVocab(chapterId);
      const turns = getChapterChatTurns(chapterId);
      const excludeSet = new Set(targets.map((t) => t.lemma));
      const reviewWords = getReviewWordsForChapter(chapterId, excludeSet, 2);
      const progress = computeProgress(chapterId);

      // Has minesweeper already been submitted? (Either <= 12 targets with summary generated or any chat turn exists)
      const minesweeperDone = Boolean(chapter.summary) || turns.length > 0;

      const summaryZh = await ensureChineseSummary(chapter);

      res.json({
        chapter: {
          id: chapter.id,
          title: chapter.title,
          content: chapter.content,
          summary: summaryZh,
          created_at: chapter.created_at,
          word_count: (chapter.content.match(/\b[A-Za-z]+\b/g) || []).length,
        },
        minesweeper_done: minesweeperDone,
        targets,
        review_words: reviewWords,
        turns,
        progress,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/chapters/:id", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter id." });
        return;
      }
      db.prepare(`DELETE FROM chapters WHERE id = ?`).run(chapterId);
      res.json({ ok: true });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/vocab", (_req, res) => {
    try {
      const rows = db
        .prepare(
          `SELECT lemma, prob, level, stability, next_review_chapter, last_updated
           FROM user_vocab
           ORDER BY last_updated DESC, prob ASC`
        )
        .all();
      res.json({ vocab: rows });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // Stage A: Import Chapter & 60-Second Minesweeper
  // =========================================================================

  app.post("/api/chapters/import", (req, res) => {
    try {
      const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
      const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";

      if (!title || title.length > 200) {
        res.status(400).json({ error: "请输入有效的章节标题（1-200字）。" });
        return;
      }
      if (content.length < 80 || content.length > 150000) {
        res.status(400).json({ error: "请粘贴至少 80 个字符的英文原文章节。" });
        return;
      }

      const insertResult = db
        .prepare(`INSERT INTO chapters (title, content) VALUES (?, ?)`)
        .run(title, content);
      const chapterId = Number(insertResult.lastInsertRowid);

      // Extract top 50 high-frequency non-basic, non-NER lemmas
      const rawCandidates = extractChapterCandidates(content, 80);

      // Filter out words already mastered in user_vocab (prob > 0.85)
      const filtered: Array<{
        lemma: string;
        freq: number;
        context_sentence: string;
        prob: number;
      }> = [];

      for (const cand of rawCandidates) {
        if (filtered.length >= 50) break;
        const existing = getVocabByLemma(cand.lemma);
        if (existing && existing.prob > 0.85) {
          continue;
        }
        filtered.push({
          lemma: cand.lemma,
          freq: cand.freq,
          context_sentence: cand.context_sentence,
          prob: existing ? existing.prob : 0.5,
        });
      }

      const insertTargetStmt = db.prepare(
        `INSERT OR REPLACE INTO chapter_targets
         (chapter_id, lemma, freq, context_sentence, cluster_tag, is_minesweeper_clicked, status)
         VALUES (?, ?, ?, ?, '待归类', 0, 'pending')`
      );

      for (const item of filtered) {
        insertTargetStmt.run(chapterId, item.lemma, item.freq, item.context_sentence);
      }

      res.status(201).json({
        chapter_id: chapterId,
        title,
        word_count: (content.match(/\b[A-Za-z]+\b/g) || []).length,
        candidates: filtered,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Transparently restores an active chapter if the preview container's ephemeral SQLite reset mid-session
  app.post("/api/chapters/restore", (req, res) => {
    try {
      const title =
        typeof req.body?.title === "string" && req.body.title.trim()
          ? req.body.title.trim().slice(0, 140)
          : "Untitled Chapter";
      const content =
        typeof req.body?.content === "string" ? req.body.content.trim() : "";
      const summary =
        typeof req.body?.summary === "string" && req.body.summary.trim()
          ? req.body.summary.trim()
          : null;
      const incomingTargets = Array.isArray(req.body?.targets)
        ? (req.body.targets as Array<{
            lemma?: unknown;
            freq?: unknown;
            context_sentence?: unknown;
            cluster_tag?: unknown;
            is_minesweeper_clicked?: unknown;
            status?: unknown;
            prob?: unknown;
            level?: unknown;
            stability?: unknown;
          }>)
        : [];

      if (content.length < 20) {
        res.status(400).json({ error: "章节正文内容不足，无法恢复。" });
        return;
      }

      const existing = db
        .prepare(
          `SELECT id, title, content, created_at FROM chapters WHERE title = ? ORDER BY id DESC LIMIT 1`
        )
        .get(title) as ChapterRow | undefined;

      if (existing) {
        res.json({
          chapter_id: existing.id,
          id: existing.id,
          title: existing.title,
          content: existing.content,
          created_at: existing.created_at,
          looked_up_count: 0,
        });
        return;
      }

      const inserted = db
        .prepare(`INSERT INTO chapters (title, content, summary) VALUES (?, ?, ?)`)
        .run(title, content, summary);
      const chapterId = Number(inserted.lastInsertRowid);

      const insertTargetStmt = db.prepare(
        `INSERT OR REPLACE INTO chapter_targets
         (chapter_id, lemma, freq, context_sentence, cluster_tag, is_minesweeper_clicked, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      for (const t of incomingTargets) {
        if (typeof t?.lemma !== "string" || !t.lemma.trim()) continue;
        const lemma = t.lemma.trim().toLowerCase();
        const freq =
          typeof t.freq === "number" && Number.isFinite(t.freq)
            ? Math.max(1, Math.floor(t.freq))
            : 1;
        const contextSentence =
          typeof t.context_sentence === "string" ? t.context_sentence : "";
        const clusterTag =
          typeof t.cluster_tag === "string" && t.cluster_tag.trim()
            ? t.cluster_tag.trim()
            : "核心词汇";
        const clicked = t.is_minesweeper_clicked ? 1 : 0;
        const status =
          t.status === "mastered" || t.status === "preheated"
            ? t.status
            : "pending";
        insertTargetStmt.run(
          chapterId,
          lemma,
          freq,
          contextSentence,
          clusterTag,
          clicked,
          status
        );

        if (typeof t.prob === "number" && Number.isFinite(t.prob)) {
          upsertUserVocab({
            lemma,
            prob: t.prob,
            level:
              typeof t.level === "number" && Number.isFinite(t.level)
                ? t.level
                : 0,
            stability:
              typeof t.stability === "number" && Number.isFinite(t.stability)
                ? t.stability
                : 1.0,
          });
        }
      }

      const restored = db
        .prepare(`SELECT id, title, content, created_at FROM chapters WHERE id = ?`)
        .get(chapterId) as unknown as ChapterRow;

      res.status(201).json({
        chapter_id: restored.id,
        id: restored.id,
        title: restored.title,
        content: restored.content,
        created_at: restored.created_at,
        looked_up_count: 0,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chapters/:id/minesweeper", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter id." });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title, content, summary FROM chapters WHERE id = ?`)
        .get(chapterId) as ChapterRow | undefined;

      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      const rawClicked = Array.isArray(req.body?.clicked_lemmas)
        ? req.body.clicked_lemmas
        : [];
      const clickedSet = new Set<string>(
        rawClicked
          .filter((x: unknown): x is string => typeof x === "string")
          .map((w: string) => w.trim().toLowerCase())
          .filter(Boolean)
      );

      const candidates = db
        .prepare(
          `SELECT lemma, freq, context_sentence
           FROM chapter_targets
           WHERE chapter_id = ?`
        )
        .all(chapterId) as unknown as Array<{
        lemma: string;
        freq: number;
        context_sentence: string;
      }>;

      if (candidates.length === 0) {
        res.status(400).json({ error: "该章节没有可扫雷的候选词。" });
        return;
      }

      // Score every candidate: clicked -> prob = 0.1, unclicked -> prob = 0.85
      const scored = candidates.map((cand) => {
        const isClicked = clickedSet.has(cand.lemma);
        const prob = isClicked ? 0.1 : 0.85;
        const existing = getVocabByLemma(cand.lemma);

        upsertUserVocab({
          lemma: cand.lemma,
          prob,
          level: isClicked ? 0 : Math.max(existing?.level ?? 0, 2),
          stability: existing?.stability ?? 1.0,
          next_review_chapter: existing?.next_review_chapter ?? 0,
        });

        if (isClicked) {
          logInteraction(chapterId, cand.lemma, "minesweeper", "click_lookup");
        }

        const impactScore = (1 - prob) * cand.freq;
        return {
          ...cand,
          isClicked,
          prob,
          impactScore,
        };
      });

      // Rank by (1 - prob) * freq and pick Top 12 obstacle words
      scored.sort(
        (a, b) => b.impactScore - a.impactScore || b.freq - a.freq
      );
      const top12 = scored.slice(0, 12);
      const top12Set = new Set(top12.map((t) => t.lemma));

      // Keep only Top 12 in chapter_targets for this chapter's preheating list
      const deleteStmt = db.prepare(
        `DELETE FROM chapter_targets WHERE chapter_id = ? AND lemma = ?`
      );
      for (const item of scored) {
        if (!top12Set.has(item.lemma)) {
          deleteStmt.run(chapterId, item.lemma);
        }
      }

      // Generate spoiler-free chapter backdrop summary + semantic cluster tags via Gemini
      const setup = await generateChapterSetup({
        title: chapter.title,
        content: chapter.content,
        targets: top12.map((t) => ({
          lemma: t.lemma,
          context_sentence: t.context_sentence,
        })),
      });

      db.prepare(`UPDATE chapters SET summary = ? WHERE id = ?`).run(
        setup.summary,
        chapterId
      );

      const updateTargetStmt = db.prepare(
        `UPDATE chapter_targets
         SET cluster_tag = ?, is_minesweeper_clicked = ?, status = 'pending'
         WHERE chapter_id = ? AND lemma = ?`
      );

      for (const item of top12) {
        const tag = setup.clusters[item.lemma] || "核心词汇";
        updateTargetStmt.run(tag, item.isClicked ? 1 : 0, chapterId, item.lemma);
      }

      // Clear any previous chat turns if re-running minesweeper
      db.prepare(`DELETE FROM chat_turns WHERE chapter_id = ?`).run(chapterId);

      const finalTargets = getChapterTargetsWithVocab(chapterId);
      const reviewWords = getReviewWordsForChapter(chapterId, top12Set, 2);
      const progress = computeProgress(chapterId);

      res.json({
        chapter_id: chapterId,
        summary: setup.summary,
        targets: finalTargets,
        review_words: reviewWords,
        progress,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // Stage B: Audio-Text Synchronized AI Preheating Chat & TTS
  // =========================================================================

  app.post("/api/chat/start", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.body?.chapter_id);
      const reset = Boolean(req.body?.reset);

      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter_id." });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title, content, summary FROM chapters WHERE id = ?`)
        .get(chapterId) as ChapterRow | undefined;

      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      if (reset) {
        db.prepare(`DELETE FROM chat_turns WHERE chapter_id = ?`).run(chapterId);
      }

      const summaryZh = await ensureChineseSummary(chapter);

      const existingTurns = getChapterChatTurns(chapterId);
      const targets = getChapterTargetsWithVocab(chapterId);
      const targetSet = new Set(targets.map((t) => t.lemma));
      const reviewWords = getReviewWordsForChapter(chapterId, targetSet, 2);

      if (existingTurns.length > 0) {
        res.json({
          turns: existingTurns,
          targets,
          review_words: reviewWords,
          summary: summaryZh,
          progress: computeProgress(chapterId),
        });
        return;
      }

      // Deduplicate concurrent opening-turn calls for the same chapter
      let pending = inFlightChatStart.get(chapterId);
      if (!pending) {
        pending = (async () => {
          const activeTargets = targets
            .filter((t) => t.level < 2)
            .slice(0, 6);
          const seedTargets =
            activeTargets.length > 0 ? activeTargets : targets.slice(0, 6);

          const opening = await generateOpeningTurn({
            chapterTitle: chapter.title,
            summary: summaryZh || `A chapter titled "${chapter.title}".`,
            activeTargets: seedTargets.map((t) => ({
              lemma: t.lemma,
              context_sentence: t.context_sentence,
            })),
            reviewWords: reviewWords.map((r) => r.lemma),
          });

          const validPool = new Set([
            ...targets.map((t) => t.lemma),
            ...reviewWords.map((r) => r.lemma),
          ]);
          const embeddedValid = opening.embedded_lemmas.filter((l) =>
            validPool.has(l)
          );

          // Double-check no turn was inserted while waiting
          const already = getChapterChatTurns(chapterId);
          if (already.length === 0) {
            const metaJson = JSON.stringify({
              word_cards: opening.word_cards || [],
              reply_zh: opening.reply_zh || "",
              quick_replies: opening.quick_replies || [],
            });
            db.prepare(
              `INSERT INTO chat_turns (chapter_id, role, content, target_lemmas, meta_json)
               VALUES (?, 'coach', ?, ?, ?)`
            ).run(chapterId, opening.reply, JSON.stringify(embeddedValid), metaJson);

            for (const lemma of embeddedValid) {
              const existing = getVocabByLemma(lemma);
              upsertUserVocab({
                lemma,
                prob: existing?.prob ?? 0.1,
                level: Math.max(existing?.level ?? 0, 1),
                stability: existing?.stability ?? 1.0,
                next_review_chapter: existing?.next_review_chapter ?? 0,
              });
              db.prepare(
                `UPDATE chapter_targets
                 SET status = CASE WHEN status = 'pending' THEN 'preheated' ELSE status END
                 WHERE chapter_id = ? AND lemma = ?`
              ).run(chapterId, lemma);
            }
          }
        })().finally(() => {
          inFlightChatStart.delete(chapterId);
        });
        inFlightChatStart.set(chapterId, pending);
      }

      await pending;

      res.json({
        turns: getChapterChatTurns(chapterId),
        targets: getChapterTargetsWithVocab(chapterId),
        review_words: getReviewWordsForChapter(chapterId, targetSet, 2),
        summary: summaryZh,
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chat/reply", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.body?.chapter_id);
      const userMessage =
        typeof req.body?.message === "string" ? req.body.message.trim() : "";

      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter_id." });
        return;
      }
      if (!userMessage || userMessage.length > 2000) {
        res.status(400).json({ error: "请输入有效的回复内容（1-2000字）。" });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title, summary FROM chapters WHERE id = ?`)
        .get(chapterId) as ChapterRow | undefined;

      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      const historyTurns = getChapterChatTurns(chapterId);
      const lastCoachTurn = [...historyTurns]
        .reverse()
        .find((t) => t.role === "coach");
      const previousCoachTargets = lastCoachTurn?.embedded_lemmas ?? [];

      const targets = getChapterTargetsWithVocab(chapterId);
      const targetSet = new Set(targets.map((t) => t.lemma));
      const reviewWords = getReviewWordsForChapter(chapterId, targetSet, 2);
      const allValidSet = new Set([
        ...targets.map((t) => t.lemma),
        ...reviewWords.map((r) => r.lemma),
      ]);

      // Store user message
      db.prepare(
        `INSERT INTO chat_turns (chapter_id, role, content, target_lemmas)
         VALUES (?, 'user', ?, '[]')`
      ).run(chapterId, userMessage);

      // Prioritize remaining unmastered targets (level < 2)
      const remainingTargets = [
        ...targets.filter((t) => t.level < 2),
        ...reviewWords.map((r) => ({
          lemma: r.lemma,
          context_sentence: "",
          level: r.level,
        })),
      ];

      const aiResult = await generateReplyAndJudge({
        chapterTitle: chapter.title,
        summary: chapter.summary || `A chapter titled "${chapter.title}".`,
        history: historyTurns.map((t) => ({ role: t.role, content: t.content })),
        userMessage,
        previousCoachTargets,
        remainingTargets,
        allTargetLemmas: Array.from(allValidSet),
      });

      // Deterministic backup check for active user production in userMessage
      const userTokens = (userMessage.match(/[A-Za-z]{3,}/g) || []).map((w: string) =>
        lemmatizeWord(w)
      );
      const missedSet = new Set(
        aiResult.missed_lemmas.filter((l) => allValidSet.has(l))
      );
      const producedSet = new Set(
        aiResult.produced_lemmas.filter((l) => allValidSet.has(l))
      );
      for (const tokLemma of userTokens) {
        if (allValidSet.has(tokLemma) && !missedSet.has(tokLemma)) {
          producedSet.add(tokLemma);
        }
      }
      const understoodSet = new Set(
        aiResult.understood_lemmas.filter(
          (l) => allValidSet.has(l) && !missedSet.has(l)
        )
      );

      // Apply Silent Judge probability & level updates
      for (const lemma of understoodSet) {
        const existing = getVocabByLemma(lemma);
        upsertUserVocab({
          lemma,
          prob: (existing?.prob ?? 0.1) + 0.2,
          level: Math.max(existing?.level ?? 0, 2),
        });
        db.prepare(
          `UPDATE chapter_targets SET status = 'preheated'
           WHERE chapter_id = ? AND lemma = ? AND status = 'pending'`
        ).run(chapterId, lemma);
        logInteraction(chapterId, lemma, "chat", "chat_understood");
      }

      for (const lemma of missedSet) {
        const existing = getVocabByLemma(lemma);
        upsertUserVocab({
          lemma,
          prob: (existing?.prob ?? 0.3) - 0.25,
          level: 1,
        });
        logInteraction(chapterId, lemma, "chat", "chat_missed");
      }

      for (const lemma of producedSet) {
        const existing = getVocabByLemma(lemma);
        upsertUserVocab({
          lemma,
          prob: (existing?.prob ?? 0.3) + 0.35,
          level: 3,
        });
        db.prepare(
          `UPDATE chapter_targets SET status = 'mastered'
           WHERE chapter_id = ? AND lemma = ?`
        ).run(chapterId, lemma);
        logInteraction(chapterId, lemma, "chat", "chat_produced");
      }

      // Save Coach's next reply with structured word_cards, reply_zh, quick_replies, and cleared feedback
      const embeddedValid = aiResult.embedded_lemmas.filter((l) =>
        allValidSet.has(l)
      );
      const clearedNow = Array.from(
        new Set([...understoodSet, ...producedSet])
      );
      const metaJson = JSON.stringify({
        word_cards: aiResult.word_cards || [],
        reply_zh: aiResult.reply_zh || "",
        quick_replies: aiResult.quick_replies || [],
        cleared_lemmas: clearedNow,
      });

      db.prepare(
        `INSERT INTO chat_turns (chapter_id, role, content, target_lemmas, meta_json)
         VALUES (?, 'coach', ?, ?, ?)`
      ).run(chapterId, aiResult.reply, JSON.stringify(embeddedValid), metaJson);

      for (const lemma of embeddedValid) {
        const existing = getVocabByLemma(lemma);
        upsertUserVocab({
          lemma,
          prob: existing?.prob ?? 0.1,
          level: Math.max(existing?.level ?? 0, 1),
        });
        db.prepare(
          `UPDATE chapter_targets
           SET status = CASE WHEN status = 'pending' THEN 'preheated' ELSE status END
           WHERE chapter_id = ? AND lemma = ?`
        ).run(chapterId, lemma);
      }

      res.json({
        turns: getChapterChatTurns(chapterId),
        judge: {
          understood: Array.from(understoodSet),
          missed: Array.from(missedSet),
          produced: Array.from(producedSet),
        },
        targets: getChapterTargetsWithVocab(chapterId),
        review_words: getReviewWordsForChapter(chapterId, targetSet, 2),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Contextual click lookup inside Stage B chat bubble (silent prob -= 0.50)
  app.post("/api/chat/lookup", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.body?.chapter_id);
      const word = typeof req.body?.word === "string" ? req.body.word.trim() : "";
      const sentence =
        typeof req.body?.sentence === "string" ? req.body.sentence.trim() : "";

      if (!chapterId || !word || word.length > 60) {
        res.status(400).json({ error: "Invalid lookup parameters." });
        return;
      }

      const lemma = lemmatizeWord(word);
      const existing = getVocabByLemma(lemma);
      const nextProb = clampProb((existing?.prob ?? 0.5) - 0.5);

      upsertUserVocab({
        lemma,
        prob: nextProb,
        level: Math.min(existing?.level ?? 0, 1),
        stability: existing?.stability ?? 1.0,
        next_review_chapter: chapterId,
      });
      logInteraction(chapterId, lemma, "chat", "click_lookup");

      const definition = await lookupWordInContext({
        word,
        lemma,
        sentence: sentence || word,
      });

      res.json({
        definition,
        updated_prob: nextProb,
        targets: getChapterTargetsWithVocab(chapterId),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // TTS audio endpoint (Free Microsoft Edge Neural TTS -> MP3, with Gemini TTS fallback)
  app.get("/api/tts", async (req, res) => {
    try {
      const text = typeof req.query?.text === "string" ? req.query.text.trim() : "";
      if (!text || text.length > 1000) {
        res.status(400).json({ error: "Invalid text for TTS." });
        return;
      }

      const { buffer, contentType } = await synthesizeSpeechAudio(text);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Length", String(buffer.length));
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.send(buffer);
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // High-accuracy bilingual STT endpoint (Gemini 3.5 Transcribe — never cuts off on pauses!)
  const ALLOWED_AUDIO_MIMES = new Set([
    "audio/webm",
    "audio/ogg",
    "audio/wav",
    "audio/x-wav",
    "audio/mp4",
    "audio/m4a",
    "audio/x-m4a",
    "audio/mpeg",
    "audio/mp3",
  ]);

  app.post("/api/stt", uploadAudio.single("audio"), async (req, res) => {
    try {
      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: "未收到有效录音数据，请重试。" });
        return;
      }

      let rawMime = (
        (typeof req.body?.mime_type === "string" && req.body.mime_type) ||
        file.mimetype ||
        "audio/webm"
      )
        .split(";")[0]
        .trim()
        .toLowerCase();

      if (rawMime === "video/webm") {
        rawMime = "audio/webm";
      } else if (rawMime === "video/mp4") {
        rawMime = "audio/mp4";
      } else if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
        const lowerName = (file.originalname || "").toLowerCase();
        if (lowerName.endsWith(".m4a") || lowerName.endsWith(".mp4")) {
          rawMime = "audio/mp4";
        } else if (lowerName.endsWith(".ogg")) {
          rawMime = "audio/ogg";
        } else if (lowerName.endsWith(".wav")) {
          rawMime = "audio/wav";
        } else if (lowerName.endsWith(".mp3")) {
          rawMime = "audio/mpeg";
        } else if (rawMime === "application/octet-stream" || !rawMime) {
          rawMime = "audio/webm";
        }
      }

      if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
        res.status(400).json({ error: "不支持的录音音频格式。" });
        return;
      }

      const targetWord =
        typeof req.body?.target_word === "string"
          ? req.body.target_word.trim().slice(0, 60)
          : undefined;
      const preferredLang =
        req.body?.lang === "en-US" || req.body?.lang === "zh-CN"
          ? req.body.lang
          : undefined;

      const text = await transcribeSpeechAudio({
        audioBuffer: file.buffer,
        mimeType: rawMime,
        targetWord,
        preferredLang,
      });

      res.json({ text });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // Stage C: Immersive Clean Reader & Live Verification
  // =========================================================================

  app.get("/api/chapters/:id/read", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter id." });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title, content, created_at FROM chapters WHERE id = ?`)
        .get(chapterId) as ChapterRow | undefined;

      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      const lookedUpRows = db
        .prepare(
          `SELECT DISTINCT lemma FROM interaction_logs
           WHERE chapter_id = ? AND stage = 'read' AND action = 'click_lookup'`
        )
        .all(chapterId) as Array<{ lemma: string }>;

      // Notice: We intentionally return ZERO highlighting data for preheated words!
      res.json({
        id: chapter.id,
        title: chapter.title,
        content: chapter.content,
        created_at: chapter.created_at,
        looked_up_count: lookedUpRows.length,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/read/lookup", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.body?.chapter_id);
      const word = typeof req.body?.word === "string" ? req.body.word.trim() : "";
      const sentence =
        typeof req.body?.sentence === "string" ? req.body.sentence.trim() : "";

      if (!chapterId || !word || word.length > 60) {
        res.status(400).json({ error: "Invalid lookup parameters." });
        return;
      }

      const lemma = lemmatizeWord(word);
      const existing = getVocabByLemma(lemma);

      // Immediately drop prob back to 0.1 and schedule review for next chapter
      upsertUserVocab({
        lemma,
        prob: 0.1,
        level: 0,
        stability: Math.max(0.5, (existing?.stability ?? 1.0) * 0.5),
        next_review_chapter: chapterId + 1,
      });

      db.prepare(
        `UPDATE chapter_targets SET status = 'pending'
         WHERE chapter_id = ? AND lemma = ?`
      ).run(chapterId, lemma);

      logInteraction(chapterId, lemma, "read", "click_lookup");

      const definition = await lookupWordInContext({
        word,
        lemma,
        sentence: sentence || word,
      });

      res.json({
        definition,
        prob: 0.1,
        next_review_chapter: chapterId + 1,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chapters/:id/finish", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const feeling =
        req.body?.feeling === "smooth" ||
        req.body?.feeling === "bumpy" ||
        req.body?.feeling === "hard"
          ? (req.body.feeling as "smooth" | "bumpy" | "hard")
          : "smooth";

      if (!chapterId) {
        res.status(400).json({ error: "Invalid chapter id." });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title FROM chapters WHERE id = ?`)
        .get(chapterId) as unknown as { id: number; title: string } | undefined;

      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      // Collect all words clicked during Stage C reading
      const clickedReadRows = db
        .prepare(
          `SELECT DISTINCT lemma FROM interaction_logs
           WHERE chapter_id = ? AND stage = 'read' AND action = 'click_lookup'`
        )
        .all(chapterId) as Array<{ lemma: string }>;
      const clickedReadSet = new Set(clickedReadRows.map((r) => r.lemma));

      // All chapter target words that were preheated (status != 'pending' OR level >= 1)
      const targets = getChapterTargetsWithVocab(chapterId);
      const preheatedTargets = targets.filter(
        (t) => t.status !== "pending" || t.level >= 1
      );

      const transferredWords: Array<{
        lemma: string;
        cluster_tag: string;
        prob: number;
        stability: number;
        next_review_chapter: number;
      }> = [];

      const stumbledWords: Array<{
        lemma: string;
        next_review_chapter: number;
      }> = [];

      for (const t of preheatedTargets) {
        if (clickedReadSet.has(t.lemma)) {
          continue;
        }
        // Transfer succeeded: prob += 0.30, stability *= 2, defer review chapter
        const nextProb = clampProb(t.prob + 0.3);
        const nextStability = Math.round(Math.min(32, t.stability * 2) * 100) / 100;
        const deferGap = Math.max(2, Math.round(nextStability * 2));
        const nextReviewChapter = chapterId + deferGap;

        upsertUserVocab({
          lemma: t.lemma,
          prob: nextProb,
          level: Math.max(t.level, 2),
          stability: nextStability,
          next_review_chapter: nextReviewChapter,
        });

        db.prepare(
          `UPDATE chapter_targets SET status = 'mastered'
           WHERE chapter_id = ? AND lemma = ?`
        ).run(chapterId, t.lemma);

        logInteraction(chapterId, t.lemma, "read", "read_passed");

        transferredWords.push({
          lemma: t.lemma,
          cluster_tag: t.cluster_tag,
          prob: nextProb,
          stability: nextStability,
          next_review_chapter: nextReviewChapter,
        });
      }

      for (const lemma of clickedReadSet) {
        stumbledWords.push({
          lemma,
          next_review_chapter: chapterId + 1,
        });
      }

      res.json({
        chapter_id: chapterId,
        title: chapter.title,
        feeling,
        transferred_words: transferredWords,
        stumbled_words: stumbledWords,
        transfer_rate:
          preheatedTargets.length > 0
            ? Math.round((transferredWords.length / preheatedTargets.length) * 100)
            : 100,
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // Persistent PDF Bookshelf (Save Once, Browse & Pick Chapters Anytime)
  // =========================================================================

  app.get("/api/books", (_req, res) => {
    try {
      const books = db
        .prepare(
          `SELECT id, filename, title, page_count, chapter_count, detection_method, created_at
           FROM books
           ORDER BY id DESC`
        )
        .all();
      res.json({ books });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/books/:id", (req, res) => {
    try {
      const bookId = parsePositiveInt(req.params.id);
      if (!bookId) {
        res.status(400).json({ error: "Invalid book id." });
        return;
      }
      const book = db
        .prepare(
          `SELECT id, filename, title, page_count, chapter_count, detection_method, created_at
           FROM books WHERE id = ?`
        )
        .get(bookId) as
        | {
            id: number;
            filename: string;
            title: string;
            page_count: number;
            chapter_count: number;
            detection_method: "outline" | "headings" | "sections";
            created_at: string;
          }
        | undefined;
      if (!book) {
        res.status(404).json({ error: "Book not found." });
        return;
      }
      const chapters = db
        .prepare(
          `SELECT chapter_index AS "index", title, start_page, end_page, word_count, preview, content, imported_chapter_id
           FROM book_chapters
           WHERE book_id = ?
           ORDER BY chapter_index ASC`
        )
        .all(bookId);
      res.json({ book: { ...book, chapters } });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/books", (req, res) => {
    try {
      const filename =
        typeof req.body?.filename === "string" && req.body.filename.trim()
          ? req.body.filename.trim().slice(0, 200)
          : "book.pdf";
      const title =
        typeof req.body?.title === "string" && req.body.title.trim()
          ? req.body.title.trim().slice(0, 200)
          : filename.replace(/\.pdf$/i, "").trim() || "Imported Book";
      const pageCount =
        typeof req.body?.page_count === "number" && Number.isFinite(req.body.page_count)
          ? Math.max(1, Math.floor(req.body.page_count))
          : 1;
      const detectionMethod =
        req.body?.detection_method === "outline" ||
        req.body?.detection_method === "headings"
          ? req.body.detection_method
          : "sections";
      const incoming = Array.isArray(req.body?.chapters)
        ? (req.body.chapters as Array<{
            index?: unknown;
            title?: unknown;
            start_page?: unknown;
            end_page?: unknown;
            word_count?: unknown;
            preview?: unknown;
            content?: unknown;
          }>)
        : [];

      if (incoming.length === 0) {
        res.status(400).json({ error: "没有可保存的章节内容。" });
        return;
      }

      // Replace existing book with identical filename so re-parsing never creates duplicates
      const existing = db
        .prepare(`SELECT id FROM books WHERE filename = ? ORDER BY id DESC LIMIT 1`)
        .get(filename) as { id: number } | undefined;
      if (existing) {
        db.prepare(`DELETE FROM books WHERE id = ?`).run(existing.id);
      }

      const validChapters = incoming
        .filter((c) => typeof c?.content === "string" && c.content.trim().length >= 40)
        .slice(0, 300);

      if (validChapters.length === 0) {
        res.status(400).json({ error: "章节正文内容不足，无法保存到书架。" });
        return;
      }

      const inserted = db
        .prepare(
          `INSERT INTO books (filename, title, page_count, chapter_count, detection_method)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(filename, title, pageCount, validChapters.length, detectionMethod);
      const bookId = Number(inserted.lastInsertRowid);

      const insertChapterStmt = db.prepare(
        `INSERT INTO book_chapters
         (book_id, chapter_index, title, start_page, end_page, word_count, preview, content)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < validChapters.length; i++) {
        const ch = validChapters[i];
        const chIdx =
          typeof ch.index === "number" && Number.isFinite(ch.index)
            ? Math.max(1, Math.floor(ch.index))
            : i + 1;
        const chTitle =
          typeof ch.title === "string" && ch.title.trim()
            ? ch.title.trim().slice(0, 180)
            : `Chapter ${chIdx}`;
        const startPage =
          typeof ch.start_page === "number" && Number.isFinite(ch.start_page)
            ? Math.max(1, Math.floor(ch.start_page))
            : 1;
        const endPage =
          typeof ch.end_page === "number" && Number.isFinite(ch.end_page)
            ? Math.max(startPage, Math.floor(ch.end_page))
            : startPage;
        const content = (ch.content as string).trim().slice(0, 145000);
        const wordCount =
          typeof ch.word_count === "number" && Number.isFinite(ch.word_count)
            ? Math.max(1, Math.floor(ch.word_count))
            : (content.match(/\b[A-Za-z]+\b/g) || []).length;
        const preview =
          typeof ch.preview === "string" && ch.preview.trim()
            ? ch.preview.trim().slice(0, 200)
            : content.slice(0, 150).replace(/\s+/g, " ") + "...";

        insertChapterStmt.run(
          bookId,
          chIdx,
          chTitle,
          startPage,
          endPage,
          wordCount,
          preview,
          content
        );
      }

      const saved = db
        .prepare(
          `SELECT id, filename, title, page_count, chapter_count, detection_method, created_at
           FROM books WHERE id = ?`
        )
        .get(bookId);

      res.status(201).json({ book: saved });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete("/api/books/:id", (req, res) => {
    try {
      const bookId = parsePositiveInt(req.params.id);
      if (!bookId) {
        res.status(400).json({ error: "Invalid book id." });
        return;
      }
      db.prepare(`DELETE FROM books WHERE id = ?`).run(bookId);
      res.json({ ok: true });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // =========================================================================
  // PDF Upload & Automatic Chapter Extraction (Server Fallback)
  // =========================================================================

  app.post("/api/pdf/extract", uploadPdf.single("file"), async (req, res) => {
    const tmpPath = req.file?.path;
    try {
      const file = req.file;
      if (!file || (!file.path && !file.buffer)) {
        res.status(400).json({ error: "请上传一个 PDF 文件。" });
        return;
      }
      const origName = Buffer.from(file.originalname || "book.pdf", "latin1").toString("utf8");
      const pdfBuffer = file.path ? await fs.readFile(file.path) : file.buffer;
      const result = await extractChaptersFromPdf(pdfBuffer, origName);
      res.json(result);
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status === 500 ? 400 : status).json({ error: message });
    } finally {
      if (tmpPath) {
        void fs.unlink(tmpPath).catch(() => {});
      }
    }
  });

  // =========================================================================
  // Free Wikimedia Real-World Image Proxy (Strict Allowlist)
  // =========================================================================

  app.get("/api/visual/image", async (req, res) => {
    try {
      const rawUrl = typeof req.query?.url === "string" ? req.query.url.trim() : "";
      if (!rawUrl || !isAllowedWikimediaUrl(rawUrl)) {
        res.status(400).json({ error: "Invalid image source." });
        return;
      }
      const { buffer, contentType } = await fetchAllowlistedWikimediaImage(rawUrl);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(buffer);
    } catch {
      res.status(404).json({ error: "Image unavailable." });
    }
  });

  // =========================================================================
  // Single-Word Grounded Reality Studio (One Word at a Time, 听/说/读/写)
  // =========================================================================

  app.get("/api/chapters/:id/words/:lemma/studio", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const rawLemma = typeof req.params.lemma === "string" ? req.params.lemma : "";
      const lemma = lemmatizeWord(rawLemma);

      if (!chapterId || !lemma) {
        res.status(400).json({ error: "Invalid chapter id or word." });
        return;
      }

      const chapter = db
        .prepare(`SELECT id, title FROM chapters WHERE id = ?`)
        .get(chapterId) as unknown as { id: number; title: string } | undefined;
      if (!chapter) {
        res.status(404).json({ error: "Chapter not found." });
        return;
      }

      const targetRow = db
        .prepare(
          `SELECT context_sentence, cluster_tag, status FROM chapter_targets WHERE chapter_id = ? AND lemma = ?`
        )
        .get(chapterId, lemma) as unknown as
        | { context_sentence: string; cluster_tag: string; status: string }
        | undefined;

      // Check SQLite cache for this lemma's Grounded Word Card + Wikimedia visual
      const cachedRow = db
        .prepare(`SELECT card_json FROM word_studio_cache WHERE lemma = ?`)
        .get(lemma) as unknown as { card_json: string } | undefined;

      let bundle: {
        card: GroundedWordStudioCard;
        photo: WikimediaVisual | null;
      };

      const parsedCache = cachedRow?.card_json
        ? (JSON.parse(cachedRow.card_json) as {
            card: GroundedWordStudioCard;
            photo: WikimediaVisual | null;
          })
        : null;

      if (
        parsedCache?.card &&
        Array.isArray(parsedCache.card.life_triggers_zh) &&
        parsedCache.card.life_triggers_zh.length > 0
      ) {
        bundle = parsedCache;
      } else {
        const card = await generateGroundedWordCard({
          lemma,
          contextSentence: targetRow?.context_sentence || lemma,
          chapterTitle: chapter.title,
        });
        const photo =
          parsedCache?.photo ||
          (await Promise.race<WikimediaVisual | null>([
            fetchFreeRealWorldPhoto([
              ...(card.wikipedia_queries || []),
              lemma,
            ]),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500)),
          ]));
        bundle = { card, photo };
        db.prepare(
          `INSERT OR REPLACE INTO word_studio_cache (lemma, card_json, updated_at)
           VALUES (?, ?, datetime('now'))`
        ).run(lemma, JSON.stringify(bundle));
      }

      // Mark word as exposed (level >= 1) when opened in the Studio
      const existingVocab = getVocabByLemma(lemma);
      upsertUserVocab({
        lemma,
        prob: existingVocab?.prob ?? 0.15,
        level: Math.max(existingVocab?.level ?? 0, 1),
        stability: existingVocab?.stability ?? 1.0,
        next_review_chapter: existingVocab?.next_review_chapter ?? 0,
      });
      db.prepare(
        `UPDATE chapter_targets
         SET status = CASE WHEN status = 'pending' THEN 'preheated' ELSE status END
         WHERE chapter_id = ? AND lemma = ?`
      ).run(chapterId, lemma);

      const practiceRows = db
        .prepare(
          `SELECT id, role, content, feedback_json, created_at
           FROM word_practice_turns
           WHERE chapter_id = ? AND lemma = ?
           ORDER BY id ASC`
        )
        .all(chapterId, lemma) as unknown as Array<{
        id: number;
        role: "coach" | "user";
        content: string;
        feedback_json: string | null;
        created_at: string;
      }>;

      const practiceTurns = practiceRows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        feedback: r.feedback_json ? JSON.parse(r.feedback_json) : null,
        created_at: r.created_at,
      }));

      res.json({
        lemma,
        context_sentence: targetRow?.context_sentence || "",
        card: bundle.card,
        photo: bundle.photo
          ? {
              ...bundle.photo,
              proxy_url: `/api/visual/image?url=${encodeURIComponent(bundle.photo.image_url)}`,
            }
          : null,
        practice_turns: practiceTurns,
        vocab: getVocabByLemma(lemma),
        targets: getChapterTargetsWithVocab(chapterId),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chapters/:id/words/:lemma/practice", async (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const lemma = lemmatizeWord(typeof req.params.lemma === "string" ? req.params.lemma : "");
      const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";

      if (!chapterId || !lemma || !message || message.length > 1200) {
        res.status(400).json({ error: "请输入有效的练习内容。" });
        return;
      }

      const cachedRow = db
        .prepare(`SELECT card_json FROM word_studio_cache WHERE lemma = ?`)
        .get(lemma) as unknown as { card_json: string } | undefined;
      if (!cachedRow?.card_json) {
        res.status(400).json({ error: "请先打开该单词的学习卡片。" });
        return;
      }
      const { card } = JSON.parse(cachedRow.card_json) as {
        card: GroundedWordStudioCard;
      };

      const prevRows = db
        .prepare(
          `SELECT role, content, feedback_json FROM word_practice_turns
           WHERE chapter_id = ? AND lemma = ?
           ORDER BY id ASC`
        )
        .all(chapterId, lemma) as unknown as Array<{
        role: "coach" | "user";
        content: string;
        feedback_json: string | null;
      }>;

      const historyForModel = prevRows.map((r) => {
        if (r.role === "coach" && r.feedback_json) {
          try {
            const fb = JSON.parse(r.feedback_json) as {
              feedback_zh?: string;
              deep_points_zh?: string[];
              follow_up_zh?: string;
              natural_version_en?: string;
            };
            const parts = [fb.feedback_zh || r.content];
            if (fb.deep_points_zh?.length) {
              parts.push(`[Points: ${fb.deep_points_zh.join(" | ")}]`);
            }
            if (fb.natural_version_en) parts.push(`[EN: ${fb.natural_version_en}]`);
            if (fb.follow_up_zh) parts.push(`[Next: ${fb.follow_up_zh}]`);
            return { role: r.role, content: parts.join(" ") };
          } catch {
            return { role: r.role, content: r.content };
          }
        }
        return { role: r.role, content: r.content };
      });

      db.prepare(
        `INSERT INTO word_practice_turns (chapter_id, lemma, role, content)
         VALUES (?, ?, 'user', ?)`
      ).run(chapterId, lemma, message);

      const feedback = await evaluateSingleWordPractice({
        lemma,
        card,
        history: historyForModel,
        userInput: message,
      });

      // If the learner named a real physical object/scene, fetch a 100% free Wikimedia photo of THAT exact thing!
      if (feedback.visual_search_queries && feedback.visual_search_queries.length > 0) {
        const dynamicPhoto = await fetchFreeRealWorldPhoto(
          feedback.visual_search_queries
        );
        if (dynamicPhoto) {
          feedback.matched_photo = {
            ...dynamicPhoto,
            proxy_url: `/api/visual/image?url=${encodeURIComponent(dynamicPhoto.image_url)}`,
          };
        }
      }

      db.prepare(
        `INSERT INTO word_practice_turns (chapter_id, lemma, role, content, feedback_json)
         VALUES (?, ?, 'coach', ?, ?)`
      ).run(chapterId, lemma, feedback.feedback_zh, JSON.stringify(feedback));

      // Update vocabulary probability & mastery level based on single-word practice
      const existing = getVocabByLemma(lemma);
      if (feedback.passed) {
        const bonus = feedback.score_level === 3 ? 0.35 : 0.25;
        upsertUserVocab({
          lemma,
          prob: Math.max((existing?.prob ?? 0.2) + bonus, feedback.score_level === 3 ? 0.85 : 0.65),
          level: Math.max(existing?.level ?? 0, feedback.score_level),
        });
        db.prepare(
          `UPDATE chapter_targets
           SET status = ?
           WHERE chapter_id = ? AND lemma = ?`
        ).run(feedback.score_level === 3 ? "mastered" : "preheated", chapterId, lemma);
        logInteraction(
          chapterId,
          lemma,
          "chat",
          feedback.score_level === 3 ? "chat_produced" : "chat_understood"
        );
      } else {
        upsertUserVocab({
          lemma,
          prob: Math.max(0.1, (existing?.prob ?? 0.2) - 0.1),
          level: Math.max(existing?.level ?? 0, 1),
        });
        logInteraction(chapterId, lemma, "chat", "chat_missed");
      }

      const practiceRows = db
        .prepare(
          `SELECT id, role, content, feedback_json, created_at
           FROM word_practice_turns
           WHERE chapter_id = ? AND lemma = ?
           ORDER BY id ASC`
        )
        .all(chapterId, lemma) as unknown as Array<{
        id: number;
        role: "coach" | "user";
        content: string;
        feedback_json: string | null;
        created_at: string;
      }>;

      res.json({
        feedback,
        practice_turns: practiceRows.map((r) => ({
          id: r.id,
          role: r.role,
          content: r.content,
          feedback: r.feedback_json ? JSON.parse(r.feedback_json) : null,
          created_at: r.created_at,
        })),
        vocab: getVocabByLemma(lemma),
        targets: getChapterTargetsWithVocab(chapterId),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chapters/:id/words/:lemma/practice/reset", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const lemma = lemmatizeWord(typeof req.params.lemma === "string" ? req.params.lemma : "");
      if (!chapterId || !lemma) {
        res.status(400).json({ error: "Invalid parameters." });
        return;
      }
      db.prepare(
        `DELETE FROM word_practice_turns WHERE chapter_id = ? AND lemma = ?`
      ).run(chapterId, lemma);
      res.json({ ok: true, practice_turns: [] });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chapters/:id/words/:lemma/spell-check", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const lemma = lemmatizeWord(typeof req.params.lemma === "string" ? req.params.lemma : "");
      if (!chapterId || !lemma) {
        res.status(400).json({ error: "Invalid parameters." });
        return;
      }
      const existing = getVocabByLemma(lemma);
      upsertUserVocab({
        lemma,
        prob: Math.max((existing?.prob ?? 0.15) + 0.2, 0.55),
        level: Math.max(existing?.level ?? 0, 2),
      });
      db.prepare(
        `UPDATE chapter_targets SET status = 'preheated'
         WHERE chapter_id = ? AND lemma = ? AND status = 'pending'`
      ).run(chapterId, lemma);
      logInteraction(chapterId, lemma, "chat", "chat_understood");

      res.json({
        vocab: getVocabByLemma(lemma),
        targets: getChapterTargetsWithVocab(chapterId),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/chapters/:id/words/:lemma/master", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const lemma = lemmatizeWord(typeof req.params.lemma === "string" ? req.params.lemma : "");
      if (!chapterId || !lemma) {
        res.status(400).json({ error: "Invalid parameters." });
        return;
      }
      const existing = getVocabByLemma(lemma);
      upsertUserVocab({
        lemma,
        prob: Math.max(existing?.prob ?? 0.85, 0.85),
        level: Math.max(existing?.level ?? 0, 2),
      });
      db.prepare(
        `UPDATE chapter_targets SET status = 'mastered'
         WHERE chapter_id = ? AND lemma = ?`
      ).run(chapterId, lemma);
      logInteraction(chapterId, lemma, "chat", "chat_understood");

      res.json({
        vocab: getVocabByLemma(lemma),
        targets: getChapterTargetsWithVocab(chapterId),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Bidirectional Reader -> Grounded Word Studio: Mark any word during reading as "needs study"
  app.post("/api/chapters/:id/words/mark", (req, res) => {
    try {
      const chapterId = parsePositiveInt(req.params.id);
      const rawWord = typeof req.body?.word === "string" ? req.body.word.trim() : "";
      const sentence =
        typeof req.body?.sentence === "string" ? req.body.sentence.trim().slice(0, 400) : "";

      if (!chapterId || !rawWord) {
        res.status(400).json({ error: "Invalid chapter or word." });
        return;
      }

      const lemma = lemmatizeWord(rawWord);
      if (!lemma || lemma.length < 2) {
        res.status(400).json({ error: "无法识别有效英文单词。" });
        return;
      }

      const existingTarget = db
        .prepare(`SELECT lemma FROM chapter_targets WHERE chapter_id = ? AND lemma = ?`)
        .get(chapterId, lemma);

      if (existingTarget) {
        db.prepare(
          `UPDATE chapter_targets
           SET status = 'pending', is_minesweeper_clicked = 1,
               context_sentence = CASE WHEN ? != '' THEN ? ELSE context_sentence END
           WHERE chapter_id = ? AND lemma = ?`
        ).run(sentence, sentence, chapterId, lemma);
      } else {
        db.prepare(
          `INSERT INTO chapter_targets
           (chapter_id, lemma, freq, context_sentence, cluster_tag, is_minesweeper_clicked, status)
           VALUES (?, ?, 1, ?, '阅读标记', 1, 'pending')`
        ).run(chapterId, lemma, sentence || rawWord);
      }

      upsertUserVocab({
        lemma,
        prob: 0.1,
        level: 0,
        next_review_chapter: chapterId + 1,
      });
      logInteraction(chapterId, lemma, "read", "click_lookup");

      res.json({
        lemma,
        targets: getChapterTargetsWithVocab(chapterId),
        progress: computeProgress(chapterId),
      });
    } catch (err) {
      const { status, message } = extractApiErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Prevent unknown /api/* routes from falling through to HTML SPA fallback
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  // Global Express JSON error handler (catches Multer size/format errors cleanly)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      if (req.path.startsWith("/api")) {
        const errObj = err as { code?: string; message?: string };
        if (errObj?.code === "LIMIT_FILE_SIZE") {
          res.status(413).json({ error: "上传的文件超出大小限制，请压缩后重试。" });
          return;
        }
        res.status(400).json({
          error: errObj?.message || "请求处理失败，请重试。",
        });
        return;
      }
      next(err);
    }
  );

  // =========================================================================
  // Vite Middleware (Dev) or Static Assets (Production)
  // =========================================================================

  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = process.env.CONTEXTREAD_DIST_DIR
      ? path.resolve(process.env.CONTEXTREAD_DIST_DIR)
      : path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const listenHost = process.env.CONTEXTREAD_HOST || "0.0.0.0";
  const server = app.listen(PORT, listenHost, () => {
    const addr = server.address();
    const actualPort =
      addr && typeof addr === "object" ? addr.port : PORT;
    console.log(`ContextRead server listening on http://localhost:${actualPort}`);
    console.log(`CONTEXTREAD_READY_URL=http://127.0.0.1:${actualPort}`);
  });
}

startServer();
