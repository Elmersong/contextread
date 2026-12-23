import io
import json
import re
from pathlib import Path
from typing import Literal

import edge_tts
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from database import (
    clamp_prob,
    get_conn,
    get_vocab,
    init_db,
    log_interaction,
    upsert_vocab,
)
from llm_service import (
    generate_chapter_setup,
    generate_opening_turn,
    generate_reply_and_judge,
    lookup_word_context,
)
from nlp_engine import extract_candidates, lemmatize_single

init_db()

app = FastAPI(title="ContextRead MVP")
STATIC_DIR = Path(__file__).parent / "static"
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


class ImportChapterReq(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=50, max_length=150000)


class MinesweeperReq(BaseModel):
    clicked_lemmas: list[str] = Field(default_factory=list)


class ChatStartReq(BaseModel):
    chapter_id: int
    reset: bool = False


class ChatReplyReq(BaseModel):
    chapter_id: int
    message: str = Field(min_length=1, max_length=2000)


class LookupReq(BaseModel):
    chapter_id: int
    word: str = Field(min_length=1, max_length=60)
    sentence: str = Field(default="", max_length=800)


class FinishReq(BaseModel):
    feeling: Literal["smooth", "bumpy", "hard"] = "smooth"


def _get_targets_with_vocab(conn, chapter_id: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT ct.*, COALESCE(uv.prob, 0.5) AS prob, COALESCE(uv.level, 0) AS level,
               COALESCE(uv.stability, 1.0) AS stability,
               COALESCE(uv.next_review_chapter, 0) AS next_review_chapter
        FROM chapter_targets ct
        LEFT JOIN user_vocab uv ON ct.lemma = uv.lemma
        WHERE ct.chapter_id = ?
        ORDER BY (1.0 - COALESCE(uv.prob, 0.5)) * ct.freq DESC, ct.freq DESC
        """,
        (chapter_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def _compute_progress(targets: list[dict]) -> dict:
    total = len(targets)
    cleared = sum(1 for t in targets if t["level"] >= 2)
    ratio = round(cleared / total, 3) if total > 0 else 1.0
    return {
        "cleared_count": cleared,
        "total_count": total,
        "clearance_ratio": ratio,
        "ready_to_read": total > 0 and ratio >= 0.85,
    }


@app.get("/")
async def serve_index():
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/chapters/import")
async def import_chapter(req: ImportChapterReq):
    candidates = extract_candidates(req.content, max_candidates=80)
    filtered = []
    with get_conn() as conn:
        cur = conn.execute(
            "INSERT INTO chapters (title, content) VALUES (?, ?)",
            (req.title.strip(), req.content.strip()),
        )
        chapter_id = cur.lastrowid

        for cand in candidates:
            if len(filtered) >= 50:
                break
            vocab = get_vocab(conn, cand["lemma"])
            if vocab and vocab["prob"] > 0.85:
                continue
            prob = vocab["prob"] if vocab else 0.5
            conn.execute(
                """
                INSERT OR REPLACE INTO chapter_targets
                (chapter_id, lemma, freq, context_sentence, cluster_tag, is_minesweeper_clicked, status)
                VALUES (?, ?, ?, ?, '待归类', 0, 'pending')
                """,
                (chapter_id, cand["lemma"], cand["freq"], cand["context_sentence"]),
            )
            filtered.append({**cand, "prob": prob})

    return {"chapter_id": chapter_id, "title": req.title.strip(), "candidates": filtered}


@app.post("/api/chapters/{chapter_id}/minesweeper")
async def submit_minesweeper(chapter_id: int, req: MinesweeperReq):
    clicked_set = {w.strip().lower() for w in req.clicked_lemmas if w.strip()}
    with get_conn() as conn:
        chapter = conn.execute(
            "SELECT * FROM chapters WHERE id = ?", (chapter_id,)
        ).fetchone()
        if not chapter:
            raise HTTPException(status_code=404, detail="Chapter not found")

        rows = conn.execute(
            "SELECT lemma, freq, context_sentence FROM chapter_targets WHERE chapter_id = ?",
            (chapter_id,),
        ).fetchall()
        scored = []
        for r in rows:
            lemma = r["lemma"]
            is_clicked = lemma in clicked_set
            prob = 0.1 if is_clicked else 0.85
            existing = get_vocab(conn, lemma)
            upsert_vocab(
                conn,
                lemma=lemma,
                prob=prob,
                level=0 if is_clicked else max(existing["level"] if existing else 0, 2),
                next_review_chapter=chapter_id if is_clicked else (existing["next_review_chapter"] if existing else 0),
            )
            if is_clicked:
                log_interaction(conn, chapter_id, lemma, "minesweeper", "click_lookup")
            scored.append(
                {
                    "lemma": lemma,
                    "freq": r["freq"],
                    "context_sentence": r["context_sentence"],
                    "is_clicked": is_clicked,
                    "impact": (1.0 - prob) * r["freq"],
                }
            )

        scored.sort(key=lambda x: (-x["impact"], -x["freq"]))
        top12 = scored[:12]
        top12_set = {x["lemma"] for x in top12}
        for item in scored:
            if item["lemma"] not in top12_set:
                conn.execute(
                    "DELETE FROM chapter_targets WHERE chapter_id = ? AND lemma = ?",
                    (chapter_id, item["lemma"]),
                )

    setup = await generate_chapter_setup(chapter["title"], chapter["content"], top12)
    summary = setup.get("summary", chapter["title"])
    clusters = setup.get("clusters", {})

    with get_conn() as conn:
        conn.execute("UPDATE chapters SET summary = ? WHERE id = ?", (summary, chapter_id))
        for item in top12:
            conn.execute(
                """
                UPDATE chapter_targets
                SET cluster_tag = ?, is_minesweeper_clicked = ?, status = 'pending'
                WHERE chapter_id = ? AND lemma = ?
                """,
                (
                    clusters.get(item["lemma"], "核心词汇"),
                    1 if item["is_clicked"] else 0,
                    chapter_id,
                    item["lemma"],
                ),
            )
        conn.execute("DELETE FROM chat_turns WHERE chapter_id = ?", (chapter_id,))
        targets = _get_targets_with_vocab(conn, chapter_id)

    return {
        "chapter_id": chapter_id,
        "summary": summary,
        "targets": targets,
        "progress": _compute_progress(targets),
    }


@app.post("/api/chat/start")
async def chat_start(req: ChatStartReq):
    with get_conn() as conn:
        chapter = conn.execute(
            "SELECT * FROM chapters WHERE id = ?", (req.chapter_id,)
        ).fetchone()
        if not chapter:
            raise HTTPException(status_code=404, detail="Chapter not found")
        if req.reset:
            conn.execute("DELETE FROM chat_turns WHERE chapter_id = ?", (req.chapter_id,))

        targets = _get_targets_with_vocab(conn, req.chapter_id)
        target_set = {t["lemma"] for t in targets}
        review_rows = conn.execute(
            """
            SELECT lemma FROM user_vocab
            WHERE next_review_chapter > 0 AND next_review_chapter <= ? AND prob < 0.85
            ORDER BY prob ASC LIMIT 6
            """,
            (req.chapter_id,),
        ).fetchall()
        review_words = [r["lemma"] for r in review_rows if r["lemma"] not in target_set][:2]

        existing_turns = conn.execute(
            "SELECT * FROM chat_turns WHERE chapter_id = ? ORDER BY id ASC",
            (req.chapter_id,),
        ).fetchall()
        if existing_turns:
            return {
                "turns": [
                    {
                        "id": t["id"],
                        "role": t["role"],
                        "content": t["content"],
                        "embedded_lemmas": json.loads(t["embedded_lemmas"]),
                    }
                    for t in existing_turns
                ],
                "targets": targets,
                "progress": _compute_progress(targets),
            }

    active = [t for t in targets if t["level"] < 2][:6] or targets[:6]
    opening = await generate_opening_turn(
        chapter["title"], chapter["summary"] or chapter["title"], active, review_words
    )
    embedded = [w.lower() for w in opening.get("embedded_lemmas", [])]

    with get_conn() as conn:
        conn.execute(
            "INSERT INTO chat_turns (chapter_id, role, content, embedded_lemmas) VALUES (?, 'coach', ?, ?)",
            (req.chapter_id, opening.get("reply", ""), json.dumps(embedded)),
        )
        for lemma in embedded:
            existing = get_vocab(conn, lemma)
            upsert_vocab(
                conn,
                lemma,
                prob=existing["prob"] if existing else 0.1,
                level=max(existing["level"] if existing else 0, 1),
            )
            conn.execute(
                "UPDATE chapter_targets SET status = 'preheated' WHERE chapter_id = ? AND lemma = ? AND status = 'pending'",
                (req.chapter_id, lemma),
            )
        turns = conn.execute(
            "SELECT * FROM chat_turns WHERE chapter_id = ? ORDER BY id ASC",
            (req.chapter_id,),
        ).fetchall()
        targets = _get_targets_with_vocab(conn, req.chapter_id)

    return {
        "turns": [
            {
                "id": t["id"],
                "role": t["role"],
                "content": t["content"],
                "embedded_lemmas": json.loads(t["embedded_lemmas"]),
            }
            for t in turns
        ],
        "targets": targets,
        "progress": _compute_progress(targets),
    }


@app.post("/api/chat/reply")
async def chat_reply(req: ChatReplyReq):
    with get_conn() as conn:
        chapter = conn.execute(
            "SELECT * FROM chapters WHERE id = ?", (req.chapter_id,)
        ).fetchone()
        if not chapter:
            raise HTTPException(status_code=404, detail="Chapter not found")
        turns = conn.execute(
            "SELECT * FROM chat_turns WHERE chapter_id = ? ORDER BY id ASC",
            (req.chapter_id,),
        ).fetchall()
        targets = _get_targets_with_vocab(conn, req.chapter_id)
        conn.execute(
            "INSERT INTO chat_turns (chapter_id, role, content, embedded_lemmas) VALUES (?, 'user', ?, '[]')",
            (req.chapter_id, req.message.strip()),
        )

    last_coach = next((t for t in reversed(turns) if t["role"] == "coach"), None)
    prev_targets = json.loads(last_coach["embedded_lemmas"]) if last_coach else []
    history = [{"role": t["role"], "content": t["content"]} for t in turns]
    remaining = [t for t in targets if t["level"] < 2]
    all_lemmas = [t["lemma"] for t in targets]

    res = await generate_reply_and_judge(
        chapter["title"],
        chapter["summary"] or chapter["title"],
        history,
        req.message.strip(),
        prev_targets,
        remaining,
        all_lemmas,
    )

    valid_set = set(all_lemmas)
    missed = {w.lower() for w in res.get("missed_lemmas", []) if w.lower() in valid_set}
    produced = {
        w.lower() for w in res.get("produced_lemmas", []) if w.lower() in valid_set
    }
    for tok in re.findall(r"[A-Za-z]{3,}", req.message):
        lem = lemmatize_single(tok)
        if lem in valid_set and lem not in missed:
            produced.add(lem)
    understood = {
        w.lower()
        for w in res.get("understood_lemmas", [])
        if w.lower() in valid_set and w.lower() not in missed
    }
    embedded = [w.lower() for w in res.get("embedded_lemmas", []) if w.lower() in valid_set]

    with get_conn() as conn:
        for lemma in understood:
            ex = get_vocab(conn, lemma)
            upsert_vocab(conn, lemma, (ex["prob"] if ex else 0.1) + 0.20, level=max(ex["level"] if ex else 0, 2))
            log_interaction(conn, req.chapter_id, lemma, "chat", "chat_understood")
        for lemma in missed:
            ex = get_vocab(conn, lemma)
            upsert_vocab(conn, lemma, (ex["prob"] if ex else 0.3) - 0.25, level=1)
            log_interaction(conn, req.chapter_id, lemma, "chat", "chat_missed")
        for lemma in produced:
            ex = get_vocab(conn, lemma)
            upsert_vocab(conn, lemma, (ex["prob"] if ex else 0.3) + 0.35, level=3)
            conn.execute(
                "UPDATE chapter_targets SET status = 'mastered' WHERE chapter_id = ? AND lemma = ?",
                (req.chapter_id, lemma),
            )
            log_interaction(conn, req.chapter_id, lemma, "chat", "chat_produced")

        conn.execute(
            "INSERT INTO chat_turns (chapter_id, role, content, embedded_lemmas) VALUES (?, 'coach', ?, ?)",
            (req.chapter_id, res.get("reply", ""), json.dumps(embedded)),
        )
        for lemma in embedded:
            ex = get_vocab(conn, lemma)
            upsert_vocab(conn, lemma, ex["prob"] if ex else 0.1, level=max(ex["level"] if ex else 0, 1))
            conn.execute(
                "UPDATE chapter_targets SET status = 'preheated' WHERE chapter_id = ? AND lemma = ? AND status = 'pending'",
                (req.chapter_id, lemma),
            )

        updated_turns = conn.execute(
            "SELECT * FROM chat_turns WHERE chapter_id = ? ORDER BY id ASC",
            (req.chapter_id,),
        ).fetchall()
        updated_targets = _get_targets_with_vocab(conn, req.chapter_id)

    return {
        "turns": [
            {
                "id": t["id"],
                "role": t["role"],
                "content": t["content"],
                "embedded_lemmas": json.loads(t["embedded_lemmas"]),
            }
            for t in updated_turns
        ],
        "targets": updated_targets,
        "progress": _compute_progress(updated_targets),
    }


@app.post("/api/chat/lookup")
async def chat_lookup(req: LookupReq):
    lemma = lemmatize_single(req.word)
    with get_conn() as conn:
        ex = get_vocab(conn, lemma)
        next_prob = clamp_prob((ex["prob"] if ex else 0.5) - 0.50)
        upsert_vocab(conn, lemma, next_prob, level=min(ex["level"] if ex else 0, 1))
        log_interaction(conn, req.chapter_id, lemma, "chat", "click_lookup")
        targets = _get_targets_with_vocab(conn, req.chapter_id)
    definition = await lookup_word_context(req.word, lemma, req.sentence or req.word)
    return {
        "definition": definition,
        "targets": targets,
        "progress": _compute_progress(targets),
    }


@app.get("/api/tts")
async def tts_stream(text: str = Query(..., min_length=1, max_length=900)):
    communicate = edge_tts.Communicate(text.strip(), voice="en-US-AriaNeural")
    buf = io.BytesIO()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            buf.write(chunk["data"])
    buf.seek(0)
    return StreamingResponse(buf, media_type="audio/mpeg")


@app.get("/api/chapters/{chapter_id}/read")
async def read_chapter(chapter_id: int):
    with get_conn() as conn:
        chapter = conn.execute(
            "SELECT id, title, content, created_at FROM chapters WHERE id = ?",
            (chapter_id,),
        ).fetchone()
        if not chapter:
            raise HTTPException(status_code=404, detail="Chapter not found")
    return dict(chapter)


@app.post("/api/read/lookup")
async def read_lookup(req: LookupReq):
    lemma = lemmatize_single(req.word)
    with get_conn() as conn:
        upsert_vocab(
            conn,
            lemma=lemma,
            prob=0.1,
            level=0,
            next_review_chapter=req.chapter_id + 1,
        )
        log_interaction(conn, req.chapter_id, lemma, "read", "click_lookup")
    definition = await lookup_word_context(req.word, lemma, req.sentence or req.word)
    return {"definition": definition, "prob": 0.1, "next_review_chapter": req.chapter_id + 1}


@app.post("/api/chapters/{chapter_id}/finish")
async def finish_chapter(chapter_id: int, req: FinishReq):
    with get_conn() as conn:
        clicked_rows = conn.execute(
            "SELECT DISTINCT lemma FROM interaction_logs WHERE chapter_id = ? AND stage = 'read' AND action = 'click_lookup'",
            (chapter_id,),
        ).fetchall()
        clicked_set = {r["lemma"] for r in clicked_rows}
        targets = _get_targets_with_vocab(conn, chapter_id)
        preheated = [t for t in targets if t["status"] != "pending" or t["level"] >= 1]

        transferred = []
        for t in preheated:
            if t["lemma"] in clicked_set:
                continue
            next_prob = clamp_prob(t["prob"] + 0.30)
            next_stab = round(min(32.0, t["stability"] * 2.0), 2)
            next_rev = chapter_id + max(2, round(next_stab * 2))
            upsert_vocab(conn, t["lemma"], next_prob, level=max(t["level"], 2), stability=next_stab, next_review_chapter=next_rev)
            conn.execute(
                "UPDATE chapter_targets SET status = 'mastered' WHERE chapter_id = ? AND lemma = ?",
                (chapter_id, t["lemma"]),
            )
            log_interaction(conn, chapter_id, t["lemma"], "read", "read_passed")
            transferred.append({"lemma": t["lemma"], "prob": next_prob, "stability": next_stab, "next_review_chapter": next_rev})

    return {
        "chapter_id": chapter_id,
        "feeling": req.feeling,
        "transferred_words": transferred,
        "stumbled_words": sorted(clicked_set),
    }
