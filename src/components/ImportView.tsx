import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookMarked,
  BookOpen,
  CheckCircle2,
  FileText,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { SAMPLE_CHAPTERS } from "../sampleChapters";
import {
  extractChaptersFromPdfFileLocally,
  type PdfProgressInfo,
} from "../utils/clientPdfExtractor";
import {
  deleteLocalBook,
  listLocalBooks,
  saveLocalBook,
} from "../utils/bookshelfStorage";
import type {
  ChapterListItem,
  SavedBookChapter,
  SavedBookRecord,
  VocabSummary,
} from "../types";

interface ImportViewProps {
  chapters: ChapterListItem[];
  vocabSummary: VocabSummary | null;
  isSubmitting: boolean;
  onImportChapter: (
    title: string,
    content: string,
    startMode?: "minesweeper" | "read"
  ) => Promise<void>;
  onOpenChapter: (
    chapterId: number,
    preferStage?: "minesweeper" | "chat" | "read"
  ) => Promise<void>;
  onDeleteChapter: (chapterId: number) => Promise<void>;
}

type ImportMode = "pdf" | "paste";
type ChapterFilter = "all" | "unread" | "started";

const MAX_PDF_MB = 300;
const CHAPTERS_PER_RANGE = 15;

export const ImportView: React.FC<ImportViewProps> = ({
  chapters,
  vocabSummary,
  isSubmitting,
  onImportChapter,
  onOpenChapter,
  onDeleteChapter,
}) => {
  const [mode, setMode] = useState<ImportMode>("pdf");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  // Persistent PDF Bookshelf state
  const [savedBooks, setSavedBooks] = useState<SavedBookRecord[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [showUploadDropzone, setShowUploadDropzone] = useState(false);

  // PDF local parsing state
  const [isExtractingPdf, setIsExtractingPdf] = useState(false);
  const [parseProgress, setParseProgress] = useState<PdfProgressInfo | null>(
    null
  );
  const [importingPdfIdx, setImportingPdfIdx] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Fast Chapter Picker state (search + filter + range tabs)
  const [chapterQuery, setChapterQuery] = useState("");
  const [chapterFilter, setChapterFilter] = useState<ChapterFilter>("all");
  const [activeRangeIdx, setActiveRangeIdx] = useState(0);

  const safeChapters = Array.isArray(chapters) ? chapters : [];

  // Map imported chapter titles -> existing ChapterListItem for instant status & deduplication
  const importedChapterByTitle = useMemo(() => {
    const map = new Map<string, ChapterListItem>();
    for (const ch of safeChapters) {
      map.set(ch.title.trim().toLowerCase(), ch);
    }
    return map;
  }, [safeChapters]);

  // Load saved books from IndexedDB + SQLite server on mount
  useEffect(() => {
    let cancelled = false;
    const loadBookshelf = async () => {
      const localList = await listLocalBooks();
      const byFilename = new Map<string, SavedBookRecord>();
      for (const b of localList) {
        byFilename.set(b.filename, b);
      }

      // Also pull any server-persisted books not yet in IndexedDB
      try {
        const res = await fetch("/api/books");
        if (res.ok) {
          const data = (await res.json()) as {
            books?: Array<{
              id: number;
              filename: string;
              title: string;
              page_count: number;
              chapter_count: number;
              detection_method: "outline" | "headings" | "sections";
              created_at: string;
            }>;
          };
          for (const sb of data.books || []) {
            if (!byFilename.has(sb.filename)) {
              try {
                const detailRes = await fetch(`/api/books/${sb.id}`);
                if (detailRes.ok) {
                  const detailData = (await detailRes.json()) as {
                    book?: {
                      id: number;
                      filename: string;
                      title: string;
                      page_count: number;
                      chapter_count: number;
                      detection_method: "outline" | "headings" | "sections";
                      created_at: string;
                      chapters: SavedBookChapter[];
                    };
                  };
                  if (detailData.book && Array.isArray(detailData.book.chapters)) {
                    const hydrated: SavedBookRecord = {
                      id: `server-${detailData.book.id}`,
                      server_id: detailData.book.id,
                      filename: detailData.book.filename,
                      title: detailData.book.title,
                      page_count: detailData.book.page_count,
                      chapter_count: detailData.book.chapters.length,
                      detection_method: detailData.book.detection_method,
                      created_at: detailData.book.created_at,
                      chapters: detailData.book.chapters,
                    };
                    byFilename.set(hydrated.filename, hydrated);
                    void saveLocalBook(hydrated);
                  }
                }
              } catch {
                // ignore single book fetch error
              }
            }
          }
        }
      } catch {
        // IndexedDB list is still available offline
      }

      if (cancelled) return;
      const merged = Array.from(byFilename.values()).sort((a, b) =>
        b.created_at.localeCompare(a.created_at)
      );
      setSavedBooks(merged);
      if (merged.length > 0) {
        setSelectedBookId((prev) =>
          prev && merged.some((b) => b.id === prev) ? prev : merged[0].id
        );
      }
    };

    void loadBookshelf();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedBook = useMemo(
    () => savedBooks.find((b) => b.id === selectedBookId) || null,
    [savedBooks, selectedBookId]
  );

  // Reset picker filters when switching books
  useEffect(() => {
    setChapterQuery("");
    setChapterFilter("all");
    setActiveRangeIdx(0);
  }, [selectedBookId]);

  // Reset range index when query/filter changes
  useEffect(() => {
    setActiveRangeIdx(0);
  }, [chapterQuery, chapterFilter]);

  const wordCount = content.trim()
    ? (content.match(/\b[A-Za-z]+\b/g) || []).length
    : 0;

  const handleLoadSample = (sampleId: string) => {
    const sample = SAMPLE_CHAPTERS.find((s) => s.id === sampleId);
    if (!sample) return;
    setMode("paste");
    setTitle(sample.title);
    setContent(sample.content);
    setLocalError(null);
  };

  const handlePdfFile = async (file: File) => {
    setLocalError(null);
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setLocalError("请选择 .pdf 格式的英文书籍或文章。");
      return;
    }
    if (file.size > MAX_PDF_MB * 1024 * 1024) {
      setLocalError(`单个 PDF 文件暂不支持超过 ${MAX_PDF_MB}MB。`);
      return;
    }

    setIsExtractingPdf(true);
    setParseProgress({ phase: "loading", currentPage: 0, totalPages: 0 });
    try {
      // 1. Parse 100% locally in browser Web Worker (supports huge PDFs, zero upload cap)
      const extracted = await extractChaptersFromPdfFileLocally(file, (info) =>
        setParseProgress(info)
      );

      if (!extracted || !Array.isArray(extracted.chapters) || extracted.chapters.length === 0) {
        throw new Error(
          "未能从该 PDF 提取出有效英文文本章节（可能是纯图片扫描版 PDF）。"
        );
      }

      const bookTitle =
        extracted.filename.replace(/\.pdf$/i, "").trim() || "Imported Book";
      const createdAt = new Date().toISOString();

      // 2. Persist compact extracted text chapters to SQLite server (best-effort)
      let serverId: number | null = null;
      try {
        const saveRes = await fetch("/api/books", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename: extracted.filename,
            title: bookTitle,
            page_count: extracted.page_count,
            detection_method: extracted.detection_method,
            chapters: extracted.chapters,
          }),
        });
        if (saveRes.ok) {
          const savedJson = (await saveRes.json()) as { book?: { id?: number } };
          if (typeof savedJson?.book?.id === "number") {
            serverId = savedJson.book.id;
          }
        }
      } catch {
        // Still saved in browser IndexedDB below
      }

      const bookRecord: SavedBookRecord = {
        id: serverId ? `server-${serverId}` : `local-${Date.now()}`,
        server_id: serverId,
        filename: extracted.filename,
        title: bookTitle,
        page_count: extracted.page_count,
        chapter_count: extracted.chapters.length,
        detection_method: extracted.detection_method,
        created_at: createdAt,
        chapters: extracted.chapters,
      };

      // 3. Always save permanently in browser IndexedDB so user never needs to re-upload
      await saveLocalBook(bookRecord);

      setSavedBooks((prev) => {
        const withoutSameName = prev.filter(
          (b) => b.filename !== bookRecord.filename
        );
        return [bookRecord, ...withoutSameName];
      });
      setSelectedBookId(bookRecord.id);
      setShowUploadDropzone(false);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : "PDF 解析失败，请确认文件未加密且包含可选中的英文文字层。"
      );
    } finally {
      setIsExtractingPdf(false);
      setParseProgress(null);
    }
  };

  const handleDeleteBook = async (book: SavedBookRecord) => {
    setLocalError(null);
    await deleteLocalBook(book.id);
    if (book.server_id) {
      void fetch(`/api/books/${book.server_id}`, { method: "DELETE" }).catch(
        () => {}
      );
    }
    setSavedBooks((prev) => {
      const next = prev.filter((b) => b.id !== book.id);
      if (selectedBookId === book.id) {
        setSelectedBookId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleOpenOrImportBookChapter = async (
    ch: SavedBookChapter,
    startMode: "minesweeper" | "read" = "minesweeper"
  ) => {
    setLocalError(null);
    const existing = importedChapterByTitle.get(ch.title.trim().toLowerCase());
    if (existing) {
      if (startMode === "read") {
        await onOpenChapter(existing.id, "read");
        return;
      }
      const isPreheated =
        Boolean(existing.summary) || existing.target_count <= 15;
      await onOpenChapter(existing.id, isPreheated ? "chat" : "minesweeper");
      return;
    }
    setImportingPdfIdx(ch.index);
    try {
      await onImportChapter(ch.title, ch.content, startMode);
    } finally {
      setImportingPdfIdx(null);
    }
  };

  const handleSubmitPaste = async (
    e: React.FormEvent,
    startMode: "minesweeper" | "read" = "minesweeper"
  ) => {
    e.preventDefault();
    setLocalError(null);
    if (!title.trim()) {
      setLocalError("请填写章节标题。");
      return;
    }
    if (content.trim().length < 80) {
      setLocalError("请粘贴至少 80 个字符的英文章节正文。");
      return;
    }
    await onImportChapter(title.trim(), content.trim(), startMode);
  };

  const bookChapters = useMemo(
    () => (Array.isArray(selectedBook?.chapters) ? selectedBook.chapters : []),
    [selectedBook]
  );

  const startedCountInBook = useMemo(() => {
    let count = 0;
    for (const ch of bookChapters) {
      if (importedChapterByTitle.has(ch.title.trim().toLowerCase())) {
        count++;
      }
    }
    return count;
  }, [bookChapters, importedChapterByTitle]);

  const filteredBookChapters = useMemo(() => {
    const q = chapterQuery.trim().toLowerCase();
    return bookChapters.filter((ch) => {
      const isStarted = importedChapterByTitle.has(ch.title.trim().toLowerCase());
      if (chapterFilter === "started" && !isStarted) return false;
      if (chapterFilter === "unread" && isStarted) return false;
      if (!q) return true;
      return (
        ch.title.toLowerCase().includes(q) ||
        String(ch.index).includes(q) ||
        `p.${ch.start_page}`.includes(q) ||
        String(ch.start_page).includes(q)
      );
    });
  }, [bookChapters, chapterFilter, chapterQuery, importedChapterByTitle]);

  const rangeCount = Math.max(
    1,
    Math.ceil(filteredBookChapters.length / CHAPTERS_PER_RANGE)
  );
  const safeRangeIdx = Math.min(activeRangeIdx, rangeCount - 1);
  const visibleBookChapters = useMemo(() => {
    if (filteredBookChapters.length <= CHAPTERS_PER_RANGE) {
      return filteredBookChapters;
    }
    const start = safeRangeIdx * CHAPTERS_PER_RANGE;
    return filteredBookChapters.slice(start, start + CHAPTERS_PER_RANGE);
  }, [filteredBookChapters, safeRangeIdx]);

  const detectionLabel =
    selectedBook?.detection_method === "outline"
      ? "按 PDF 目录书签自动拆分"
      : selectedBook?.detection_method === "headings"
      ? "按章节标题自动识别拆分"
      : "按阅读篇幅智能切分";

  const progressText = useMemo(() => {
    if (!parseProgress) return "正在本地解析 PDF 并识别章节目录...";
    if (parseProgress.phase === "loading") {
      return "正在本地读取 PDF 文件（大文件无需上传服务器，直接在本地解析）...";
    }
    if (parseProgress.phase === "reading" && parseProgress.totalPages > 0) {
      return `正在本地提取文字：第 ${parseProgress.currentPage} / ${parseProgress.totalPages} 页...`;
    }
    return "正在整理章节目录并保存到本地书架...";
  }, [parseProgress]);

  const progressPercent =
    parseProgress &&
    parseProgress.phase === "reading" &&
    parseProgress.totalPages > 0
      ? Math.min(
          100,
          Math.round((parseProgress.currentPage / parseProgress.totalPages) * 100)
        )
      : parseProgress?.phase === "splitting"
      ? 96
      : 10;

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-10 lg:py-14">
      <div className="mb-10 max-w-2xl">
        <p className="mb-2 text-xs font-medium tracking-wide text-slate-500">
          本地书架一次解析 · 60秒扫雷 · 单词实物精学 · 原版直读双向闭环
        </p>
        <h1 className="font-display text-balance-title text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
          导入英文 PDF 整书存入书架，随时挑章学完即读
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-slate-600">
          整本 PDF 直接在浏览器本地解析（支持大体积书籍），拆好的全部章节会自动保存在书架中，下次无需重复上传，支持按关键词或章节区间快速挑章学习。
        </p>
      </div>

      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12">
        {/* Left Main Column: Persistent PDF Bookshelf + Fast Chapter Picker / Paste Importer */}
        <section className="lg:col-span-8">
          <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
            {/* Mode Switcher */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode("pdf");
                    setLocalError(null);
                  }}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mode === "pdf"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  我的 PDF 书架 ({savedBooks.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("paste");
                    setLocalError(null);
                  }}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    mode === "paste"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  手动粘贴文本
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span>样章：</span>
                {SAMPLE_CHAPTERS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleLoadSample(sample.id)}
                    className="font-medium text-[#1D4ED8] underline-offset-4 hover:underline whitespace-nowrap shrink-0"
                  >
                    {sample.label}
                  </button>
                ))}
              </div>
            </div>

            {mode === "pdf" ? (
              <div className="space-y-6">
                {/* Hidden file input reused by both dropzone & "添加新书" button */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handlePdfFile(file);
                    e.target.value = "";
                  }}
                />

                {/* Saved Bookshelf Shelf Selector (when >= 1 book is already saved) */}
                {savedBooks.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                        <BookMarked className="h-4 w-4 text-[#1D4ED8]" />
                        <span>已保存的整书（解析一次即可永久选章，无需重复上传）</span>
                      </div>
                      <button
                        type="button"
                        disabled={isExtractingPdf}
                        onClick={() =>
                          setShowUploadDropzone((prev) => !prev)
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:border-slate-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>
                          {showUploadDropzone ? "收起上传区" : "导入新 PDF 书籍"}
                        </span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {savedBooks.map((book) => {
                        const isSelected = book.id === selectedBookId;
                        return (
                          <div
                            key={book.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 transition-colors ${
                              isSelected
                                ? "border-[#1D4ED8] bg-[#EFF6FF]/60"
                                : "border-slate-200 bg-slate-50/40 hover:border-slate-300"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedBookId(book.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-2">
                                <FileText
                                  className={`h-4 w-4 shrink-0 ${
                                    isSelected
                                      ? "text-[#1D4ED8]"
                                      : "text-slate-400"
                                  }`}
                                />
                                <span className="truncate text-sm font-medium text-slate-900">
                                  {book.title}
                                </span>
                              </div>
                              <div className="mt-0.5 pl-6 font-mono-tabular text-xs text-slate-500">
                                {book.page_count} 页 · {book.chapter_count} 章
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteBook(book)}
                              aria-label={`从书架移除 ${book.title}`}
                              title="从书架移除本书"
                              className="shrink-0 p-1.5 text-slate-400 transition-colors hover:text-[#BE123C]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Drag & Drop PDF Zone (always visible when bookshelf empty, or toggled on, or while extracting) */}
                {(savedBooks.length === 0 ||
                  showUploadDropzone ||
                  isExtractingPdf) && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) void handlePdfFile(file);
                    }}
                    className={`flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-9 text-center transition-colors ${
                      isDragging
                        ? "border-[#1D4ED8] bg-[#EFF6FF]"
                        : "border-slate-300 bg-slate-50/50 hover:border-slate-400"
                    }`}
                  >
                    <Upload className="h-7 w-7 text-slate-400" />
                    <p className="mt-3 text-sm font-medium text-slate-900">
                      {isExtractingPdf
                        ? progressText
                        : "拖入英文原版书或论文 PDF，或点击选择文件"}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      浏览器本地直接解析拆章（支持最大 {MAX_PDF_MB}MB 大体积书籍，解析一次自动永久存入书架）
                    </p>

                    {isExtractingPdf && (
                      <div className="mt-4 w-full max-w-sm">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className="h-full bg-[#1D4ED8] transition-all duration-200"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={isExtractingPdf}
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-4 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {isExtractingPdf ? "本地解析中..." : "选择 PDF 文件"}
                    </button>
                  </div>
                )}

                {localError && (
                  <p className="text-sm text-[#BE123C]" role="alert">
                    {localError}
                  </p>
                )}

                {/* Selected Book Fast Chapter Picker */}
                {selectedBook && bookChapters.length > 0 && (
                  <div className="space-y-4 border-t border-slate-100 pt-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          {selectedBook.title}
                        </h2>
                        <p className="mt-0.5 font-mono-tabular text-xs text-slate-500">
                          共 {selectedBook.page_count} 页 · {bookChapters.length} 章 ·{" "}
                          {detectionLabel} · 已开始 {startedCountInBook} 章
                        </p>
                      </div>
                    </div>

                    {/* Search & Status Filter Bar */}
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={chapterQuery}
                          onChange={(e) => setChapterQuery(e.target.value)}
                          placeholder="按章节号、英文标题或页码快速定位..."
                          className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/50 pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                        />
                        {chapterQuery && (
                          <button
                            type="button"
                            onClick={() => setChapterQuery("")}
                            aria-label="清空搜索"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-4 text-xs font-medium shrink-0">
                        <button
                          type="button"
                          onClick={() => setChapterFilter("all")}
                          className={`pb-1 transition-colors whitespace-nowrap ${
                            chapterFilter === "all"
                              ? "border-b-2 border-[#1D4ED8] text-slate-900"
                              : "text-slate-500 hover:text-slate-900"
                          }`}
                        >
                          全部 ({bookChapters.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setChapterFilter("unread")}
                          className={`pb-1 transition-colors whitespace-nowrap ${
                            chapterFilter === "unread"
                              ? "border-b-2 border-[#1D4ED8] text-slate-900"
                              : "text-slate-500 hover:text-slate-900"
                          }`}
                        >
                          未开始 ({bookChapters.length - startedCountInBook})
                        </button>
                        <button
                          type="button"
                          onClick={() => setChapterFilter("started")}
                          className={`pb-1 transition-colors whitespace-nowrap ${
                            chapterFilter === "started"
                              ? "border-b-2 border-[#1D4ED8] text-slate-900"
                              : "text-slate-500 hover:text-slate-900"
                          }`}
                        >
                          已导入 ({startedCountInBook})
                        </button>
                      </div>
                    </div>

                    {/* Clean Range Selector when book has many chapters (> 15) */}
                    {rangeCount > 1 && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-slate-100 py-2.5 text-xs">
                        <span className="text-slate-400 shrink-0">章节区间：</span>
                        {Array.from({ length: rangeCount }, (_, idx) => {
                          const from = idx * CHAPTERS_PER_RANGE + 1;
                          const to = Math.min(
                            filteredBookChapters.length,
                            (idx + 1) * CHAPTERS_PER_RANGE
                          );
                          const isActive = idx === safeRangeIdx;
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setActiveRangeIdx(idx)}
                              className={`font-mono-tabular transition-colors whitespace-nowrap ${
                                isActive
                                  ? "font-semibold text-[#1D4ED8] underline decoration-2 underline-offset-4"
                                  : "text-slate-500 hover:text-slate-900"
                              }`}
                            >
                              {from}–{to}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Visible Chapters List */}
                    {visibleBookChapters.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        没有匹配当前筛选条件的章节。
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {visibleBookChapters.map((ch) => {
                          const existing = importedChapterByTitle.get(
                            ch.title.trim().toLowerCase()
                          );
                          const isPreheated = existing
                            ? Boolean(existing.summary) ||
                              existing.target_count <= 15
                            : false;

                          return (
                            <li
                              key={ch.index}
                              className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-baseline gap-2">
                                  <span className="font-mono-tabular text-xs text-slate-400 shrink-0">
                                    {String(ch.index).padStart(2, "0")}.
                                  </span>
                                  <span className="truncate text-sm font-medium text-slate-900">
                                    {ch.title}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono-tabular text-xs text-slate-400">
                                  <span>
                                    p.{ch.start_page}–{ch.end_page}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{ch.word_count} words</span>
                                  {existing && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="inline-flex items-center gap-1 font-sans font-medium text-[#047857]">
                                        <CheckCircle2 className="h-3 w-3" />
                                        {isPreheated
                                          ? `已精学 ${existing.cleared_count}/${existing.target_count} 词`
                                          : `待扫雷 ${existing.target_count} 词`}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <p className="mt-1 line-clamp-1 font-serif-book text-xs text-slate-500">
                                  {ch.preview}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={
                                    isSubmitting || importingPdfIdx !== null
                                  }
                                  onClick={() =>
                                    void handleOpenOrImportBookChapter(
                                      ch,
                                      "read"
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                                >
                                  <BookOpen className="h-3.5 w-3.5" />
                                  <span>
                                    {importingPdfIdx === ch.index
                                      ? "正在打开..."
                                      : "直接阅读"}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    isSubmitting || importingPdfIdx !== null
                                  }
                                  onClick={() =>
                                    void handleOpenOrImportBookChapter(
                                      ch,
                                      "minesweeper"
                                    )
                                  }
                                  className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap ${
                                    existing
                                      ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]"
                                      : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                                  }`}
                                >
                                  <span>
                                    {existing
                                      ? isPreheated
                                        ? "继续精学"
                                        : "继续扫雷"
                                      : "扫雷预热"}
                                  </span>
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleSubmitPaste} className="space-y-5">
                <div>
                  <label
                    htmlFor="chapter-title"
                    className="mb-1.5 block text-sm font-medium text-slate-700"
                  >
                    章节标题
                  </label>
                  <input
                    id="chapter-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：Chapter 1: The World Before Brains"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="chapter-content"
                      className="text-sm font-medium text-slate-700"
                    >
                      英文原文内容
                    </label>
                    <span className="font-mono-tabular text-xs text-slate-500">
                      {wordCount} words
                    </span>
                  </div>
                  <textarea
                    id="chapter-content"
                    rows={11}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder="在此粘贴一章完整的英文原版书文本..."
                    className="font-serif-book w-full resize-y rounded-lg border border-slate-200 bg-slate-50/50 px-4 py-3 text-[15px] leading-relaxed text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                  />
                </div>

                {localError && (
                  <p className="text-sm text-[#BE123C]" role="alert">
                    {localError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                  <p className="text-xs text-slate-500">
                    可直接进入原版直读边读边点词现场学，或先做 60 秒扫雷预热生词
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={(e) => void handleSubmitPaste(e, "read")}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <BookOpen className="h-4 w-4" />
                      <span>
                        {isSubmitting ? "正在打开..." : "跳过扫雷，直接阅读"}
                      </span>
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <span>进入 60 秒扫雷</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </section>

        {/* Right Reference Column: Vocab Summary & Recent Chapters */}
        <aside className="space-y-8 lg:col-span-4">
          {vocabSummary && (
            <div className="border-b border-slate-200 pb-6">
              <h2 className="text-sm font-semibold text-slate-900">
                个人词汇记忆库
              </h2>
              <div className="mt-4 grid grid-cols-3 gap-4">
                <div>
                  <div className="font-mono-tabular text-2xl font-medium text-slate-900">
                    {vocabSummary.mastered || 0}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">已掌握</div>
                </div>
                <div>
                  <div className="font-mono-tabular text-2xl font-medium text-[#047857]">
                    {vocabSummary.produced || 0}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">主动运用</div>
                </div>
                <div>
                  <div className="font-mono-tabular text-2xl font-medium text-[#BE123C]">
                    {vocabSummary.needs_review || 0}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">待精学</div>
                </div>
              </div>
            </div>
          )}

          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                最近学习章节
              </h2>
              <span className="font-mono-tabular text-xs text-slate-500">
                {safeChapters.length} 篇
              </span>
            </div>

            {safeChapters.length === 0 ? (
              <p className="text-sm leading-relaxed text-slate-500">
                还没有学习记录。在左侧书架选择任意一章，或点击上方样章立即开始。
              </p>
            ) : (
              <ul className="divide-y divide-slate-200 border-t border-slate-200">
                {safeChapters.map((ch) => {
                  const isPreheated = Boolean(ch.summary) || ch.target_count <= 15;
                  return (
                    <li key={ch.id} className="py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenChapter(
                                ch.id,
                                isPreheated ? "chat" : "minesweeper"
                              )
                            }
                            className="line-clamp-1 text-left text-sm font-medium text-slate-900 transition-colors hover:text-[#1D4ED8]"
                          >
                            {ch.title}
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono-tabular text-xs text-slate-500">
                            <span>第 {ch.id} 章</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {isPreheated
                                ? `已精学 ${ch.cleared_count}/${ch.target_count} 词`
                                : `待扫雷 ${ch.target_count} 词`}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onDeleteChapter(ch.id)}
                          aria-label={`删除 ${ch.title}`}
                          className="p-1.5 text-slate-400 transition-colors hover:text-[#BE123C] shrink-0"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="mt-2.5 flex items-center gap-4 text-xs font-medium">
                        <button
                          type="button"
                          onClick={() => onOpenChapter(ch.id, "read")}
                          className="inline-flex items-center gap-1 text-slate-900 hover:text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                          <span>直接阅读</span>
                        </button>
                        {!isPreheated ? (
                          <button
                            type="button"
                            onClick={() => onOpenChapter(ch.id, "minesweeper")}
                            className="text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                          >
                            60秒扫雷
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenChapter(ch.id, "chat")}
                            className="text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                          >
                            单词实景精学
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
