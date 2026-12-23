import re
from collections import defaultdict
from typing import Any

import spacy

try:
    nlp = spacy.load("en_core_web_sm")
except OSError as exc:
    raise RuntimeError(
        "spaCy model 'en_core_web_sm' not found. Run: python -m spacy download en_core_web_sm"
    ) from exc

# Built-in curated ~800 basic common English words + stopwords
BASIC_800_WORDS: set[str] = {
    "a", "about", "above", "across", "act", "action", "active", "activity", "add", "afraid",
    "after", "again", "against", "age", "ago", "agree", "air", "all", "allow", "almost",
    "alone", "along", "already", "also", "although", "always", "am", "among", "amount", "an",
    "and", "angry", "animal", "another", "answer", "any", "anyone", "anything", "appear", "apple",
    "are", "area", "arm", "army", "around", "arrive", "art", "as", "ask", "at",
    "attack", "aunt", "autumn", "away", "baby", "back", "bad", "bag", "ball", "bank",
    "base", "basket", "bath", "be", "bean", "bear", "beautiful", "because", "become", "bed",
    "bedroom", "before", "begin", "behave", "behind", "believe", "bell", "below", "beside", "best",
    "better", "between", "big", "bird", "birth", "birthday", "bit", "bite", "black", "bleed",
    "block", "blood", "blow", "blue", "board", "boat", "body", "boil", "bone", "book",
    "border", "born", "borrow", "both", "bottle", "bottom", "bowl", "box", "boy", "branch",
    "brave", "bread", "break", "breakfast", "breathe", "bridge", "bright", "bring", "brother", "brown",
    "brush", "build", "burn", "bus", "business", "busy", "but", "buy", "by", "cake",
    "call", "can", "candle", "cap", "car", "card", "care", "careful", "careless", "carry",
    "case", "cat", "catch", "central", "century", "certain", "chair", "chance", "change", "chase",
    "cheap", "cheese", "chicken", "child", "chocolate", "choice", "choose", "circle", "city", "class",
    "clean", "clear", "clever", "climb", "clock", "close", "cloth", "clothes", "cloud", "cloudy",
    "coat", "coffee", "coin", "cold", "collect", "color", "colour", "comb", "come", "comfortable",
    "common", "compare", "complete", "computer", "condition", "continue", "control", "cook", "cool", "copper",
    "corn", "corner", "correct", "cost", "contain", "count", "country", "course", "cover", "crash",
    "cross", "cry", "cup", "cupboard", "cut", "dance", "danger", "dangerous", "dark", "daughter",
    "day", "dead", "decide", "decrease", "deep", "deer", "depend", "desk", "destroy", "develop",
    "die", "different", "difficult", "dinner", "direction", "dirty", "discover", "dish", "do", "dog",
    "door", "double", "down", "draw", "dream", "dress", "drink", "drive", "drop", "dry",
    "duck", "during", "dust", "duty", "each", "ear", "early", "earn", "earth", "east",
    "easy", "eat", "education", "effect", "egg", "eight", "either", "electric", "elephant", "else",
    "empty", "end", "enemy", "enjoy", "enough", "enter", "equal", "entrance", "escape", "even",
    "evening", "event", "ever", "every", "everyone", "everything", "exact", "examination", "example", "except",
    "excited", "exercise", "expect", "expensive", "explain", "extremely", "eye", "face", "fact", "fail",
    "fall", "false", "family", "famous", "far", "farm", "fast", "fat", "father", "fault",
    "fear", "feed", "feel", "female", "fever", "few", "fight", "fill", "film", "find",
    "fine", "finger", "finish", "fire", "first", "fish", "fit", "five", "fix", "flag",
    "flat", "float", "floor", "flour", "flower", "fly", "fold", "follow", "food", "fool",
    "foot", "football", "for", "force", "foreign", "forest", "forget", "forgive", "fork", "form",
    "fox", "four", "free", "freedom", "freeze", "fresh", "friend", "friendly", "from", "front",
    "fruit", "full", "fun", "funny", "furniture", "further", "future", "game", "garden", "gate",
    "general", "gentleman", "get", "gift", "girl", "give", "glad", "glass", "go", "goat",
    "god", "gold", "good", "goodbye", "grandfather", "grandmother", "grass", "grave", "gray", "great",
    "green", "grey", "ground", "group", "grow", "guess", "guest", "gun", "hair", "half",
    "hall", "hammer", "hand", "happen", "happy", "hard", "hat", "hate", "have", "he",
    "head", "healthy", "hear", "heavy", "heart", "heaven", "height", "hello", "help", "hen",
    "her", "here", "hers", "herself", "hide", "high", "hill", "him", "himself", "his",
    "hit", "hobby", "hold", "hole", "holiday", "home", "hope", "horse", "hospital", "hot",
    "hotel", "hour", "house", "how", "however", "hundred", "hungry", "hurry", "hurt", "husband",
    "i", "ice", "idea", "if", "ill", "important", "in", "increase", "inside", "into",
    "introduce", "invent", "iron", "island", "it", "its", "itself", "jelly", "job", "join",
    "juice", "jump", "just", "keep", "key", "kill", "kind", "king", "kitchen", "knee",
    "knife", "knock", "know", "ladder", "lady", "lamp", "land", "large", "last", "late",
    "lately", "laugh", "lazy", "lead", "leaf", "learn", "leave", "leg", "lend", "length",
    "less", "lesson", "let", "letter", "library", "lie", "life", "light", "like", "lion",
    "lip", "list", "listen", "little", "live", "lock", "lonely", "long", "look", "lose",
    "lot", "love", "low", "lower", "luck", "machine", "main", "make", "male", "man",
    "many", "map", "mark", "market", "marry", "matter", "may", "me", "meal", "mean",
    "measure", "meat", "medicine", "meet", "member", "mention", "method", "middle", "might", "milk",
    "million", "mind", "minute", "miss", "mistake", "mix", "model", "modern", "moment", "money",
    "monkey", "month", "moon", "more", "morning", "most", "mother", "mountain", "mouth", "move",
    "much", "music", "must", "my", "myself", "name", "narrow", "nation", "nature", "near",
    "nearly", "neck", "need", "needle", "neighbor", "neighbour", "neither", "net", "never", "new",
    "news", "newspaper", "next", "nice", "night", "nine", "no", "noble", "noise", "none",
    "nor", "north", "nose", "not", "nothing", "notice", "now", "number", "obey", "object",
    "ocean", "of", "off", "offer", "office", "often", "oil", "old", "on", "once",
    "one", "only", "open", "opposite", "or", "orange", "order", "other", "our", "ours",
    "ourselves", "out", "outside", "over", "own", "page", "pain", "paint", "pair", "pan",
    "paper", "parent", "park", "part", "partner", "party", "pass", "past", "path", "pay",
    "peace", "pen", "pencil", "people", "pepper", "per", "perfect", "period", "person", "petrol",
    "photograph", "piano", "pick", "picture", "piece", "pig", "pin", "pink", "place", "plane",
    "plant", "plastic", "plate", "play", "please", "pleased", "plenty", "pocket", "point", "poison",
    "police", "polite", "pool", "poor", "popular", "position", "possible", "potato", "pour", "power",
    "present", "press", "pretty", "prevent", "price", "prince", "prison", "private", "prize", "probably",
    "problem", "produce", "promise", "proper", "protect", "provide", "public", "pull", "punish", "pupil",
    "push", "put", "queen", "question", "quick", "quiet", "quite", "radio", "rain", "rainy",
    "raise", "reach", "read", "ready", "real", "really", "receive", "record", "red", "remember",
    "remind", "remove", "rent", "repair", "repeat", "reply", "report", "rest", "restaurant", "result",
    "return", "rice", "rich", "ride", "right", "ring", "rise", "road", "rob", "rock",
    "room", "round", "rubber", "rude", "rule", "ruler", "run", "rush", "sad", "safe",
    "sail", "salt", "same", "sand", "save", "say", "school", "science", "scissors", "search",
    "seat", "second", "see", "seem", "sell", "send", "sentence", "serve", "seven", "several",
    "sex", "shade", "shadow", "shake", "shall", "shape", "share", "sharp", "she", "sheep",
    "sheet", "shelf", "shine", "ship", "shirt", "shoe", "shoot", "shop", "short", "should",
    "shoulder", "shout", "show", "sick", "side", "signal", "silence", "silly", "silver", "similar",
    "simple", "since", "sing", "single", "sink", "sir", "sister", "sit", "six", "size",
    "skill", "skin", "skirt", "sky", "sleep", "slip", "slow", "small", "smell", "smile",
    "smoke", "snow", "so", "soap", "sock", "soft", "some", "someone", "something", "sometimes",
    "son", "soon", "sorry", "sound", "soup", "south", "space", "speak", "special", "speed",
    "spell", "spend", "spoon", "sport", "spread", "spring", "square", "stamp", "stand", "star",
    "start", "station", "stay", "steal", "steam", "step", "still", "stomach", "stone", "stop",
    "store", "storm", "story", "strange", "street", "strong", "structure", "student", "study", "stupid",
    "subject", "substance", "successful", "such", "sudden", "sugar", "suitable", "summer", "sun", "sunny",
    "support", "sure", "surprise", "sweet", "swim", "sword", "table", "take", "talk", "tall",
    "taste", "taxi", "tea", "teach", "team", "tear", "telephone", "television", "tell", "ten",
    "tennis", "terrible", "test", "than", "thank", "that", "the", "their", "theirs", "them",
    "themselves", "then", "there", "therefore", "these", "they", "thick", "thin", "thing", "think",
    "third", "this", "those", "though", "thousand", "threat", "three", "through", "throw", "tidy",
    "tie", "time", "title", "to", "today", "toe", "together", "tomorrow", "tonight", "too",
    "tool", "tooth", "top", "total", "touch", "town", "train", "tram", "travel", "tree",
    "trouble", "true", "trust", "try", "turn", "twice", "two", "type", "ugly", "uncle",
    "under", "understand", "unit", "until", "up", "upon", "us", "use", "useful", "usual",
    "usually", "vegetable", "very", "village", "voice", "visit", "wait", "wake", "walk", "wall",
    "want", "war", "warm", "wash", "waste", "watch", "water", "way", "we", "weak",
    "wear", "weather", "wedding", "week", "weight", "welcome", "well", "west", "wet", "what",
    "wheel", "when", "where", "which", "while", "white", "who", "whole", "whom", "whose",
    "why", "wide", "wife", "wild", "will", "win", "wind", "window", "wine", "winter",
    "wire", "wise", "wish", "with", "without", "woman", "wonder", "word", "work", "world",
    "worry", "would", "write", "wrong", "year", "yellow", "yes", "yesterday", "yet", "you",
    "young", "your", "yours", "yourself", "zero", "zoo",
}

NER_EXCLUDE_LABELS = {"PERSON", "GPE", "LOC", "FAC", "ORG"}


def lemmatize_single(word: str) -> str:
    cleaned = re.sub(r"^[^a-zA-Z]+|[^a-zA-Z]+$", "", word).lower()
    if not cleaned:
        return ""
    doc = nlp(cleaned)
    for token in doc:
        if token.is_alpha:
            return token.lemma_.lower()
    return cleaned


def extract_candidates(content: str, max_candidates: int = 50) -> list[dict[str, Any]]:
    doc = nlp(content)
    entity_token_indices: set[int] = set()
    for ent in doc.ents:
        if ent.label_ in NER_EXCLUDE_LABELS:
            for tok in ent:
                entity_token_indices.add(tok.i)

    freq_map: dict[str, int] = defaultdict(int)
    sentence_map: dict[str, str] = {}

    for sent in doc.sents:
        sent_text = " ".join(sent.text.strip().split())
        for tok in sent:
            if tok.i in entity_token_indices:
                continue
            if not tok.is_alpha or tok.is_stop or tok.pos_ == "PROPN":
                continue
            lemma = tok.lemma_.lower().strip()
            if len(lemma) < 3 or lemma in BASIC_800_WORDS:
                continue
            freq_map[lemma] += 1
            if lemma not in sentence_map or (
                len(sentence_map[lemma]) < 35 and 35 <= len(sent_text) <= 220
            ):
                sentence_map[lemma] = sent_text[:260]

    ranked = sorted(freq_map.items(), key=lambda x: (-x[1], -len(x[0])))[:max_candidates]
    return [
        {"lemma": lemma, "freq": freq, "context_sentence": sentence_map.get(lemma, "")}
        for lemma, freq in ranked
    ]
