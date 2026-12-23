import json
import os
from typing import Any

from dotenv import load_dotenv
from openai import AsyncOpenAI

load_dotenv()

API_KEY = os.getenv("API_KEY", "")
BASE_URL = os.getenv("BASE_URL", "https://api.openai.com/v1")
MODEL_NAME = os.getenv("MODEL_NAME", "gpt-4o-mini")

client = AsyncOpenAI(api_key=API_KEY, base_url=BASE_URL)
_lookup_cache: dict[str, dict[str, str]] = {}


def _parse_json(raw: str) -> dict[str, Any]:
    cleaned = raw.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("\n", 1)[-1]
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3]
    return json.loads(cleaned.strip())


async def generate_chapter_setup(
    title: str, content: str, targets: list[dict[str, Any]]
) -> dict[str, Any]:
    excerpt = content[:5000]
    words_block = "\n".join(
        f"- {t['lemma']}: {t['context_sentence']}" for t in targets
    )
    resp = await client.chat.completions.create(
        model=MODEL_NAME,
        response_format={"type": "json_object"},
        messages=[
            {
                "role": "system",
                "content": (
                    "Write a 1-2 sentence spoiler-free chapter teaser in natural, conversational Chinese "
                    "(<= 65 Chinese chars, vivid and easy to understand in 3 seconds, zero stiff academic translation). "
                    "Also assign each target word a 2-4 Chinese char semantic cluster_tag. "
                    'Return JSON: {"summary": "...", "clusters": {"lemma": "标签"}}'
                ),
            },
            {
                "role": "user",
                "content": f"Title: {title}\n\nExcerpt:\n{excerpt}\n\nWords:\n{words_block}",
            },
        ],
    )
    return _parse_json(resp.choices[0].message.content or "{}")


async def generate_opening_turn(
    title: str, summary: str, targets: list[dict[str, Any]], review_words: list[str]
) -> dict[str, Any]:
    target_lines = "\n".join(
        f"- {t['lemma']} (context: {t['context_sentence']})" for t in targets[:6]
    )
    review_hint = (
        f"\nReview words from prior chapters (mix 1 if natural): {', '.join(review_words)}"
        if review_words
        else ""
    )
    resp = await client.chat.completions.create(
        model=MODEL_NAME,
        response_format={"type": "json_object"},
        messages=[
            {
                "role": "system",
                "content": (
                    "You are a warm, witty human friend chatting in English before the user reads a book chapter. "
                    "Keep replies to 2-4 natural English sentences. Never spoil the plot. "
                    "Naturally embed 1-2 target words with contextual scaffolding (appositive, analogy, or everyday contrast) "
                    "so the user can guess the meaning without a dictionary. End with one casual question. "
                    'Return strict JSON: {"reply": "...", "embedded_lemmas": ["word1"]}'
                ),
            },
            {
                "role": "user",
                "content": f"Chapter: {title}\nBackdrop: {summary}\nTargets:\n{target_lines}{review_hint}",
            },
        ],
    )
    return _parse_json(resp.choices[0].message.content or "{}")


async def generate_reply_and_judge(
    title: str,
    summary: str,
    history: list[dict[str, str]],
    user_message: str,
    previous_targets: list[str],
    remaining_targets: list[dict[str, Any]],
    all_target_lemmas: list[str],
) -> dict[str, Any]:
    transcript = "\n".join(
        f"{'Coach' if m['role'] == 'coach' else 'User'}: {m['content']}"
        for m in history[-10:]
    )
    next_pool = "\n".join(
        f"- {t['lemma']} (level={t['level']}, ctx={t['context_sentence']})"
        for t in remaining_targets[:6]
    )
    resp = await client.chat.completions.create(
        model=MODEL_NAME,
        response_format={"type": "json_object"},
        messages=[
            {
                "role": "system",
                "content": (
                    "Perform two tasks in one JSON response:\n"
                    "1) Silent Judge on User's latest message: identify understood_lemmas (from previous_targets), "
                    "missed_lemmas (from previous_targets), and produced_lemmas (from all_target_lemmas actively used by user).\n"
                    "2) Natural Coach reply: 2-4 warm English sentences, no spoilers, weave 1-2 words from next_pool "
                    "with clear contextual scaffolding (analogy/appositive), end with a relaxed question.\n"
                    'Return JSON: {"reply": "...", "embedded_lemmas": [], "understood_lemmas": [], '
                    '"missed_lemmas": [], "produced_lemmas": []}'
                ),
            },
            {
                "role": "user",
                "content": (
                    f"Chapter: {title}\nBackdrop: {summary}\n\nHistory:\n{transcript}\n"
                    f"User: {user_message}\n\n"
                    f"previous_targets: {previous_targets}\n"
                    f"all_target_lemmas: {all_target_lemmas}\n"
                    f"next_pool:\n{next_pool}"
                ),
            },
        ],
    )
    return _parse_json(resp.choices[0].message.content or "{}")


async def lookup_word_context(word: str, lemma: str, sentence: str) -> dict[str, str]:
    key = f"{lemma}::{sentence[:120]}"
    if key in _lookup_cache:
        return {**_lookup_cache[key], "word": word}

    resp = await client.chat.completions.create(
        model=MODEL_NAME,
        response_format={"type": "json_object"},
        messages=[
            {
                "role": "system",
                "content": (
                    "Return the concise contextual Chinese meaning of the English word in the given sentence. "
                    'JSON format: {"pos": "v.", "meaning_zh": "2-8字核心释义", "nuance_zh": "一句话语境解释"}'
                ),
            },
            {
                "role": "user",
                "content": f'Word: "{word}" (lemma: "{lemma}")\nSentence: "{sentence[:400]}"',
            },
        ],
    )
    parsed = _parse_json(resp.choices[0].message.content or "{}")
    result = {
        "word": word,
        "lemma": lemma,
        "pos": parsed.get("pos", ""),
        "meaning_zh": parsed.get("meaning_zh", "语境释义"),
        "nuance_zh": parsed.get("nuance_zh", ""),
    }
    _lookup_cache[key] = result
    return result
