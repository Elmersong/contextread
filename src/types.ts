export type AppStage = "import" | "minesweeper" | "chat" | "read" | "vocab";

export interface ChapterListItem {
  id: number;
  title: string;
  summary: string | null;
  created_at: string;
  char_count: number;
  target_count: number;
  chat_turn_count: number;
  cleared_count: number;
}

export interface VocabSummary {
  total: number;
  mastered: number;
  produced: number;
  needs_review: number;
}

export interface CandidateWord {
  lemma: string;
  freq: number;
  context_sentence: string;
  prob: number;
}

export interface ChapterTarget {
  chapter_id: number;
  lemma: string;
  freq: number;
  context_sentence: string;
  cluster_tag: string;
  is_minesweeper_clicked: number;
  status: "pending" | "preheated" | "mastered";
  prob: number;
  level: number;
  stability: number;
  next_review_chapter: number;
}

export interface ReviewWord {
  lemma: string;
  prob: number;
  level: number;
  stability: number;
  next_review_chapter: number;
  last_updated: string;
}

export interface WordCard {
  lemma: string;
  pos: string;
  meaning_zh: string;
  analogy_zh: string;
}

export interface ChatTurn {
  id: number;
  role: "coach" | "user";
  content: string;
  embedded_lemmas: string[];
  word_cards?: WordCard[];
  reply_zh?: string;
  quick_replies?: string[];
  cleared_lemmas?: string[];
  created_at: string;
}

export interface ClearanceProgress {
  cleared_count: number;
  total_count: number;
  clearance_ratio: number;
  ready_to_read: boolean;
}

export interface ContextualDefinition {
  word: string;
  lemma: string;
  pos: string;
  meaning_zh: string;
  nuance_zh: string;
}

export interface ReaderPayload {
  id: number;
  title: string;
  content: string;
  created_at: string;
  looked_up_count: number;
}

export interface FinishReport {
  chapter_id: number;
  title: string;
  feeling: "smooth" | "bumpy" | "hard";
  transferred_words: Array<{
    lemma: string;
    cluster_tag: string;
    prob: number;
    stability: number;
    next_review_chapter: number;
  }>;
  stumbled_words: Array<{
    lemma: string;
    next_review_chapter: number;
  }>;
  transfer_rate: number;
}

export interface UserVocabItem {
  lemma: string;
  prob: number;
  level: number;
  stability: number;
  next_review_chapter: number;
  last_updated: string;
}

// PDF Auto-Extraction Types
export interface ExtractedPdfChapter {
  index: number;
  title: string;
  start_page: number;
  end_page: number;
  word_count: number;
  preview: string;
  content: string;
}

export interface PdfExtractionResult {
  filename: string;
  page_count: number;
  detection_method: "outline" | "headings" | "sections";
  chapters: ExtractedPdfChapter[];
}

export interface SavedBookChapter extends ExtractedPdfChapter {
  imported_chapter_id?: number | null;
}

export interface SavedBookSummary {
  id: string;
  server_id?: number | null;
  filename: string;
  title: string;
  page_count: number;
  chapter_count: number;
  detection_method: "outline" | "headings" | "sections";
  created_at: string;
}

export interface SavedBookRecord extends SavedBookSummary {
  chapters: SavedBookChapter[];
}

// Grounded Single-Word Studio Types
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

export interface MatchedRealPhoto {
  image_url: string;
  proxy_url: string;
  caption: string;
  source_title: string;
  source_url: string;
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
  life_triggers_zh?: string[];
}

export interface SingleWordPracticeFeedback {
  passed: boolean;
  score_level: 1 | 2 | 3;
  grounding_stage?: "anchor" | "express" | "activate";
  mastery_layer_zh?: string;
  user_anchor_zh?: string;
  feedback_zh: string;
  deep_points_zh?: string[];
  natural_version_en: string;
  follow_up_en: string;
  follow_up_zh: string;
  visual_search_queries?: string[];
  matched_photo?: MatchedRealPhoto | null;
}

export interface WordPracticeTurn {
  id: number;
  role: "coach" | "user";
  content: string;
  feedback: SingleWordPracticeFeedback | null;
  created_at: string;
}

export interface WordStudioPayload {
  lemma: string;
  context_sentence: string;
  card: GroundedWordStudioCard;
  photo: MatchedRealPhoto | null;
  practice_turns: WordPracticeTurn[];
  vocab: UserVocabItem | null;
  targets: ChapterTarget[];
  progress: ClearanceProgress;
}
