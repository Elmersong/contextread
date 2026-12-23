import sqlite3
from pathlib import Path
from typing import Any, Optional

DB_PATH = Path(__file__).parent / "data.db"


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS chapters (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                content TEXT NOT NULL,
                summary TEXT DEFAULT '',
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
                embedded_lemmas TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
            );
            """
        )


def clamp_prob(prob: float) -> float:
    return round(min(0.99, max(0.05, prob)), 3)


def get_vocab(conn: sqlite3.Connection, lemma: str) -> Optional[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM user_vocab WHERE lemma = ?", (lemma,)
    ).fetchone()


def upsert_vocab(
    conn: sqlite3.Connection,
    lemma: str,
    prob: float,
    level: Optional[int] = None,
    stability: Optional[float] = None,
    next_review_chapter: Optional[int] = None,
) -> dict[str, Any]:
    existing = get_vocab(conn, lemma)
    next_prob = clamp_prob(prob)
    next_level = level if level is not None else (existing["level"] if existing else 0)
    next_stab = (
        stability if stability is not None else (existing["stability"] if existing else 1.0)
    )
    next_rev = (
        next_review_chapter
        if next_review_chapter is not None
        else (existing["next_review_chapter"] if existing else 0)
    )
    conn.execute(
        """
        INSERT INTO user_vocab (lemma, prob, level, stability, next_review_chapter, last_updated)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(lemma) DO UPDATE SET
            prob = excluded.prob,
            level = excluded.level,
            stability = excluded.stability,
            next_review_chapter = excluded.next_review_chapter,
            last_updated = datetime('now')
        """,
        (lemma, next_prob, next_level, next_stab, next_rev),
    )
    row = get_vocab(conn, lemma)
    return dict(row) if row else {}


def log_interaction(
    conn: sqlite3.Connection,
    chapter_id: int,
    lemma: str,
    stage: str,
    action: str,
) -> None:
    conn.execute(
        """
        INSERT INTO interaction_logs (chapter_id, lemma, stage, action, timestamp)
        VALUES (?, ?, ?, ?, datetime('now'))
        """,
        (chapter_id, lemma, stage, action),
    )
