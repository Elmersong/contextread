import React, { useMemo, useState } from "react";
import type { UserVocabItem } from "../types";

interface VocabBankViewProps {
  vocab: UserVocabItem[];
  isLoading: boolean;
}

type VocabFilter = "all" | "produced" | "understood" | "review";

function formatLevel(level: number): string {
  if (level >= 3) return "Lv.3 主动产出";
  if (level === 2) return "Lv.2 理解达标";
  if (level === 1) return "Lv.1 已曝光";
  return "Lv.0 陌生词";
}

export const VocabBankView: React.FC<VocabBankViewProps> = ({
  vocab,
  isLoading,
}) => {
  const [filter, setFilter] = useState<VocabFilter>("all");

  const filtered = useMemo(() => {
    if (filter === "produced") return vocab.filter((v) => v.level >= 3);
    if (filter === "understood") return vocab.filter((v) => v.level === 2);
    if (filter === "review") return vocab.filter((v) => v.prob < 0.5);
    return vocab;
  }, [vocab, filter]);

  return (
    <div className="mx-auto max-w-[1100px] px-6 py-10 lg:py-14">
      <div className="mb-8 flex flex-col justify-between gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 sm:text-3xl">
            个人词汇记忆模型
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            实时记录每一次扫雷、场景对话评估与阅读查词回流后的掌握概率与稳定度。
          </p>
        </div>

        {/* Functional interactive filter tabs */}
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0">
          {(
            [
              { id: "all", label: "全部" },
              { id: "produced", label: "主动产出" },
              { id: "understood", label: "理解达标" },
              { id: "review", label: "待复现" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <p className="py-12 text-sm text-slate-500">正在加载词汇记录...</p>
      ) : filtered.length === 0 ? (
        <p className="py-12 text-sm text-slate-500">
          当前筛选下暂无词条。导入章节并完成一次 60 秒扫雷后，词汇模型会自动在这里生长。
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-3">词元 (Lemma)</th>
                <th className="px-5 py-3">掌握概率</th>
                <th className="px-5 py-3">当前层级</th>
                <th className="px-5 py-3">稳定度</th>
                <th className="px-5 py-3">下次复现章节</th>
                <th className="px-5 py-3">最近更新</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((item) => (
                <tr key={item.lemma} className="hover:bg-slate-50/60">
                  <td className="font-serif-book px-5 py-3 font-medium text-slate-900">
                    {item.lemma}
                  </td>
                  <td className="font-mono-tabular px-5 py-3">
                    <span
                      className={
                        item.prob >= 0.8
                          ? "text-[#047857]"
                          : item.prob < 0.4
                          ? "text-[#BE123C]"
                          : "text-slate-700"
                      }
                    >
                      {Math.round(item.prob * 100)}%
                    </span>
                  </td>
                  <td className="px-5 py-3 text-slate-700">
                    {formatLevel(item.level)}
                  </td>
                  <td className="font-mono-tabular px-5 py-3 text-slate-600">
                    {item.stability.toFixed(1)}×
                  </td>
                  <td className="font-mono-tabular px-5 py-3 text-slate-600">
                    {item.next_review_chapter > 0
                      ? `第 ${item.next_review_chapter} 章`
                      : "—"}
                  </td>
                  <td className="font-mono-tabular px-5 py-3 text-xs text-slate-400">
                    {item.last_updated}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
