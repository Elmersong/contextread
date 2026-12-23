import { useCallback, useEffect, useRef, useState } from "react";
import { ImportView } from "./components/ImportView";
import { MinesweeperView } from "./components/MinesweeperView";
import { GroundedWordStudioView } from "./components/GroundedWordStudioView";
import { ImmersiveReaderView } from "./components/ImmersiveReaderView";
import { VocabBankView } from "./components/VocabBankView";
import { resilientFetch } from "./utils/resilientFetch";
import type {
  AppStage,
  CandidateWord,
  ChapterListItem,
  ChapterTarget,
  ClearanceProgress,
  ContextualDefinition,
  FinishReport,
  ReaderPayload,
  UserVocabItem,
  VocabSummary,
} from "./types";

const EMPTY_PROGRESS: ClearanceProgress = {
  cleared_count: 0,
  total_count: 0,
  clearance_ratio: 0,
  ready_to_read: false,
};

interface ActiveChapterBackup {
  id: number;
  title: string;
  content: string;
  summary: string | null;
}

const CHAPTER_BACKUP_KEY = "contextread_active_chapter_backup_v1";

function saveChapterBackupToStorage(backup: ActiveChapterBackup | null) {
  try {
    if (!backup) {
      window.localStorage.removeItem(CHAPTER_BACKUP_KEY);
    } else {
      window.localStorage.setItem(CHAPTER_BACKUP_KEY, JSON.stringify(backup));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function loadChapterBackupFromStorage(): ActiveChapterBackup | null {
  try {
    const raw = window.localStorage.getItem(CHAPTER_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveChapterBackup>;
    if (
      typeof parsed?.title === "string" &&
      typeof parsed?.content === "string" &&
      parsed.content.length >= 20
    ) {
      return {
        id: typeof parsed.id === "number" ? parsed.id : 0,
        title: parsed.title,
        content: parsed.content,
        summary: typeof parsed.summary === "string" ? parsed.summary : null,
      };
    }
  } catch {
    // Ignore malformed JSON
  }
  return null;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await resilientFetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof data?.error === "string"
        ? data.error
        : `请求失败 (HTTP ${res.status})`
    );
  }
  return data as T;
}

export default function App() {
  const [stage, setStage] = useState<AppStage>("import");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Library & Vocab state
  const [chapters, setChapters] = useState<ChapterListItem[]>([]);
  const [vocabSummary, setVocabSummary] = useState<VocabSummary | null>(null);
  const [vocabList, setVocabList] = useState<UserVocabItem[]>([]);
  const [isLoadingVocab, setIsLoadingVocab] = useState(false);

  // Active chapter state
  const [activeChapterId, setActiveChapterId] = useState<number | null>(null);
  const [activeTitle, setActiveTitle] = useState("");
  const [activeSummary, setActiveSummary] = useState<string | null>(null);
  const [minesweeperDone, setMinesweeperDone] = useState(false);

  // Stage A
  const [candidates, setCandidates] = useState<CandidateWord[]>([]);
  const [isImporting, setIsImporting] = useState(false);
  const [isSubmittingMinesweeper, setIsSubmittingMinesweeper] = useState(false);

  // Stage B — Single-Word Grounded Studio
  const [targets, setTargets] = useState<ChapterTarget[]>([]);
  const [progress, setProgress] = useState<ClearanceProgress>(EMPTY_PROGRESS);
  const [focusedLemma, setFocusedLemma] = useState<string | null>(null);
  const [returnedFromReader, setReturnedFromReader] = useState(false);

  // Stage C — Immersive Reader & Bidirectional Marking
  const [readerData, setReaderData] = useState<ReaderPayload | null>(null);
  const [isLoadingReader, setIsLoadingReader] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [isFinishing, setIsFinishing] = useState(false);
  const [finishReport, setFinishReport] = useState<FinishReport | null>(null);
  const [readerMarkedLemmas, setReaderMarkedLemmas] = useState<Set<string>>(
    () => new Set()
  );

  const activeChapterBackupRef = useRef<ActiveChapterBackup | null>(
    loadChapterBackupFromStorage()
  );
  const targetsRef = useRef<ChapterTarget[]>([]);
  targetsRef.current = targets;
  const activeTitleRef = useRef<string>("");
  activeTitleRef.current = activeTitle;
  const activeSummaryRef = useRef<string | null>(null);
  activeSummaryRef.current = activeSummary;
  const savedReadScrollYRef = useRef<number>(0);

  const loadLibrary = useCallback(async () => {
    try {
      const data = await apiJson<{
        chapters: ChapterListItem[];
        vocab_summary: VocabSummary;
      }>("/api/chapters");
      setChapters(data.chapters || []);
      setVocabSummary(data.vocab_summary || null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "无法加载章节列表");
    }
  }, []);

  const loadVocabBank = useCallback(async () => {
    setIsLoadingVocab(true);
    try {
      const data = await apiJson<{ vocab: UserVocabItem[] }>("/api/vocab");
      setVocabList(data.vocab || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "无法加载词汇库");
    } finally {
      setIsLoadingVocab(false);
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  // Transparently recover an active chapter if the preview server restarted mid-study
  const recoverActiveChapter = useCallback(async (): Promise<number | null> => {
    const expectedTitle =
      activeTitleRef.current || activeChapterBackupRef.current?.title || "";
    try {
      const lib = await apiJson<{
        chapters: ChapterListItem[];
        vocab_summary: VocabSummary;
      }>("/api/chapters");
      setChapters(lib.chapters || []);
      setVocabSummary(lib.vocab_summary || null);

      const matched = expectedTitle
        ? (lib.chapters || []).find((c) => c.title === expectedTitle)
        : undefined;
      if (matched) {
        setActiveChapterId(matched.id);
        return matched.id;
      }
    } catch {
      // Try backup restore below
    }

    const backup =
      activeChapterBackupRef.current || loadChapterBackupFromStorage();
    if (
      backup &&
      backup.content.length >= 20 &&
      (!expectedTitle || backup.title === expectedTitle)
    ) {
      try {
        const restored = await apiJson<{ id: number; chapter_id?: number }>(
          "/api/chapters/restore",
          {
            method: "POST",
            body: JSON.stringify({
              title: expectedTitle || backup.title,
              content: backup.content,
              summary: activeSummaryRef.current ?? backup.summary,
              targets: targetsRef.current,
            }),
          }
        );
        const nextId = restored.chapter_id || restored.id;
        setActiveChapterId(nextId);
        activeChapterBackupRef.current = { ...backup, id: nextId };
        saveChapterBackupToStorage(activeChapterBackupRef.current);
        void loadLibrary();
        return nextId;
      } catch {
        return null;
      }
    }
    return null;
  }, [loadLibrary]);

  const loadReaderPayload = useCallback(
    async (chapterId: number) => {
      setIsLoadingReader(true);
      setReaderError(null);
      setFinishReport(null);
      try {
        const data = await apiJson<ReaderPayload>(
          `/api/chapters/${chapterId}/read`
        );
        setReaderData(data);
        const backup: ActiveChapterBackup = {
          id: data.id,
          title: data.title,
          content: data.content,
          summary: activeSummaryRef.current,
        };
        activeChapterBackupRef.current = backup;
        saveChapterBackupToStorage(backup);
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : "";
        const isNotFound =
          rawMsg.toLowerCase().includes("chapter not found") ||
          rawMsg.includes("404");

        if (isNotFound) {
          // Recovery Step 1: check if server already has a chapter with the same title
          const expectedTitle =
            activeTitleRef.current || activeChapterBackupRef.current?.title || "";
          try {
            const lib = await apiJson<{
              chapters: ChapterListItem[];
              vocab_summary: VocabSummary;
            }>("/api/chapters");
            setChapters(lib.chapters || []);
            setVocabSummary(lib.vocab_summary || null);

            const matched = expectedTitle
              ? (lib.chapters || []).find((c) => c.title === expectedTitle)
              : undefined;

            if (matched) {
              const recovered = await apiJson<ReaderPayload>(
                `/api/chapters/${matched.id}/read`
              );
              setActiveChapterId(matched.id);
              setReaderData(recovered);
              const backup: ActiveChapterBackup = {
                id: recovered.id,
                title: recovered.title,
                content: recovered.content,
                summary: activeSummaryRef.current,
              };
              activeChapterBackupRef.current = backup;
              saveChapterBackupToStorage(backup);
              return;
            }
          } catch {
            // Continue to Step 2
          }

          // Recovery Step 2: if preview container reset its ephemeral SQLite mid-study,
          // transparently restore the chapter from our local backup so reading never fails.
          const backup =
            activeChapterBackupRef.current || loadChapterBackupFromStorage();
          if (
            backup &&
            backup.content.length >= 20 &&
            (!expectedTitle || backup.title === expectedTitle)
          ) {
            try {
              const restored = await apiJson<
                ReaderPayload & { chapter_id: number }
              >("/api/chapters/restore", {
                method: "POST",
                body: JSON.stringify({
                  title: expectedTitle || backup.title,
                  content: backup.content,
                  summary: activeSummaryRef.current ?? backup.summary,
                  targets: targetsRef.current,
                }),
              });
              setActiveChapterId(restored.chapter_id || restored.id);
              setReaderData({
                id: restored.id,
                title: restored.title,
                content: restored.content,
                created_at: restored.created_at,
                looked_up_count: restored.looked_up_count ?? 0,
              });
              const updatedBackup: ActiveChapterBackup = {
                id: restored.id,
                title: restored.title,
                content: restored.content,
                summary: activeSummaryRef.current ?? backup.summary,
              };
              activeChapterBackupRef.current = updatedBackup;
              saveChapterBackupToStorage(updatedBackup);
              void loadLibrary();
              return;
            } catch {
              // Fall through to clean Chinese error UI
            }
          }

          setReaderData(null);
          setReaderError(
            "当前章节记录已失效（可能是预览服务重启后清空了临时数据），请返回章节列表重新打开或导入。"
          );
          return;
        }

        setReaderData(null);
        setReaderError(rawMsg || "无法加载阅读文本，请重试。");
      } finally {
        setIsLoadingReader(false);
      }
    },
    [loadLibrary]
  );

  const handleImportChapter = async (
    title: string,
    content: string,
    startMode: "minesweeper" | "read" = "minesweeper"
  ) => {
    setErrorMsg(null);
    setIsImporting(true);
    try {
      const res = await apiJson<{
        chapter_id: number;
        title: string;
        candidates: CandidateWord[];
      }>("/api/chapters/import", {
        method: "POST",
        body: JSON.stringify({ title, content }),
      });

      const trimmedContent = content.trim();
      const backup: ActiveChapterBackup = {
        id: res.chapter_id,
        title: res.title,
        content: trimmedContent,
        summary: null,
      };
      activeChapterBackupRef.current = backup;
      saveChapterBackupToStorage(backup);

      setActiveChapterId(res.chapter_id);
      setActiveTitle(res.title);
      setActiveSummary(null);
      setMinesweeperDone(startMode === "read");
      setCandidates(res.candidates || []);
      setTargets([]);
      setProgress(EMPTY_PROGRESS);
      setFocusedLemma(null);
      setReturnedFromReader(false);
      setReaderError(null);
      setFinishReport(null);
      setReaderMarkedLemmas(new Set());
      savedReadScrollYRef.current = 0;

      if (startMode === "read") {
        setReaderData({
          id: res.chapter_id,
          title: res.title,
          content: trimmedContent,
          created_at: new Date().toISOString(),
          looked_up_count: 0,
        });
        setStage("read");
      } else {
        setReaderData(null);
        setStage("minesweeper");
      }
      void loadLibrary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "章节导入失败");
    } finally {
      setIsImporting(false);
    }
  };

  const handleOpenChapter = async (
    chapterId: number,
    preferStage?: "minesweeper" | "chat" | "read"
  ) => {
    setErrorMsg(null);
    try {
      const data = await apiJson<{
        chapter: {
          id: number;
          title: string;
          content?: string;
          summary: string | null;
        };
        minesweeper_done: boolean;
        targets: ChapterTarget[];
        progress: ClearanceProgress;
      }>(`/api/chapters/${chapterId}`);

      if (typeof data.chapter.content === "string" && data.chapter.content.length >= 20) {
        const backup: ActiveChapterBackup = {
          id: data.chapter.id,
          title: data.chapter.title,
          content: data.chapter.content,
          summary: data.chapter.summary,
        };
        activeChapterBackupRef.current = backup;
        saveChapterBackupToStorage(backup);
      }

      const loadedTargets = data.targets || [];
      setActiveChapterId(data.chapter.id);
      setActiveTitle(data.chapter.title);
      setActiveSummary(data.chapter.summary);
      setMinesweeperDone(data.minesweeper_done);
      setTargets(loadedTargets);
      setProgress(data.progress || EMPTY_PROGRESS);
      setReaderData(null);
      setReaderError(null);
      setFinishReport(null);
      setReturnedFromReader(false);

      const previouslyMarked = new Set(
        loadedTargets
          .filter((t) => t.cluster_tag === "阅读标记" && t.level < 2)
          .map((t) => t.lemma)
      );
      setReaderMarkedLemmas(previouslyMarked);

      const firstPending =
        loadedTargets.find((t) => t.level < 2)?.lemma ||
        loadedTargets[0]?.lemma ||
        null;
      setFocusedLemma(firstPending);

      if (preferStage === "read") {
        savedReadScrollYRef.current = 0;
        if (
          typeof data.chapter.content === "string" &&
          data.chapter.content.length >= 20
        ) {
          setReaderData({
            id: data.chapter.id,
            title: data.chapter.title,
            content: data.chapter.content,
            created_at: new Date().toISOString(),
            looked_up_count: 0,
          });
          setStage("read");
        } else {
          setStage("read");
          await loadReaderPayload(chapterId);
        }
      } else if (!data.minesweeper_done) {
        setCandidates(
          loadedTargets.map((t) => ({
            lemma: t.lemma,
            freq: t.freq,
            context_sentence: t.context_sentence,
            prob: t.prob,
          }))
        );
        setStage("minesweeper");
      } else {
        setStage("chat");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载章节失败");
    }
  };

  const handleDeleteChapter = async (chapterId: number) => {
    setErrorMsg(null);
    try {
      await apiJson(`/api/chapters/${chapterId}`, { method: "DELETE" });
      if (
        activeChapterBackupRef.current &&
        activeChapterBackupRef.current.id === chapterId
      ) {
        activeChapterBackupRef.current = null;
        saveChapterBackupToStorage(null);
      }
      if (activeChapterId === chapterId) {
        setActiveChapterId(null);
        setActiveTitle("");
        setTargets([]);
        setFocusedLemma(null);
        setReturnedFromReader(false);
        setReaderData(null);
        setReaderError(null);
        setReaderMarkedLemmas(new Set());
        setStage("import");
      }
      await loadLibrary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除章节失败");
    }
  };

  const handleSubmitMinesweeper = async (clickedLemmas: string[]) => {
    if (!activeChapterId) return;
    setErrorMsg(null);
    setIsSubmittingMinesweeper(true);
    try {
      const data = await apiJson<{
        summary: string;
        targets: ChapterTarget[];
        progress: ClearanceProgress;
      }>(`/api/chapters/${activeChapterId}/minesweeper`, {
        method: "POST",
        body: JSON.stringify({ clicked_lemmas: clickedLemmas }),
      });

      const nextTargets = data.targets || [];
      setActiveSummary(data.summary);
      if (activeChapterBackupRef.current) {
        activeChapterBackupRef.current = {
          ...activeChapterBackupRef.current,
          summary: data.summary,
        };
        saveChapterBackupToStorage(activeChapterBackupRef.current);
      }
      setTargets(nextTargets);
      setProgress(data.progress || EMPTY_PROGRESS);
      setMinesweeperDone(true);
      setReturnedFromReader(false);
      setFocusedLemma(
        nextTargets.find((t) => t.level < 2)?.lemma ||
          nextTargets[0]?.lemma ||
          null
      );
      setStage("chat");
      void loadLibrary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "提交扫雷结果失败");
    } finally {
      setIsSubmittingMinesweeper(false);
    }
  };

  const handleSyncTargetsAndProgress = useCallback(
    (nextTargets: ChapterTarget[], nextProgress: ClearanceProgress) => {
      setTargets(nextTargets);
      setProgress(nextProgress);
      setReaderMarkedLemmas((prev) => {
        if (prev.size === 0) return prev;
        const clearedSet = new Set(
          nextTargets.filter((t) => t.level >= 2).map((t) => t.lemma)
        );
        let changed = false;
        const updated = new Set<string>();
        for (const l of prev) {
          if (clearedSet.has(l)) {
            changed = true;
          } else {
            updated.add(l);
          }
        }
        return changed ? updated : prev;
      });
    },
    []
  );

  const handleLookupReadWord = async (
    word: string,
    sentence: string
  ): Promise<ContextualDefinition | null> => {
    if (!activeChapterId) return null;
    setErrorMsg(null);
    try {
      const data = await apiJson<{
        definition: ContextualDefinition;
      }>("/api/read/lookup", {
        method: "POST",
        body: JSON.stringify({ chapter_id: activeChapterId, word, sentence }),
      });
      return data.definition;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "阅读查词失败");
      return null;
    }
  };

  const handleMarkWordToStudy = async (
    word: string,
    sentence: string
  ): Promise<string | null> => {
    if (!activeChapterId) return null;
    setErrorMsg(null);
    try {
      const data = await apiJson<{
        lemma: string;
        targets: ChapterTarget[];
        progress: ClearanceProgress;
      }>(`/api/chapters/${activeChapterId}/words/mark`, {
        method: "POST",
        body: JSON.stringify({ word, sentence }),
      });

      setTargets(data.targets || []);
      setProgress(data.progress || EMPTY_PROGRESS);
      setMinesweeperDone(true);
      setReaderMarkedLemmas((prev) => {
        const next = new Set(prev);
        next.add(data.lemma);
        return next;
      });
      return data.lemma;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加入待学清单失败");
      return null;
    }
  };

  const handleStudyWordImmediately = async (word: string, sentence: string) => {
    savedReadScrollYRef.current = window.scrollY;
    const lemma = await handleMarkWordToStudy(word, sentence);
    if (!lemma) return;
    setFocusedLemma(lemma);
    setReturnedFromReader(true);
    setStage("chat");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const handleGoStudyMarkedWords = () => {
    savedReadScrollYRef.current = window.scrollY;
    const markedPending = targets.find(
      (t) => readerMarkedLemmas.has(t.lemma) && t.level < 2
    );
    const anyPending = targets.find((t) => t.level < 2);
    const chosen = markedPending?.lemma || anyPending?.lemma || targets[0]?.lemma || null;
    if (chosen) {
      setFocusedLemma(chosen);
    }
    setReturnedFromReader(true);
    setStage("chat");
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  const handleReturnToReader = useCallback(() => {
    if (!activeChapterId) return;
    setErrorMsg(null);
    setReturnedFromReader(false);
    setStage("read");

    const restoreScroll = () => {
      const y = savedReadScrollYRef.current;
      if (y > 0) {
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: y, behavior: "auto" });
        });
      }
    };

    if (readerData && readerData.id === activeChapterId) {
      restoreScroll();
    } else {
      void loadReaderPayload(activeChapterId).then(restoreScroll);
    }
  }, [activeChapterId, loadReaderPayload, readerData]);

  const handleFinishChapter = async (feeling: "smooth" | "bumpy" | "hard") => {
    if (!activeChapterId) return;
    setErrorMsg(null);
    setIsFinishing(true);
    try {
      const report = await apiJson<FinishReport>(
        `/api/chapters/${activeChapterId}/finish`,
        {
          method: "POST",
          body: JSON.stringify({ feeling }),
        }
      );
      setFinishReport(report);
      void loadLibrary();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "结算本章失败");
    } finally {
      setIsFinishing(false);
    }
  };

  const handleNavigate = (targetStage: AppStage) => {
    setErrorMsg(null);
    if (targetStage === "vocab") {
      setStage("vocab");
      void loadVocabBank();
      return;
    }
    if (targetStage === "import") {
      setStage("import");
      void loadLibrary();
      return;
    }
    if (!activeChapterId) return;

    if (targetStage === "minesweeper" && !minesweeperDone) {
      setStage("minesweeper");
    } else if (
      targetStage === "chat" &&
      (minesweeperDone || targets.length > 0)
    ) {
      setReturnedFromReader(false);
      setStage("chat");
    } else if (targetStage === "read") {
      handleReturnToReader();
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single-line brand wordmark */}
          <button
            type="button"
            onClick={() => handleNavigate("import")}
            className="font-display text-xl font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            ContextRead
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav
            aria-label="学习阶段导航"
            className="hidden items-center gap-6 text-sm font-medium md:flex"
          >
            <button
              type="button"
              onClick={() => handleNavigate("import")}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                stage === "import"
                  ? "text-slate-900 underline decoration-[#1D4ED8] decoration-2 underline-offset-[10px]"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              导入章节
            </button>
            <button
              type="button"
              disabled={!activeChapterId || minesweeperDone}
              onClick={() => handleNavigate("minesweeper")}
              className={`transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:text-slate-300 ${
                stage === "minesweeper"
                  ? "text-slate-900 underline decoration-[#1D4ED8] decoration-2 underline-offset-[10px]"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              60秒扫雷
            </button>
            <button
              type="button"
              disabled={!activeChapterId || (!minesweeperDone && targets.length === 0)}
              onClick={() => handleNavigate("chat")}
              className={`transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:text-slate-300 ${
                stage === "chat"
                  ? "text-slate-900 underline decoration-[#1D4ED8] decoration-2 underline-offset-[10px]"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              实景精学
            </button>
            <button
              type="button"
              disabled={!activeChapterId}
              onClick={() => handleNavigate("read")}
              className={`transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:text-slate-300 ${
                stage === "read"
                  ? "text-slate-900 underline decoration-[#1D4ED8] decoration-2 underline-offset-[10px]"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              沉浸阅读
            </button>
            <button
              type="button"
              onClick={() => handleNavigate("vocab")}
              className={`transition-colors whitespace-nowrap shrink-0 ${
                stage === "vocab"
                  ? "text-slate-900 underline decoration-[#1D4ED8] decoration-2 underline-offset-[10px]"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              词汇记忆
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            {stage === "chat" && (returnedFromReader || progress.ready_to_read) ? (
              <button
                type="button"
                onClick={() => handleNavigate("read")}
                className="rounded-lg bg-[#047857] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#065F46] whitespace-nowrap shrink-0"
              >
                {returnedFromReader ? "回到原文" : "去读本章"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleNavigate("import")}
                className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                新章节
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Global Error Notice */}
      {errorMsg && (
        <div
          role="alert"
          className="mx-auto mt-4 flex max-w-[1280px] items-center justify-between gap-4 px-6"
        >
          <div className="flex w-full items-center justify-between gap-4 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-xs font-medium underline underline-offset-2 whitespace-nowrap shrink-0"
            >
              关闭
            </button>
          </div>
        </div>
      )}

      {/* Stage Content */}
      <main>
        {stage === "import" && (
          <ImportView
            chapters={chapters}
            vocabSummary={vocabSummary}
            isSubmitting={isImporting}
            onImportChapter={handleImportChapter}
            onOpenChapter={handleOpenChapter}
            onDeleteChapter={handleDeleteChapter}
          />
        )}

        {stage === "minesweeper" && activeChapterId && (
          <MinesweeperView
            chapterTitle={activeTitle}
            candidates={candidates}
            isSubmitting={isSubmittingMinesweeper}
            onSubmitMinesweeper={handleSubmitMinesweeper}
            onSkipToRead={() => handleNavigate("read")}
          />
        )}

        {stage === "chat" && activeChapterId && (
          <GroundedWordStudioView
            chapterId={activeChapterId}
            chapterTitle={activeTitle}
            summary={activeSummary}
            targets={targets}
            progress={progress}
            focusedLemma={focusedLemma}
            returnedFromReader={returnedFromReader}
            onSelectLemma={(lemma) => setFocusedLemma(lemma)}
            onSyncTargetsAndProgress={handleSyncTargetsAndProgress}
            onRecoverChapter={recoverActiveChapter}
            onProceedToRead={handleReturnToReader}
          />
        )}

        {stage === "read" && activeChapterId && (
          <ImmersiveReaderView
            readerData={readerData}
            isLoading={isLoadingReader}
            readerError={readerError}
            isFinishing={isFinishing}
            finishReport={finishReport}
            markedLemmas={readerMarkedLemmas}
            onLookupReadWord={handleLookupReadWord}
            onMarkWordToStudy={handleMarkWordToStudy}
            onStudyWordImmediately={handleStudyWordImmediately}
            onGoStudyMarkedWords={handleGoStudyMarkedWords}
            onFinishChapter={handleFinishChapter}
            onRetryLoad={() => void loadReaderPayload(activeChapterId)}
            onBackToImport={() => handleNavigate("import")}
          />
        )}

        {stage === "vocab" && (
          <VocabBankView vocab={vocabList} isLoading={isLoadingVocab} />
        )}
      </main>
    </div>
  );
}

