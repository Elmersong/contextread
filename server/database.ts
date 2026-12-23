import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export interface ChapterRow {
  id: number;
  title: string;
  content: string;
  summary: string | null;
  created_at: string;
}

export interface UserVocabRow {
  lemma: string;
  prob: number;
  level: number;
  stability: number;
  next_review_chapter: number;
  last_updated: string;
}

export interface ChapterTargetRow {
  chapter_id: number;
  lemma: string;
  freq: number;
  context_sentence: string;
  cluster_tag: string;
  is_minesweeper_clicked: number;
  status: "pending" | "preheated" | "mastered";
}

export interface ChatTurnRow {
  id: number;
  chapter_id: number;
  role: "coach" | "user";
  content: string;
  target_lemmas: string;
  meta_json: string | null;
  created_at: string;
}

const DATA_DIR = process.env.CONTEXTREAD_DATA_DIR
  ? path.resolve(process.env.CONTEXTREAD_DATA_DIR)
  : process.cwd();
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, "data.db");
export const db = new DatabaseSync(DB_PATH);

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      summary TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_vocab (
      lemma TEXT PRIMARY KEY,
      prob REAL NOT NULL DEFAULT 0.5,
      level INTEGER NOT NULL DEFAULT 0,
      stability REAL NOT NULL DEFAULT 1.0,
      next_review_chapter INTEGER NOT NULL DEFAULT 0,
      last_updated TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chapter_targets (
      chapter_id INTEGER NOT NULL,
      lemma TEXT NOT NULL,
      freq INTEGER NOT NULL DEFAULT 1,
      context_sentence TEXT NOT NULL DEFAULT '',
      cluster_tag TEXT NOT NULL DEFAULT '核心词汇',
      is_minesweeper_clicked INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      PRIMARY KEY (chapter_id, lemma),
      FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS interaction_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL,
      lemma TEXT NOT NULL,
      stage TEXT NOT NULL,
      action TEXT NOT NULL,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      target_lemmas TEXT NOT NULL DEFAULT '[]',
      meta_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS word_studio_cache (
      lemma TEXT PRIMARY KEY,
      card_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS word_practice_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chapter_id INTEGER NOT NULL,
      lemma TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      feedback_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      title TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 0,
      chapter_count INTEGER NOT NULL DEFAULT 0,
      detection_method TEXT NOT NULL DEFAULT 'sections',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS book_chapters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL,
      chapter_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      start_page INTEGER NOT NULL DEFAULT 1,
      end_page INTEGER NOT NULL DEFAULT 1,
      word_count INTEGER NOT NULL DEFAULT 0,
      preview TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      imported_chapter_id INTEGER,
      UNIQUE (book_id, chapter_index),
      FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chapter_targets_chapter ON chapter_targets(chapter_id);
    CREATE INDEX IF NOT EXISTS idx_interaction_logs_chapter ON interaction_logs(chapter_id, stage);
    CREATE INDEX IF NOT EXISTS idx_chat_turns_chapter ON chat_turns(chapter_id);
    CREATE INDEX IF NOT EXISTS idx_word_practice_chapter_lemma ON word_practice_turns(chapter_id, lemma);
    CREATE INDEX IF NOT EXISTS idx_book_chapters_book ON book_chapters(book_id, chapter_index);
  `);

  // Safe idempotent migration for pre-existing data.db
  const cols = db
    .prepare(`PRAGMA table_info(chat_turns)`)
    .all() as unknown as Array<{ name: string }>;
  if (!cols.some((c) => c.name === "meta_json")) {
    db.exec(`ALTER TABLE chat_turns ADD COLUMN meta_json TEXT;`);
  }
}

export function clampProb(prob: number): number {
  return Math.round(Math.min(0.99, Math.max(0.05, prob)) * 1000) / 1000;
}

export function getVocabByLemma(lemma: string): UserVocabRow | undefined {
  const row = db
    .prepare(
      `SELECT lemma, prob, level, stability, next_review_chapter, last_updated
       FROM user_vocab WHERE lemma = ?`
    )
    .get(lemma) as UserVocabRow | undefined;
  return row;
}

export function upsertUserVocab(params: {
  lemma: string;
  prob: number;
  level?: number;
  stability?: number;
  next_review_chapter?: number;
}): UserVocabRow {
  const existing = getVocabByLemma(params.lemma);
  const nextProb = clampProb(params.prob);
  const nextLevel = params.level ?? existing?.level ?? 0;
  const nextStability = params.stability ?? existing?.stability ?? 1.0;
  const nextReview =
    params.next_review_chapter ?? existing?.next_review_chapter ?? 0;

  db.prepare(
    `INSERT INTO user_vocab (lemma, prob, level, stability, next_review_chapter, last_updated)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(lemma) DO UPDATE SET
       prob = excluded.prob,
       level = excluded.level,
       stability = excluded.stability,
       next_review_chapter = excluded.next_review_chapter,
       last_updated = datetime('now')`
  ).run(params.lemma, nextProb, nextLevel, nextStability, nextReview);

  return getVocabByLemma(params.lemma)!;
}

export function logInteraction(
  chapterId: number,
  lemma: string,
  stage: "minesweeper" | "chat" | "read",
  action:
    | "click_lookup"
    | "chat_understood"
    | "chat_missed"
    | "chat_produced"
    | "read_passed"
): void {
  db.prepare(
    `INSERT INTO interaction_logs (chapter_id, lemma, stage, action, timestamp)
     VALUES (?, ?, ?, ?, datetime('now'))`
  ).run(chapterId, lemma, stage, action);
}

export function getChapterTargetsWithVocab(chapterId: number) {
  return db
    .prepare(
      `SELECT
         ct.chapter_id,
         ct.lemma,
         ct.freq,
         ct.context_sentence,
         ct.cluster_tag,
         ct.is_minesweeper_clicked,
         ct.status,
         COALESCE(uv.prob, 0.5) AS prob,
         COALESCE(uv.level, 0) AS level,
         COALESCE(uv.stability, 1.0) AS stability,
         COALESCE(uv.next_review_chapter, 0) AS next_review_chapter
       FROM chapter_targets ct
       LEFT JOIN user_vocab uv ON ct.lemma = uv.lemma
       WHERE ct.chapter_id = ?
       ORDER BY (1.0 - COALESCE(uv.prob, 0.5)) * ct.freq DESC, ct.freq DESC`
    )
    .all(chapterId) as unknown as Array<
    ChapterTargetRow & {
      prob: number;
      level: number;
      stability: number;
      next_review_chapter: number;
    }
  >;
}

export function getReviewWordsForChapter(
  chapterId: number,
  excludeLemmas: Set<string>,
  limit = 2
): UserVocabRow[] {
  const rows = db
    .prepare(
      `SELECT lemma, prob, level, stability, next_review_chapter, last_updated
       FROM user_vocab
       WHERE next_review_chapter > 0
         AND next_review_chapter <= ?
         AND prob < 0.85
       ORDER BY prob ASC, last_updated ASC
       LIMIT ?`
    )
    .all(chapterId, limit + excludeLemmas.size + 4) as unknown as UserVocabRow[];

  return rows.filter((r) => !excludeLemmas.has(r.lemma)).slice(0, limit);
}

initDatabase();
