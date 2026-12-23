import React, { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Sparkles,
  X,
} from "lucide-react";
import type {
  ContextualDefinition,
  FinishReport,
  ReaderPayload,
} from "../types";

interface ImmersiveReaderViewProps {
  readerData: ReaderPayload | null;
  isLoading: boolean;
  readerError?: string | null;
  isFinishing: boolean;
  finishReport: FinishReport | null;
  markedLemmas: Set<string>;
  onLookupReadWord: (
    word: string,
    sentence: string
  ) => Promise<ContextualDefinition | null>;
  onMarkWordToStudy: (word: string, sentence: string) => Promise<string | null>;
  onStudyWordImmediately: (word: string, sentence: string) => Promise<void>;
  onGoStudyMarkedWords: () => void;
  onFinishChapter: (feeling: "smooth" | "bumpy" | "hard") => Promise<void>;
  onRetryLoad?: () => void;
  onBackToImport: () => void;
}

function splitParagraphIntoSentences(paragraph: string): string[] {
  const parts = paragraph.match(/[^.!?]+(?:[.!?]+["”’']?|$)/g);
  return parts ? parts.map((s) => s.trim()).filter(Boolean) : [paragraph];
}

export const ImmersiveReaderView: React.FC<ImmersiveReaderViewProps> = ({
  readerData,
  isLoading,
  readerError,
  isFinishing,
  finishReport,
  markedLemmas,
  onLookupReadWord,
  onMarkWordToStudy,
  onStudyWordImmediately,
  onGoStudyMarkedWords,
  onFinishChapter,
  onRetryLoad,
  onBackToImport,
}) => {
  const [selectedWord, setSelectedWord] = useState<{
    word: string;
    sentence: string;
  } | null>(null);
  const [definition, setDefinition] = useState<ContextualDefinition | null>(
    null
  );
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [isMarking, setIsMarking] = useState(false);
  const [isJumpingToStudio, setIsJumpingToStudio] = useState(false);
  const [lookupCount, setLookupCount] = useState(0);

  const paragraphs = useMemo(() => {
    if (!readerData?.content) return [];
    return readerData.content
      .replace(/\r\n/g, "\n")
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [readerData?.content]);

  const handleWordClick = async (word: string, sentence: string) => {
    setSelectedWord({ word, sentence });
    setDefinition(null);
    setIsLookingUp(true);
    const result = await onLookupReadWord(word, sentence);
    setDefinition(result);
    setIsLookingUp(false);
    if (result) {
      setLookupCount((c) => c + 1);
    }
  };

  const handleMarkClick = async () => {
    if (!selectedWord || !definition || isMarking) return;
    setIsMarking(true);
    try {
      await onMarkWordToStudy(definition.word, selectedWord.sentence);
    } finally {
      setIsMarking(false);
    }
  };

  const handleStudyNowClick = async () => {
    if (!selectedWord || !definition || isJumpingToStudio) return;
    setIsJumpingToStudio(true);
    try {
      await onStudyWordImmediately(definition.word, selectedWord.sentence);
    } finally {
      setIsJumpingToStudio(false);
    }
  };

  const isCurrentMarked = Boolean(
    definition && markedLemmas.has(definition.lemma)
  );
  const markedCount = markedLemmas.size;

  if (isLoading) {
    return (
      <div className="mx-auto max-w-[720px] px-6 py-20 text-center text-sm text-slate-500">
        正在排版原文...
      </div>
    );
  }

  if (!readerData) {
    return (
      <div className="mx-auto max-w-[600px] px-6 py-20">
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-900">
            {readerError || "未能加载本章原文"}
          </p>
          <div className="mt-5 flex items-center justify-center gap-3">
            {onRetryLoad && (
              <button
                type="button"
                onClick={onRetryLoad}
                className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
              >
                重新加载
              </button>
            )}
            <button
              type="button"
              onClick={onBackToImport}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-500 whitespace-nowrap"
            >
              返回章节列表
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-10 lg:py-14">
      <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12">
        {/* Clean Editorial Book Sheet — ZERO highlights on preheated words */}
        <article className="mx-auto w-full max-w-[66ch] lg:col-span-8 lg:col-start-2">
          <header className="mb-10 border-b border-slate-200 pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                阶段 C · 沉浸原版直读 · 点击任意单词即查释义或标记精学
              </p>
              {markedCount > 0 && (
                <button
                  type="button"
                  onClick={onGoStudyMarkedWords}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] transition-colors hover:text-[#1E40AF] lg:hidden whitespace-nowrap shrink-0"
                >
                  <span>去精学已标记生词 ({markedCount})</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <h1 className="font-display text-balance-title mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
              {readerData.title}
            </h1>
          </header>

          {/* Mobile inline lookup drawer (shows above text only when a word is clicked) */}
          {selectedWord && (
            <div className="mb-8 rounded-xl border border-slate-200 bg-white p-4 lg:hidden">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-serif-book text-lg font-semibold text-slate-900">
                    {selectedWord.word}
                  </span>
                  {definition?.pos && (
                    <span className="ml-2 font-mono-tabular text-xs text-slate-500">
                      {definition.pos}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedWord(null)}
                  aria-label="关闭释义"
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {isLookingUp ? (
                <p className="mt-2 text-xs text-slate-500">正在解析当前语境...</p>
              ) : definition ? (
                <div className="mt-1.5">
                  <p className="text-base font-medium text-[#1D4ED8]">
                    {definition.meaning_zh}
                  </p>
                  {definition.nuance_zh && (
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {definition.nuance_zh}
                    </p>
                  )}
                  <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      disabled={isJumpingToStudio}
                      onClick={() => void handleStudyNowClick()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>
                        {isJumpingToStudio ? "正在打开..." : "现场精学这个词"}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isMarking || isCurrentMarked}
                      onClick={() => void handleMarkClick()}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isCurrentMarked
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                          : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                      }`}
                    >
                      {isCurrentMarked ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>已加入待学</span>
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          <span>{isMarking ? "标记中..." : "先加入待学"}</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* Pure, unmarked book prose */}
          <div className="font-serif-book space-y-6 text-[19px] leading-[1.9] text-[#1E293B]">
            {paragraphs.map((para, pIdx) => {
              const sentences = splitParagraphIntoSentences(para);
              return (
                <p key={pIdx}>
                  {sentences.map((sentence, sIdx) => {
                    const tokens = sentence.match(
                      /([A-Za-z]+(?:['’-][A-Za-z]+)?)|([^A-Za-z]+)/g
                    ) || [sentence];
                    return (
                      <React.Fragment key={sIdx}>
                        {tokens.map((tok, tIdx) => {
                          const isWord = /^[A-Za-z]/.test(tok);
                          if (!isWord) {
                            return (
                              <React.Fragment key={tIdx}>{tok}</React.Fragment>
                            );
                          }
                          const isCurrent =
                            selectedWord?.word === tok &&
                            selectedWord?.sentence === sentence;
                          return (
                            <span
                              key={tIdx}
                              role="button"
                              tabIndex={0}
                              onClick={() => void handleWordClick(tok, sentence)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  void handleWordClick(tok, sentence);
                                }
                              }}
                              className={`cursor-pointer rounded-[2px] transition-colors hover:bg-slate-200/70 ${
                                isCurrent ? "bg-[#1D4ED8]/15 text-[#0F172A]" : ""
                              }`}
                            >
                              {tok}
                            </span>
                          );
                        })}
                        {sIdx < sentences.length - 1 ? " " : ""}
                      </React.Fragment>
                    );
                  })}
                </p>
              );
            })}
          </div>

          {/* Chapter Finish & Fluency Verification Section */}
          <section className="mt-16 border-t border-slate-200 pt-10">
            {!finishReport ? (
              <div>
                <h2 className="font-display text-2xl font-semibold text-slate-900">
                  本章已读完
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  选择你的真实阅读体感，系统将自动结算迁移成功的词汇并更新复习周期。
                </p>

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={isFinishing}
                    onClick={() => void onFinishChapter("smooth")}
                    className="rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    很顺畅
                  </button>
                  <button
                    type="button"
                    disabled={isFinishing}
                    onClick={() => void onFinishChapter("bumpy")}
                    className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:border-slate-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    有点卡
                  </button>
                  <button
                    type="button"
                    disabled={isFinishing}
                    onClick={() => void onFinishChapter("hard")}
                    className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:border-slate-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    太难了
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
                <div className="flex items-center gap-2.5 text-[#047857]">
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    本章阅读验收完成
                  </h2>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-6 border-b border-slate-100 pb-5 text-sm">
                  <div>
                    <span className="text-slate-500">预热迁移率：</span>
                    <span className="font-mono-tabular font-semibold text-[#047857]">
                      {finishReport.transfer_rate}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">迁移成功：</span>
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {finishReport.transferred_words.length} 词
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">阅读中回流复现：</span>
                    <span className="font-mono-tabular font-semibold text-[#BE123C]">
                      {finishReport.stumbled_words.length} 词
                    </span>
                  </div>
                </div>

                {finishReport.transferred_words.length > 0 && (
                  <div className="mt-5">
                    <h3 className="text-xs font-semibold text-slate-500">
                      迁移成功（未查词直接读懂 · 稳定度翻倍，推迟复习）
                    </h3>
                    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {finishReport.transferred_words.map((w) => (
                        <div
                          key={w.lemma}
                          className="flex items-center justify-between border-b border-slate-100 py-1.5 text-sm"
                        >
                          <span className="font-serif-book font-medium text-slate-900">
                            {w.lemma}
                          </span>
                          <span className="font-mono-tabular text-xs text-[#047857]">
                            {Math.round(w.prob * 100)}% · 第{w.next_review_chapter}章复查
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {finishReport.stumbled_words.length > 0 && (
                  <div className="mt-5">
                    <h3 className="text-xs font-semibold text-slate-500">
                      阅读查词回流（已自动加入本章待学并安排下章复现）
                    </h3>
                    <p className="font-serif-book mt-2 text-sm text-[#BE123C]">
                      {finishReport.stumbled_words.map((w) => w.lemma).join(" · ")}
                    </p>
                  </div>
                )}

                <div className="mt-7 flex flex-wrap items-center gap-3">
                  {(markedCount > 0 || finishReport.stumbled_words.length > 0) && (
                    <button
                      type="button"
                      onClick={onGoStudyMarkedWords}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap shrink-0"
                    >
                      <span>去精学标记生词</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onBackToImport}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>导入下一章</span>
                  </button>
                </div>
              </div>
            )}
          </section>
        </article>

        {/* Desktop Right Margin Contextual Lookup Card */}
        <aside className="hidden lg:sticky lg:top-24 lg:col-span-3 lg:block">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-slate-500">
                实时语境释义
              </h2>
              {selectedWord && (
                <button
                  type="button"
                  onClick={() => setSelectedWord(null)}
                  aria-label="关闭释义"
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {!selectedWord ? (
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                正文保持原版排版，不做任何高亮干扰。遇到生词直接点击，可查看语境释义、加入待学清单，或直接跳去实景精学。
              </p>
            ) : isLookingUp ? (
              <p className="mt-3 text-sm text-slate-500">
                正在解析 “{selectedWord.word}”...
              </p>
            ) : definition ? (
              <div className="mt-3">
                <div className="flex items-baseline gap-2">
                  <span className="font-serif-book text-xl font-semibold text-slate-900">
                    {definition.word}
                  </span>
                  {definition.pos && (
                    <span className="font-mono-tabular text-xs text-slate-500">
                      {definition.pos}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-base font-medium text-[#1D4ED8]">
                  {definition.meaning_zh}
                </p>
                {definition.nuance_zh && (
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {definition.nuance_zh}
                  </p>
                )}

                <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3.5">
                  <button
                    type="button"
                    disabled={isJumpingToStudio}
                    onClick={() => void handleStudyNowClick()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>
                      {isJumpingToStudio ? "正在打开精学..." : "现场精学这个词"}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={isMarking || isCurrentMarked}
                    onClick={() => void handleMarkClick()}
                    className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      isCurrentMarked
                        ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                        : "border-slate-300 bg-white text-slate-700 hover:border-slate-500"
                    }`}
                  >
                    {isCurrentMarked ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>已加入待学清单</span>
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="h-3.5 w-3.5" />
                        <span>{isMarking ? "正在加入..." : "先加入待学清单"}</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                  点「现场精学」学完后一键回到当前阅读位置继续读；也可先记入待学清单。
                </p>
              </div>
            ) : null}

            <div className="mt-5 space-y-2.5 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between font-mono-tabular text-xs text-slate-400">
                <span>本章累计查词</span>
                <span>{readerData.looked_up_count + lookupCount} 次</span>
              </div>

              {markedCount > 0 && (
                <button
                  type="button"
                  onClick={onGoStudyMarkedWords}
                  className="inline-flex w-full items-center justify-between rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-medium text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE]"
                >
                  <span>去精学已标记生词 ({markedCount})</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};

