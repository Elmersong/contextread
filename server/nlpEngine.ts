import nlp from "compromise";

/**
 * Curated ~800 high-frequency English stopwords & basic everyday vocabulary.
 * Words in this set are filtered out during Stage A Minesweeper candidate extraction.
 */
export const BASIC_800_WORDS: ReadonlySet<string> = new Set([
  "a", "about", "above", "across", "act", "action", "active", "activity", "add", "afraid",
  "after", "again", "against", "age", "ago", "agree", "air", "all", "allow", "almost",
  "alone", "along", "already", "also", "although", "always", "am", "among", "amount", "an",
  "and", "angry", "animal", "another", "answer", "any", "anyone", "anything", "appear", "apple",
  "are", "area", "arm", "army", "around", "arrive", "art", "as", "ask", "at",
  "attack", "aunt", "autumn", "away", "baby", "back", "bad", "bag", "ball", "bank",
  "base", "basket", "bath", "be", "bean", "bear", "beautiful", "became", "because", "become",
  "bed", "bedroom", "been", "before", "begin", "behave", "behind", "being", "believe", "bell",
  "below", "beside", "best", "better", "between", "big", "bird", "birth", "birthday", "bit",
  "bite", "black", "bleed", "block", "blood", "blow", "blue", "board", "boat", "body",
  "boil", "bone", "book", "border", "born", "borrow", "both", "bottle", "bottom", "bowl",
  "box", "boy", "branch", "brave", "bread", "break", "breakfast", "breathe", "bridge", "bright",
  "bring", "brother", "brown", "brush", "build", "burn", "bus", "business", "busy", "but",
  "buy", "by", "cake", "call", "came", "can", "candle", "cap", "car", "card",
  "care", "careful", "careless", "carry", "case", "cat", "catch", "central", "century", "certain",
  "chair", "chance", "change", "chase", "cheap", "cheese", "chicken", "child", "children", "chocolate",
  "choice", "choose", "circle", "city", "class", "clean", "clear", "clever", "climb", "clock",
  "close", "cloth", "clothes", "cloud", "cloudy", "coat", "coffee", "coin", "cold", "collect",
  "color", "colour", "comb", "come", "comfortable", "common", "compare", "complete", "computer", "condition",
  "continue", "control", "cook", "cool", "copper", "corn", "corner", "correct", "cost", "contain",
  "count", "country", "course", "cover", "crash", "cross", "cry", "cup", "cupboard", "cut",
  "dance", "danger", "dangerous", "dark", "daughter", "day", "dead", "decide", "decrease", "deep",
  "deer", "depend", "desk", "destroy", "develop", "did", "die", "different", "difficult", "dinner",
  "direction", "dirty", "discover", "dish", "do", "does", "dog", "done", "door", "double",
  "down", "draw", "dream", "dress", "drink", "drive", "drop", "dry", "duck", "during",
  "dust", "duty", "each", "ear", "early", "earn", "earth", "east", "easy", "eat",
  "education", "effect", "egg", "eight", "either", "electric", "elephant", "else", "empty", "end",
  "enemy", "enjoy", "enough", "enter", "equal", "entrance", "escape", "even", "evening", "event",
  "ever", "every", "everyone", "everything", "exact", "examination", "example", "except", "excited", "exercise",
  "expect", "expensive", "explain", "extremely", "eye", "face", "fact", "fail", "fall", "false",
  "family", "famous", "far", "farm", "fast", "fat", "father", "fault", "fear", "feed",
  "feel", "female", "fever", "few", "fight", "fill", "film", "find", "fine", "finger",
  "finish", "fire", "first", "fish", "fit", "five", "fix", "flag", "flat", "float",
  "floor", "flour", "flower", "fly", "fold", "follow", "food", "fool", "foot", "football",
  "for", "force", "foreign", "forest", "forget", "forgive", "fork", "form", "fox", "four",
  "free", "freedom", "freeze", "fresh", "friend", "friendly", "from", "front", "fruit", "full",
  "fun", "funny", "furniture", "further", "future", "game", "garden", "gate", "gave", "general",
  "gentleman", "get", "gift", "girl", "give", "glad", "glass", "go", "goat", "god",
  "gold", "gone", "good", "goodbye", "got", "grandfather", "grandmother", "grass", "grave", "gray",
  "great", "green", "grey", "ground", "group", "grow", "guess", "guest", "gun", "had",
  "hair", "half", "hall", "hammer", "hand", "happen", "happy", "hard", "has", "hat",
  "hate", "have", "he", "head", "healthy", "hear", "heavy", "heart", "heaven", "height",
  "hello", "help", "hen", "her", "here", "hers", "herself", "hide", "high", "hill",
  "him", "himself", "his", "hit", "hobby", "hold", "hole", "holiday", "home", "hope",
  "horse", "hospital", "hot", "hotel", "hour", "house", "how", "however", "hundred", "hungry",
  "hurry", "hurt", "husband", "i", "ice", "idea", "if", "ill", "important", "in",
  "increase", "inside", "into", "introduce", "invent", "iron", "is", "island", "it", "its",
  "itself", "jelly", "job", "join", "juice", "jump", "just", "keep", "key", "kill",
  "kind", "king", "kitchen", "knee", "knife", "knock", "know", "known", "ladder", "lady",
  "lamp", "land", "large", "last", "late", "lately", "laugh", "lazy", "lead", "leaf",
  "learn", "leave", "left", "leg", "lend", "length", "less", "lesson", "let", "letter",
  "library", "lie", "life", "light", "like", "lion", "lip", "list", "listen", "little",
  "live", "lock", "lonely", "long", "look", "lose", "lot", "love", "low", "lower",
  "luck", "machine", "made", "main", "make", "male", "man", "many", "map", "mark",
  "market", "marry", "matter", "may", "me", "meal", "mean", "measure", "meat", "medicine",
  "meet", "member", "mention", "method", "middle", "might", "milk", "million", "mind", "minute",
  "miss", "mistake", "mix", "model", "modern", "moment", "money", "monkey", "month", "moon",
  "more", "morning", "most", "mother", "mountain", "mouth", "move", "much", "music", "must",
  "my", "myself", "name", "narrow", "nation", "nature", "near", "nearly", "neck", "need",
  "needle", "neighbor", "neighbour", "neither", "net", "never", "new", "news", "newspaper", "next",
  "nice", "night", "nine", "no", "noble", "noise", "none", "nor", "north", "nose",
  "not", "nothing", "notice", "now", "number", "obey", "object", "ocean", "of", "off",
  "offer", "office", "often", "oil", "old", "on", "once", "one", "only", "open",
  "opposite", "or", "orange", "order", "other", "our", "ours", "ourselves", "out", "outside",
  "over", "own", "page", "pain", "paint", "pair", "pan", "paper", "parent", "park",
  "part", "partner", "party", "pass", "past", "path", "pay", "peace", "pen", "pencil",
  "people", "pepper", "per", "perfect", "period", "person", "petrol", "photograph", "piano", "pick",
  "picture", "piece", "pig", "pin", "pink", "place", "plane", "plant", "plastic", "plate",
  "play", "please", "pleased", "plenty", "pocket", "point", "poison", "police", "polite", "pool",
  "poor", "popular", "position", "possible", "potato", "pour", "power", "present", "press", "pretty",
  "prevent", "price", "prince", "prison", "private", "prize", "probably", "problem", "produce", "promise",
  "proper", "protect", "provide", "public", "pull", "punish", "pupil", "push", "put", "queen",
  "question", "quick", "quiet", "quite", "radio", "rain", "rainy", "raise", "reach", "read",
  "ready", "real", "really", "receive", "record", "red", "remember", "remind", "remove", "rent",
  "repair", "repeat", "reply", "report", "rest", "restaurant", "result", "return", "rice", "rich",
  "ride", "right", "ring", "rise", "road", "rob", "rock", "room", "round", "rubber",
  "rude", "rule", "ruler", "run", "rush", "sad", "safe", "said", "sail", "salt",
  "same", "sand", "save", "saw", "say", "school", "science", "scissors", "search", "seat",
  "second", "see", "seem", "sell", "send", "sentence", "serve", "seven", "several", "sex",
  "shade", "shadow", "shake", "shall", "shape", "share", "sharp", "she", "sheep", "sheet",
  "shelf", "shine", "ship", "shirt", "shoe", "shoot", "shop", "short", "should", "shoulder",
  "shout", "show", "sick", "side", "signal", "silence", "silly", "silver", "similar", "simple",
  "since", "sing", "single", "sink", "sir", "sister", "sit", "six", "size", "skill",
  "skin", "skirt", "sky", "sleep", "slip", "slow", "small", "smell", "smile", "smoke",
  "snow", "so", "soap", "sock", "soft", "some", "someone", "something", "sometimes", "son",
  "soon", "sorry", "sound", "soup", "south", "space", "speak", "special", "speed", "spell",
  "spend", "spoon", "sport", "spread", "spring", "square", "stamp", "stand", "star", "start",
  "station", "stay", "steal", "steam", "step", "still", "stomach", "stone", "stop", "store",
  "storm", "story", "strange", "street", "strong", "structure", "student", "study", "stupid", "subject",
  "substance", "successful", "such", "sudden", "sugar", "suitable", "summer", "sun", "sunny", "support",
  "sure", "surprise", "sweet", "swim", "sword", "table", "take", "talk", "tall", "taste",
  "taxi", "tea", "teach", "team", "tear", "telephone", "television", "tell", "ten", "tennis",
  "terrible", "test", "than", "thank", "that", "the", "their", "theirs", "them", "themselves",
  "then", "there", "therefore", "these", "they", "thick", "thin", "thing", "think", "third",
  "this", "those", "though", "thought", "thousand", "threat", "three", "through", "throw", "tidy",
  "tie", "time", "title", "to", "today", "toe", "together", "told", "tomorrow", "tonight",
  "too", "tool", "tooth", "top", "total", "touch", "town", "train", "tram", "travel",
  "tree", "trouble", "true", "trust", "try", "turn", "twice", "two", "type", "ugly",
  "uncle", "under", "understand", "unit", "until", "up", "upon", "us", "use", "useful",
  "usual", "usually", "vegetable", "very", "village", "voice", "visit", "wait", "wake", "walk",
  "wall", "want", "war", "warm", "was", "wash", "waste", "watch", "water", "way",
  "we", "weak", "wear", "weather", "wedding", "week", "weight", "welcome", "well", "went",
  "were", "west", "wet", "what", "wheel", "when", "where", "which", "while", "white",
  "who", "whole", "whom", "whose", "why", "wide", "wife", "wild", "will", "win",
  "wind", "window", "wine", "winter", "wire", "wise", "wish", "with", "without", "woman",
  "women", "wonder", "word", "work", "world", "worry", "worst", "would", "write", "wrong",
  "year", "yellow", "yes", "yesterday", "yet", "you", "young", "your", "yours", "yourself",
  "zero", "zoo", "mr", "mrs", "ms", "dr", "st", "don", "doesn", "didn", "won", "wouldn",
  "couldn", "shouldn", "isn", "aren", "wasn", "weren", "haven", "hasn", "hadn", "ve", "ll", "re"
]);

const IRREGULAR_LEMMAS: Record<string, string> = {
  // Common irregular verbs & participles
  arose: "arise", arisen: "arise", awoke: "awake", awoken: "awake",
  bore: "bear", borne: "bear", beaten: "beat", befell: "befall", befallen: "befall",
  begot: "beget", begotten: "beget", beheld: "behold", bent: "bend",
  besought: "beseech", bespoke: "bespeak", betook: "betake",
  bade: "bid", bidden: "bid", bound: "bind", bitten: "bite", bled: "bleed",
  blew: "blow", blown: "blow", broke: "break", broken: "break",
  bred: "breed", brought: "bring", built: "build", burnt: "burn",
  bought: "buy", caught: "catch", chose: "choose", chosen: "choose",
  clung: "cling", crept: "creep", dealt: "deal", dug: "dig",
  dove: "dive", drew: "draw", drawn: "draw", dreamt: "dream",
  drank: "drink", drunk: "drink", drove: "drive", driven: "drive",
  dwelt: "dwell", ate: "eat", eaten: "eat", fell: "fall", fallen: "fall",
  fed: "feed", felt: "feel", fought: "fight", found: "find",
  fled: "flee", flung: "fling", flew: "fly", flown: "fly",
  forbade: "forbid", forbidden: "forbid", foresaw: "foresee", foreseen: "foresee",
  forgot: "forget", forgotten: "forget", forgave: "forgive", forgiven: "forgive",
  forsook: "forsake", forsaken: "forsake", froze: "freeze", frozen: "freeze",
  gotten: "get", given: "give", ground: "grind", grew: "grow", grown: "grow",
  hung: "hang", heard: "hear", hid: "hide", hidden: "hide",
  held: "hold", kept: "keep", knelt: "kneel", knew: "know",
  laid: "lay", led: "lead", leant: "lean", leapt: "leap",
  learnt: "learn", lent: "lend", lain: "lie", lit: "light",
  lost: "lose", meant: "mean", met: "meet", mistook: "mistake", mistaken: "mistake",
  mown: "mow", overcame: "overcome", overtook: "overtake", overtaken: "overtake",
  paid: "pay", pled: "plead", proven: "prove", rode: "ride", ridden: "ride",
  rang: "ring", rung: "ring", rose: "rise", risen: "rise",
  sought: "seek", sold: "sell", sent: "send", shook: "shake", shaken: "shake",
  shone: "shine", shot: "shoot", shown: "show", shrank: "shrink", shrunk: "shrink",
  sang: "sing", sung: "sing", sank: "sink", sunk: "sink", sat: "sit",
  slew: "slay", slain: "slay", slept: "sleep", slid: "slide", slung: "sling",
  slunk: "slink", smote: "smite", smitten: "smite", sowed: "sow", sown: "sow",
  spoke: "speak", spoken: "speak", sped: "speed", spent: "spend",
  spilt: "spill", spun: "spin", spat: "spit", spoilt: "spoil",
  sprang: "spring", sprung: "spring", stood: "stand", stole: "steal", stolen: "steal",
  stuck: "stick", stung: "sting", stank: "stink", stunk: "stink",
  strode: "stride", stridden: "stride", struck: "strike", stricken: "strike",
  strung: "string", strove: "strive", striven: "strive", swore: "swear", sworn: "swear",
  swept: "sweep", swelled: "swell", swollen: "swell", swam: "swim", swum: "swim",
  swung: "swing", took: "take", taken: "take", taught: "teach",
  tore: "tear", torn: "tear", threw: "throw", thrown: "throw",
  trod: "tread", trodden: "tread", understood: "understand",
  undertook: "undertake", undertaken: "undertake", underwent: "undergo", undergone: "undergo",
  upheld: "uphold", woke: "wake", woken: "wake", wore: "wear", worn: "wear",
  wove: "weave", woven: "weave", wept: "weep", won: "win",
  wound: "wind", withdrew: "withdraw", withdrawn: "withdraw",
  withheld: "withhold", withstood: " withstand".trim(), wrung: "wring",
  wrote: "write", written: "write",
  // Irregular plurals & forms
  phenomena: "phenomenon", criteria: "criterion", strata: "stratum",
  alumni: "alumnus", cacti: "cactus", fungi: "fungus", nuclei: "nucleus",
  radii: "radius", stimuli: "stimulus", syllabi: "syllabus",
  analyses: "analysis", axes: "axis", bases: "basis", crises: "crisis",
  diagnoses: "diagnosis", ellipses: "ellipsis", hypotheses: "hypothesis",
  oases: "oasis", parentheses: "parenthesis", synopses: "synopsis", theses: "thesis",
  appendices: "appendix", indices: "index", matrices: "matrix", vertices: "vertex",
  calves: "calf", elves: "elf", halves: "half", knives: "knife",
  leaves: "leaf", lives: "life", loaves: "loaf", scarves: "scarf",
  shelves: "shelf", thieves: "thief", wives: "wife", wolves: "wolf",
  geese: "goose", mice: "mouse", lice: "louse", oxen: "ox", teeth: "tooth", feet: "foot",
};

/**
 * Normalize an English surface word into its base lemma.
 */
export function lemmatizeWord(rawWord: string): string {
  const cleaned = rawWord.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g, "");
  if (!cleaned || cleaned.length < 2) return cleaned;
  if (IRREGULAR_LEMMAS[cleaned]) return IRREGULAR_LEMMAS[cleaned];
  if (BASIC_800_WORDS.has(cleaned)) return cleaned;

  try {
    const doc = nlp(cleaned);
    // Try verb infinitive if compromise recognizes it as a verb
    if (doc.verbs().found) {
      const inf = doc.verbs().toInfinitive().text().trim().toLowerCase();
      const firstToken = inf.replace(/^to\s+/, "").split(/\s+/)[0];
      if (firstToken && /^[a-z]{2,}$/.test(firstToken)) {
        return IRREGULAR_LEMMAS[firstToken] || firstToken;
      }
    }
    // Try plural noun to singular
    if (doc.nouns().isPlural().found) {
      const sing = doc.nouns().toSingular().text().trim().toLowerCase();
      const firstToken = sing.split(/\s+/)[0];
      if (firstToken && /^[a-z]{2,}$/.test(firstToken)) {
        return IRREGULAR_LEMMAS[firstToken] || firstToken;
      }
    }
  } catch {
    // Fallback to morphological rules below
  }

  // Lightweight morphological fallback
  if (cleaned.length > 5 && cleaned.endsWith("ies")) {
    return cleaned.slice(0, -3) + "y";
  }
  if (cleaned.length > 5 && cleaned.endsWith("ied")) {
    return cleaned.slice(0, -3) + "y";
  }
  if (
    cleaned.length > 5 &&
    (cleaned.endsWith("ches") ||
      cleaned.endsWith("shes") ||
      cleaned.endsWith("xes") ||
      cleaned.endsWith("zes") ||
      cleaned.endsWith("sses"))
  ) {
    return cleaned.slice(0, -2);
  }
  if (
    cleaned.length > 4 &&
    cleaned.endsWith("s") &&
    !cleaned.endsWith("ss") &&
    !cleaned.endsWith("us") &&
    !cleaned.endsWith("is") &&
    !cleaned.endsWith("ous")
  ) {
    return cleaned.slice(0, -1);
  }

  return cleaned;
}

export interface ExtractedCandidate {
  lemma: string;
  freq: number;
  context_sentence: string;
  surface_forms: string[];
}

/**
 * Split chapter content into clean sentences.
 */
function splitSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  const paragraphs = normalized.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const sentences: string[] = [];

  for (const para of paragraphs) {
    const parts = para.match(/[^.!?]+(?:[.!?]+["”’']?|$)/g);
    if (parts) {
      for (const p of parts) {
        const s = p.trim();
        if (s.length > 0) sentences.push(s);
      }
    } else if (para.length > 0) {
      sentences.push(para);
    }
  }
  return sentences;
}

/**
 * Extract named entities (people, places, organizations) to filter out proper nouns,
 * mirroring spaCy's NER filtering.
 */
function extractProperNounTokens(text: string): Set<string> {
  const properSet = new Set<string>();
  try {
    const doc = nlp(text);
    const entities = [
      ...doc.people().out("array"),
      ...doc.places().out("array"),
      ...doc.organizations().out("array"),
    ] as string[];

    for (const ent of entities) {
      const tokens = ent.match(/[A-Za-z]+/g) || [];
      for (const t of tokens) {
        if (t.length >= 2) {
          properSet.add(t.toLowerCase());
        }
      }
    }
  } catch {
    // Continue gracefully
  }

  // Also detect mid-sentence consistently capitalized words (strong proper-noun heuristic)
  const capCounts = new Map<string, { midCap: number; lower: number }>();
  const sentences = splitSentences(text);
  for (const sentence of sentences) {
    const tokens = sentence.match(/[A-Za-z]+/g) || [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const lower = tok.toLowerCase();
      if (lower.length < 3 || BASIC_800_WORDS.has(lower)) continue;
      const entry = capCounts.get(lower) || { midCap: 0, lower: 0 };
      if (i > 0 && /^[A-Z][a-z]+$/.test(tok)) {
        entry.midCap += 1;
      } else if (/^[a-z]+$/.test(tok)) {
        entry.lower += 1;
      }
      capCounts.set(lower, entry);
    }
  }

  for (const [word, counts] of capCounts.entries()) {
    if (counts.midCap >= 1 && counts.lower === 0) {
      properSet.add(word);
    }
  }

  return properSet;
}

/**
 * Extract Top N candidate vocabulary lemmas from an English chapter.
 * Filters out punctuation, numbers, proper nouns (NER), and the built-in basic 800 common words.
 */
export function extractChapterCandidates(
  content: string,
  maxCandidates = 50
): ExtractedCandidate[] {
  const sentences = splitSentences(content);
  const properNouns = extractProperNounTokens(content);

  const lemmaStats = new Map<
    string,
    { freq: number; sentence: string; forms: Set<string> }
  >();

  for (const sentence of sentences) {
    const matches = sentence.match(/\b[A-Za-z]{3,}\b/g);
    if (!matches) continue;

    for (const raw of matches) {
      const lower = raw.toLowerCase();
      if (properNouns.has(lower)) continue;
      if (BASIC_800_WORDS.has(lower)) continue;

      const lemma = lemmatizeWord(lower);
      if (!lemma || lemma.length < 3) continue;
      if (BASIC_800_WORDS.has(lemma)) continue;
      if (properNouns.has(lemma)) continue;

      const existing = lemmaStats.get(lemma);
      if (existing) {
        existing.freq += 1;
        existing.forms.add(lower);
        // Prefer a clear, medium-length sentence (40..180 chars) as the context sentence
        if (
          (existing.sentence.length < 35 || existing.sentence.length > 200) &&
          sentence.length >= 35 &&
          sentence.length <= 200
        ) {
          existing.sentence = sentence;
        }
      } else {
        lemmaStats.set(lemma, {
          freq: 1,
          sentence: sentence.length > 260 ? sentence.slice(0, 257) + "..." : sentence,
          forms: new Set([lower]),
        });
      }
    }
  }

  return Array.from(lemmaStats.entries())
    .map(([lemma, stats]) => ({
      lemma,
      freq: stats.freq,
      context_sentence: stats.sentence,
      surface_forms: Array.from(stats.forms),
    }))
    .sort((a, b) => b.freq - a.freq || b.lemma.length - a.lemma.length)
    .slice(0, maxCandidates);
}
