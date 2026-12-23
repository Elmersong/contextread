import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { ExtractedPdfChapter, PdfExtractionResult } from "../types";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
}

function cleanPageText(raw: string): string {
  return raw
    .replace(/\u00a0/g, " ")
    .replace(/-\s*\n\s*([a-z])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function countWords(text: string): number {
  return (text.match(/\b[A-Za-z]+\b/g) || []).length;
}

function buildPageText(items: TextItemLike[]): string {
  const lines: string[] = [];
  let currentLine = "";
  let lastY: number | null = null;

  for (const item of items) {
    const str = item.str ?? "";
    const y = Array.isArray(item.transform) ? item.transform[5] : null;

    if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
      if (currentLine.trim()) {
        lines.push(currentLine.trim());
      }
      if (
        Math.abs(y - lastY) > 18 &&
        lines.length > 0 &&
        lines[lines.length - 1] !== ""
      ) {
        lines.push("");
      }
      currentLine = str;
    } else {
      if (
        currentLine &&
        str &&
        !currentLine.endsWith(" ") &&
        !str.startsWith(" ")
      ) {
        currentLine += " ";
      }
      currentLine += str;
    }

    if (item.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = "";
      lastY = null;
    } else if (y !== null) {
      lastY = y;
    }
  }

  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  while (lines.length > 0 && /^\d{1,4}$/.test(lines[0].trim())) {
    lines.shift();
  }
  while (lines.length > 0 && /^\d{1,4}$/.test(lines[lines.length - 1].trim())) {
    lines.pop();
  }

  const paragraphs: string[] = [];
  let para = "";
  for (const line of lines) {
    if (line === "") {
      if (para.trim()) {
        paragraphs.push(para.trim());
        para = "";
      }
    } else {
      if (para) {
        para = para.endsWith("-") ? para.slice(0, -1) + line : para + " " + line;
      } else {
        para = line;
      }
    }
  }
  if (para.trim()) {
    paragraphs.push(para.trim());
  }

  return cleanPageText(paragraphs.join("\n\n"));
}

const CHAPTER_HEADING_REGEX =
  /^(?:chapter\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b.*|part\s+(?:\d+|[ivxlcdm]+|one|two|three|five|four)\b.*|prologue\b.*|epilogue\b.*|introduction\b.*|preface\b.*|(?:\d{1,2})\.\s+[A-Z][A-Za-z0-9 ,:'’"–-]{3,70})$/i;

const SKIP_OUTLINE_TITLES =
  /^(cover|title page|copyright|contents|table of contents|dedication|acknowledgments|acknowledgements|index|bibliography|notes|about the author|colophon|half title|references|appendix)$/i;

export interface PdfProgressInfo {
  phase: "loading" | "reading" | "splitting";
  currentPage: number;
  totalPages: number;
}

/**
 * Parses PDF books 100% locally in the browser using pdfjs-dist Web Worker.
 * Completely bypasses HTTP upload limits (handles 100MB–500MB+ illustrated books locally).
 */
export async function extractChaptersFromPdfFileLocally(
  file: File,
  onProgress?: (info: PdfProgressInfo) => void
): Promise<PdfExtractionResult> {
  onProgress?.({ phase: "loading", currentPage: 0, totalPages: 0 });

  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);

  // Verify %PDF- within first 1024 bytes (tolerant of leading bytes)
  const headSlice = bytes.subarray(0, Math.min(1024, bytes.length));
  let headStr = "";
  for (let i = 0; i < headSlice.length; i++) {
    headStr += String.fromCharCode(headSlice[i]);
  }
  if (!headStr.includes("%PDF-")) {
    throw new Error("上传的文件不是有效的 PDF 文档。");
  }

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;

  if (pageCount === 0) {
    await loadingTask.destroy().catch(() => {});
    throw new Error("PDF 文档不包含可读页面。");
  }

  const maxPages = Math.min(pageCount, 1500);
  const pageTexts: string[] = [];

  for (let p = 1; p <= maxPages; p++) {
    if (p === 1 || p % 5 === 0 || p === maxPages) {
      onProgress?.({ phase: "reading", currentPage: p, totalPages: maxPages });
    }
    try {
      const page = await pdf.getPage(p);
      try {
        const textContent = await page.getTextContent();
        pageTexts.push(buildPageText(textContent.items as TextItemLike[]));
      } finally {
        page.cleanup();
      }
    } catch {
      // Never fail the whole book because of a single problematic page
      pageTexts.push("");
    }
  }

  onProgress?.({
    phase: "splitting",
    currentPage: maxPages,
    totalPages: maxPages,
  });

  // Tier 1: PDF Outline (Bookmarks) — keep top-level chapters clean (avoid subheading explosion)
  try {
    const outline = await pdf.getOutline();
    if (outline && outline.length >= 2) {
      type OutlineNode = { title?: string; dest?: unknown; items?: unknown[] };

      const resolveDestPage = async (dest: unknown): Promise<number | null> => {
        let resolved = dest;
        if (typeof resolved === "string") {
          resolved = await pdf.getDestination(resolved);
        }
        if (Array.isArray(resolved) && resolved[0]) {
          try {
            const pageIdx = await pdf.getPageIndex(resolved[0]);
            if (pageIdx >= 0 && pageIdx < maxPages) return pageIdx;
          } catch {
            return null;
          }
        }
        return null;
      };

      const topEntries: Array<{
        title: string;
        pageIndex: number;
        children: OutlineNode[];
      }> = [];

      for (const node of outline as OutlineNode[]) {
        const title = (node.title || "").trim();
        const pageIndex = await resolveDestPage(node.dest);
        if (title && pageIndex !== null) {
          topEntries.push({
            title,
            pageIndex,
            children: Array.isArray(node.items)
              ? (node.items as OutlineNode[])
              : [],
          });
        }
      }

      const nonSkippedTop = topEntries.filter(
        (e) => !SKIP_OUTLINE_TITLES.test(e.title)
      );
      const hasChildren = nonSkippedTop.some((e) => e.children.length >= 2);
      const flatEntries: Array<{ title: string; pageIndex: number }> = [];

      // Only expand 1 level deeper when top-level items are Part wrappers (<= 6 items)
      if (nonSkippedTop.length <= 6 && hasChildren) {
        for (const parent of nonSkippedTop) {
          if (parent.children.length >= 2) {
            for (const child of parent.children) {
              const cTitle = (child.title || "").trim();
              const cPage = await resolveDestPage(child.dest);
              if (
                cTitle &&
                cPage !== null &&
                !SKIP_OUTLINE_TITLES.test(cTitle)
              ) {
                flatEntries.push({ title: cTitle, pageIndex: cPage });
              }
            }
          } else {
            flatEntries.push({
              title: parent.title,
              pageIndex: parent.pageIndex,
            });
          }
        }
      } else {
        for (const e of nonSkippedTop) {
          flatEntries.push({ title: e.title, pageIndex: e.pageIndex });
        }
      }

      const sorted = flatEntries
        .sort((a, b) => a.pageIndex - b.pageIndex)
        .filter((e, idx, arr) => idx === 0 || e.pageIndex > arr[idx - 1].pageIndex);

      const chapters: ExtractedPdfChapter[] = [];
      for (let i = 0; i < sorted.length; i++) {
        const cur = sorted[i];
        const nextStart =
          i + 1 < sorted.length ? sorted[i + 1].pageIndex : maxPages;
        const endIdx = Math.max(cur.pageIndex, nextStart - 1);
        const content = pageTexts
          .slice(cur.pageIndex, endIdx + 1)
          .filter(Boolean)
          .join("\n\n")
          .trim();
        const words = countWords(content);
        if (words < 120) continue;

        chapters.push({
          index: chapters.length + 1,
          title: cur.title.slice(0, 140),
          start_page: cur.pageIndex + 1,
          end_page: endIdx + 1,
          word_count: words,
          preview: content.slice(0, 150).replace(/\s+/g, " ") + "...",
          content: content.slice(0, 140000),
        });
      }

      if (chapters.length >= 2) {
        await loadingTask.destroy().catch(() => {});
        return {
          filename: file.name,
          page_count: pageCount,
          detection_method: "outline",
          chapters,
        };
      }
    }
  } catch {
    // Fall through to heading regex
  }

  // Tier 2: Chapter heading detection
  const headingAnchors: Array<{ title: string; pageIndex: number }> = [];
  for (let pIdx = 0; pIdx < pageTexts.length; pIdx++) {
    const firstLines = pageTexts[pIdx]
      .split(/\n+/)
      .slice(0, 6)
      .map((l) => l.trim())
      .filter(Boolean);

    for (let li = 0; li < firstLines.length; li++) {
      const line = firstLines[li];
      if (line.length <= 85 && CHAPTER_HEADING_REGEX.test(line)) {
        let fullTitle = line;
        if (
          /^chapter\s+(?:\d+|[ivxlcdm]+|[a-z]+)$/i.test(line) &&
          firstLines[li + 1] &&
          firstLines[li + 1].length <= 65 &&
          !/[.!?]$/.test(firstLines[li + 1])
        ) {
          fullTitle = `${line}: ${firstLines[li + 1]}`;
        }
        headingAnchors.push({ title: fullTitle, pageIndex: pIdx });
        break;
      }
    }
  }

  if (headingAnchors.length >= 2) {
    const chapters: ExtractedPdfChapter[] = [];
    for (let i = 0; i < headingAnchors.length; i++) {
      const cur = headingAnchors[i];
      const nextStart =
        i + 1 < headingAnchors.length
          ? headingAnchors[i + 1].pageIndex
          : maxPages;
      const endIdx = Math.max(cur.pageIndex, nextStart - 1);
      const content = pageTexts
        .slice(cur.pageIndex, endIdx + 1)
        .filter(Boolean)
        .join("\n\n")
        .trim();
      const words = countWords(content);
      if (words < 120) continue;

      chapters.push({
        index: chapters.length + 1,
        title: cur.title.slice(0, 140),
        start_page: cur.pageIndex + 1,
        end_page: endIdx + 1,
        word_count: words,
        preview: content.slice(0, 150).replace(/\s+/g, " ") + "...",
        content: content.slice(0, 140000),
      });
    }

    if (chapters.length >= 2) {
      await loadingTask.destroy().catch(() => {});
      return {
        filename: file.name,
        page_count: pageCount,
        detection_method: "headings",
        chapters,
      };
    }
  }

  // Tier 3: Clean section chunking (~3,500 words per reading section)
  const baseTitle = file.name.replace(/\.pdf$/i, "").trim() || "Imported PDF";
  const allText = pageTexts.filter(Boolean).join("\n\n").trim();
  const totalWords = countWords(allText);

  await loadingTask.destroy().catch(() => {});

  if (totalWords < 40) {
    throw new Error(
      "未能从该 PDF 提取到足够的英文文本（可能是纯图片扫描版 PDF，文件内没有可选中文字层）。"
    );
  }

  if (totalWords <= 4500) {
    return {
      filename: file.name,
      page_count: pageCount,
      detection_method: "sections",
      chapters: [
        {
          index: 1,
          title: baseTitle,
          start_page: 1,
          end_page: maxPages,
          word_count: totalWords,
          preview: allText.slice(0, 150).replace(/\s+/g, " ") + "...",
          content: allText.slice(0, 140000),
        },
      ],
    };
  }

  const sections: ExtractedPdfChapter[] = [];
  let accPages: string[] = [];
  let accWords = 0;
  let startPage = 1;

  for (let i = 0; i < pageTexts.length; i++) {
    const pt = pageTexts[i];
    const w = countWords(pt);
    if (accWords >= 3500 && accPages.length > 0) {
      const content = accPages.join("\n\n").trim();
      sections.push({
        index: sections.length + 1,
        title: `${baseTitle} — Section ${sections.length + 1} (p.${startPage}–${i})`,
        start_page: startPage,
        end_page: i,
        word_count: countWords(content),
        preview: content.slice(0, 150).replace(/\s+/g, " ") + "...",
        content: content.slice(0, 140000),
      });
      accPages = [];
      accWords = 0;
      startPage = i + 1;
    }
    if (pt) {
      accPages.push(pt);
      accWords += w;
    }
  }

  if (accPages.length > 0) {
    const content = accPages.join("\n\n").trim();
    const w = countWords(content);
    if (w >= 60) {
      sections.push({
        index: sections.length + 1,
        title: `${baseTitle} — Section ${sections.length + 1} (p.${startPage}–${maxPages})`,
        start_page: startPage,
        end_page: maxPages,
        word_count: w,
        preview: content.slice(0, 150).replace(/\s+/g, " ") + "...",
        content: content.slice(0, 140000),
      });
    }
  }

  return {
    filename: file.name,
    page_count: pageCount,
    detection_method: "sections",
    chapters: sections,
  };
}
