import React, { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Check, Pause, Play, RotateCcw } from "lucide-react";
import type { CandidateWord } from "../types";

interface MinesweeperViewProps {
  chapterTitle: string;
  candidates: CandidateWord[];
  isSubmitting: boolean;
  onSubmitMinesweeper: (clickedLemmas: string[]) => Promise<void>;
  onSkipToRead: () => void;
}

export const MinesweeperView: React.FC<MinesweeperViewProps> = ({
  chapterTitle,
  candidates,
  isSubmitting,
  onSubmitMinesweeper,
  onSkipToRead,
}) => {
  const [clicked, setClicked] = useState<Set<string>>(() => new Set());
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [isRunning, setIsRunning] = useState(true);
  const [hoveredContext, setHoveredContext] = useState<CandidateWord | null>(
    null
  );

  useEffect(() => {
    setClicked(new Set());
    setSecondsLeft(60);
    setIsRunning(true);
  }, [chapterTitle, candidates.length]);

  useEffect(() => {
    if (!isRunning || secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, secondsLeft]);

  const toggleWord = (lemma: string) => {
    setClicked((prev) => {
      const next = new Set(prev);
      if (next.has(lemma)) {
        next.delete(lemma);
      } else {
        next.add(lemma);
      }
      return next;
    });
  };

  const formattedTime = `00:${String(secondsLeft).padStart(2, "0")}`;

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-8 lg:py-12">
      {/* Stage Header & 60s Timer Bar */}
      <div className="mb-8 flex flex-col justify-between gap-6 border-b border-slate-200 pb-6 md:flex-row md:items-end">
        <div className="max-w-xl">
          <div className="mb-1.5 flex items-center gap-2 text-xs text-slate-500">
            <span>阶段 A · 60 秒章节扫雷</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{chapterTitle}</span>
          </div>
          <h1 className="font-display text-balance-title text-2xl font-semibold text-slate-900 sm:text-3xl">
            快速扫一眼，只点击你不认识或拿不准的词
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            未点击的词视为已认识（掌握概率设为 85%）；点击的词将按频次优先排序，挑出最影响阅读的 Top 12 个核心障碍词进入对话预热。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 shrink-0">
          <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2">
            <span
              className={`font-mono-tabular text-lg font-medium ${
                secondsLeft <= 10 ? "text-[#BE123C]" : "text-slate-900"
              }`}
            >
              {formattedTime}
            </span>
            <button
              type="button"
              onClick={() => setIsRunning((r) => !r)}
              aria-label={isRunning ? "暂停计时" : "继续计时"}
              className="p-1 text-slate-500 hover:text-slate-900"
            >
              {isRunning ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSecondsLeft(60);
                setIsRunning(true);
              }}
              aria-label="重置 60 秒计时"
              className="p-1 text-slate-500 hover:text-slate-900"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onSkipToRead}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-500 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <BookOpen className="h-4 w-4" />
            <span>跳过扫雷，直接阅读</span>
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onSubmitMinesweeper(Array.from(clicked))}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <span>
              {isSubmitting
                ? "正在生成预热清单..."
                : `提交扫雷（已选 ${clicked.size} 词）`}
            </span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Subtle status strip */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
        <div className="flex items-center gap-3 font-mono-tabular">
          <span>候选词 {candidates.length} 个</span>
          <span aria-hidden="true">·</span>
          <span>已标记陌生词 {clicked.size} 个</span>
          {secondsLeft === 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-[#BE123C]">
                60 秒时间到，可以直接提交了
              </span>
            </>
          )}
        </div>
        {clicked.size > 0 && (
          <button
            type="button"
            onClick={() => setClicked(new Set())}
            className="text-slate-500 underline-offset-4 hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
          >
            清空已选
          </button>
        )}
      </div>

      {/* Tactile Word Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {candidates.map((cand) => {
          const isSelected = clicked.has(cand.lemma);
          return (
            <button
              key={cand.lemma}
              type="button"
              onClick={() => toggleWord(cand.lemma)}
              onMouseEnter={() => setHoveredContext(cand)}
              onFocus={() => setHoveredContext(cand)}
              aria-pressed={isSelected}
              className={`group flex min-h-[76px] flex-col justify-between rounded-lg border px-4 py-3 text-left transition-colors ${
                isSelected
                  ? "border-[#BE123C] bg-[#FFF1F2] text-slate-900"
                  : "border-slate-200 bg-white text-slate-900 hover:border-slate-400"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-serif-book text-[17px] font-medium tracking-tight truncate">
                  {cand.lemma}
                </span>
                {isSelected && (
                  <Check className="h-4 w-4 text-[#BE123C] shrink-0" />
                )}
              </div>

              <div className="mt-2 flex items-center justify-between text-xs">
                <span className="font-mono-tabular text-slate-500">
                  ×{cand.freq}
                </span>
                <span
                  className={
                    isSelected
                      ? "font-medium text-[#BE123C]"
                      : "text-slate-400 group-hover:text-slate-600"
                  }
                >
                  {isSelected ? "不认识" : "点击标记"}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Quiet bottom context preview line (helps user recognize polysemous words without spoiling) */}
      <div className="mt-6 min-h-[48px] border-t border-slate-200 pt-4 text-sm text-slate-600">
        {hoveredContext ? (
          <p className="leading-relaxed">
            <span className="mr-2 font-mono-tabular text-xs font-medium text-slate-500">
              原句速览 ({hoveredContext.lemma}):
            </span>
            <span className="font-serif-book italic text-slate-700">
              “{hoveredContext.context_sentence}”
            </span>
          </p>
        ) : (
          <p className="text-xs text-slate-400">
            悬停任意词卡可预览该词在本章中的原句语境；直接点击即可快速勾选。
          </p>
        )}
      </div>
    </div>
  );
};
