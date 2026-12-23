import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Eye,
  Mic,
  RotateCcw,
  Send,
  Square,
  Volume2,
  X,
} from "lucide-react";
import type {
  ChapterTarget,
  ClearanceProgress,
  VisualDiagramSpec,
  WordStudioPayload,
} from "../types";
import { resilientFetch, safeParseJson } from "../utils/resilientFetch";

interface GroundedWordStudioViewProps {
  chapterId: number;
  chapterTitle: string;
  summary: string | null;
  targets: ChapterTarget[];
  progress: ClearanceProgress;
  focusedLemma: string | null;
  returnedFromReader: boolean;
  onSelectLemma: (lemma: string) => void;
  onSyncTargetsAndProgress: (
    targets: ChapterTarget[],
    progress: ClearanceProgress
  ) => void;
  onRecoverChapter?: () => Promise<number | null>;
  onProceedToRead: () => void;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function masteryLabel(level: number): string {
  if (level >= 3) return "已会用";
  if (level === 2) return "已记住";
  if (level === 1) return "精学中";
  return "待学";
}

/**
 * Safe, interactive real-world visual diagram rendered purely in React SVG.
 * - "anatomy" mode: Interactive physical structure / real-world location breakdown with clickable components.
 * - "transition" mode: Interactive Before -> After physical phenomenon viewer (e.g. entropy: ordered -> dispersed).
 */
const InteractiveRealWorldDiagram: React.FC<{
  lemma: string;
  diagram: VisualDiagramSpec;
}> = ({ lemma, diagram }) => {
  const [activePartIdx, setActivePartIdx] = useState(0);
  const [transitionStep, setTransitionStep] = useState<"before" | "after">(
    "before"
  );

  useEffect(() => {
    setActivePartIdx(0);
    setTransitionStep("before");
  }, [lemma]);

  const parts = diagram.parts || [];
  const activePart = parts[activePartIdx] || parts[0];

  const colorForRole = (role: string, isSelected: boolean) => {
    if (isSelected) return { fill: "#1D4ED8", stroke: "#1E40AF", text: "#FFFFFF" };
    if (role === "primary") return { fill: "#EFF6FF", stroke: "#93C5FD", text: "#1E3A8A" };
    if (role === "secondary") return { fill: "#ECFDF5", stroke: "#6EE7B7", text: "#065F46" };
    if (role === "accent") return { fill: "#FFF1F2", stroke: "#FDA4AF", text: "#9F1239" };
    return { fill: "#F8FAFC", stroke: "#CBD5E1", text: "#334155" };
  };

  if (diagram.mode === "transition") {
    const isAfter = transitionStep === "after";
    // Deterministic particle coordinates for ordered vs dispersed physical state visualization
    const orderedDots = [
      [68, 46], [96, 46], [124, 46], [152, 46],
      [68, 74], [96, 74], [124, 74], [152, 74],
      [68, 102], [96, 102], [124, 102], [152, 102],
    ];
    const dispersedDots = [
      [36, 30], [118, 26], [198, 38], [268, 28],
      [54, 78], [142, 64], [224, 86], [282, 74],
      [28, 118], [98, 124], [176, 116], [254, 122],
    ];
    const dots = isAfter ? dispersedDots : orderedDots;

    return (
      <div className="flex h-full flex-col justify-between rounded-lg border border-slate-200 bg-white p-4">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">
                {diagram.title_zh}
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {diagram.subtitle_zh}
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setTransitionStep("before")}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  !isAfter
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {diagram.before_title_zh || "初始状态"}
              </button>
              <button
                type="button"
                onClick={() => setTransitionStep("after")}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  isAfter
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {diagram.after_title_zh || "变化后"}
              </button>
            </div>
          </div>

          <svg
            viewBox="0 0 320 148"
            className="mt-3 w-full rounded-lg border border-slate-100 bg-[#F8FAFC]"
            role="img"
            aria-label={diagram.title_zh}
          >
            {/* Reference grid */}
            <line x1="0" y1="74" x2="320" y2="74" stroke="#E2E8F0" strokeDasharray="3 3" />
            <line x1="160" y1="0" x2="160" y2="148" stroke="#E2E8F0" strokeDasharray="3 3" />
            {!isAfter && (
              <rect
                x="52"
                y="30"
                width="116"
                height="88"
                rx="8"
                fill="none"
                stroke="#93C5FD"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
            )}
            {dots.map(([cx, cy], idx) => (
              <circle
                key={idx}
                cx={cx}
                cy={cy}
                r={isAfter ? 7 : 8}
                fill={isAfter ? "#BE123C" : "#1D4ED8"}
                fillOpacity={isAfter ? 0.78 : 0.85}
                style={{ transition: "all 450ms cubic-bezier(0.16, 1, 0.3, 1)" }}
              />
            ))}
          </svg>

          <p className="mt-2.5 text-xs leading-relaxed text-slate-700">
            <span className="font-semibold text-slate-900">
              {isAfter
                ? diagram.after_title_zh || "变化后"
                : diagram.before_title_zh || "初始状态"}
              ：
            </span>
            {isAfter ? diagram.after_detail_zh : diagram.before_detail_zh}
          </p>
        </div>

        {parts.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <div className="flex flex-wrap gap-1.5">
              {parts.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActivePartIdx(idx)}
                  className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                    idx === activePartIdx
                      ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                  }`}
                >
                  {p.label_zh}
                </button>
              ))}
            </div>
            {activePart && (
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                <span className="font-medium text-slate-800">
                  {activePart.label_en}：
                </span>
                {activePart.detail_zh}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  // Concrete Entity Anatomy Interactive Diagram (clickable real-world components)
  const nodePositions = [
    { x: 64, y: 36 },
    { x: 256, y: 36 },
    { x: 64, y: 120 },
    { x: 256, y: 120 },
  ];

  return (
    <div className="flex h-full flex-col justify-between rounded-lg border border-slate-200 bg-white p-4">
      <div>
        <h3 className="text-xs font-semibold text-slate-900">
          {diagram.title_zh}
        </h3>
        <p className="mt-0.5 text-[11px] text-slate-500">
          {diagram.subtitle_zh}（点击图中各部分查看真实结构）
        </p>

        <svg
          viewBox="0 0 320 156"
          className="mt-3 w-full rounded-lg border border-slate-100 bg-[#F8FAFC]"
          role="img"
          aria-label={diagram.title_zh}
        >
          {/* Connection bonds from center referent to real components */}
          {parts.slice(0, 4).map((_, idx) => {
            const pos = nodePositions[idx];
            const isSelected = idx === activePartIdx;
            return (
              <line
                key={`line-${idx}`}
                x1="160"
                y1="78"
                x2={pos.x}
                y2={pos.y}
                stroke={isSelected ? "#1D4ED8" : "#CBD5E1"}
                strokeWidth={isSelected ? 2.2 : 1.5}
              />
            );
          })}

          {/* Center target referent node */}
          <rect
            x="108"
            y="58"
            width="104"
            height="40"
            rx="10"
            fill="#0F172A"
          />
          <text
            x="160"
            y="82"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="12"
            fontWeight="600"
            fontFamily="Lora, Georgia, serif"
          >
            {lemma.length > 13 ? lemma.slice(0, 12) + "…" : lemma}
          </text>

          {/* Clickable component nodes */}
          {parts.slice(0, 4).map((part, idx) => {
            const pos = nodePositions[idx];
            const isSelected = idx === activePartIdx;
            const colors = colorForRole(part.color_role, isSelected);
            return (
              <g
                key={idx}
                onClick={() => setActivePartIdx(idx)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  x={pos.x - 54}
                  y={pos.y - 18}
                  width="108"
                  height="36"
                  rx="8"
                  fill={colors.fill}
                  stroke={colors.stroke}
                  strokeWidth="1.5"
                />
                <text
                  x={pos.x}
                  y={pos.y + 4}
                  textAnchor="middle"
                  fill={colors.text}
                  fontSize="11"
                  fontWeight="600"
                >
                  {part.label_zh.slice(0, 9)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {activePart && (
        <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-700">
          <span className="font-semibold text-slate-900">
            {activePart.label_zh} ({activePart.label_en})：
          </span>
          <span>{activePart.detail_zh}</span>
        </div>
      )}
    </div>
  );
};

export const GroundedWordStudioView: React.FC<GroundedWordStudioViewProps> = ({
  chapterId,
  chapterTitle,
  summary,
  targets,
  progress,
  focusedLemma,
  returnedFromReader,
  onSelectLemma,
  onSyncTargetsAndProgress,
  onRecoverChapter,
  onProceedToRead,
}) => {
  const [studio, setStudio] = useState<WordStudioPayload | null>(null);
  const [isLoadingStudio, setIsLoadingStudio] = useState(false);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [photoFailed, setPhotoFailed] = useState(false);

  // Audio playback state
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Write/Spell micro-drill state
  const [spellInput, setSpellInput] = useState("");
  const [spellStatus, setSpellStatus] = useState<"idle" | "correct" | "wrong">(
    "idle"
  );
  const [showSpellHint, setShowSpellHint] = useState(false);

  // Speak/Use interactive personal-reality dialogue state
  const [practiceInput, setPracticeInput] = useState("");
  const [isSendingPractice, setIsSendingPractice] = useState(false);
  const [isResettingPractice, setIsResettingPractice] = useState(false);

  // Pause-proof continuous voice recording (MediaRecorder -> Gemini 3.5 Transcribe)
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [hasRetryableAudio, setHasRetryableAudio] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [failedTurnPhotos, setFailedTurnPhotos] = useState<Set<number>>(
    () => new Set()
  );

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const lastFailedAudioRef = useRef<{ blob: Blob; mime: string } | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const cancelRecordingRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const keepRecognitionAliveRef = useRef(false);

  // Resolve active lemma: prefer focusedLemma -> first unmastered word -> first target
  const activeLemma = useMemo(() => {
    if (focusedLemma) return focusedLemma;
    const unmastered = targets.find((t) => t.level < 2);
    return unmastered?.lemma || targets[0]?.lemma || null;
  }, [focusedLemma, targets]);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const hasMediaRecorder =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";
    const hasSpeechRec = Boolean(
      win.SpeechRecognition || win.webkitSpeechRecognition
    );
    setVoiceSupported(hasMediaRecorder || hasSpeechRec);
  }, []);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingKey(null);
  };

  const playAudio = async (key: string, text: string, rate = 1.0) => {
    if (playingKey === key) {
      stopAudio();
      return;
    }
    stopAudio();
    setPlayingKey(key);
    try {
      const res = await fetch(`/api/tts?text=${encodeURIComponent(text)}`);
      if (!res.ok) throw new Error("TTS failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.playbackRate = rate;
      audioRef.current = audio;
      audio.onended = () => {
        URL.revokeObjectURL(url);
        setPlayingKey(null);
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        setPlayingKey(null);
      };
      await audio.play();
    } catch {
      if ("speechSynthesis" in window) {
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = "en-US";
        utter.rate = rate;
        utter.onend = () => setPlayingKey(null);
        utter.onerror = () => setPlayingKey(null);
        window.speechSynthesis.speak(utter);
      } else {
        setPlayingKey(null);
      }
    }
  };

  const cleanupRecorderResources = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
  };

  useEffect(() => {
    return () => {
      stopAudio();
      cancelRecordingRef.current = true;
      keepRecognitionAliveRef.current = false;
      try {
        mediaRecorderRef.current?.stop();
      } catch {
        // ignore
      }
      cleanupRecorderResources();
      recognitionRef.current?.stop();
    };
  }, []);

  // Load Single-Word Studio Card whenever activeLemma changes
  useEffect(() => {
    if (!chapterId || !activeLemma) return;
    let cancelled = false;

    const loadWordStudio = async () => {
      setIsLoadingStudio(true);
      setStudioError(null);
      setVoiceNotice(null);
      setHasRetryableAudio(false);
      lastFailedAudioRef.current = null;
      setPhotoFailed(false);
      setSpellInput("");
      setSpellStatus("idle");
      setShowSpellHint(false);
      setPracticeInput("");
      setFailedTurnPhotos(new Set());
      stopAudio();

      try {
        let targetChapterId = chapterId;
        let res = await resilientFetch(
          `/api/chapters/${targetChapterId}/words/${encodeURIComponent(activeLemma)}/studio`,
          undefined,
          { retries: 2, timeoutMs: 45000 }
        );

        // If preview container reset mid-study, transparently restore the chapter and retry once
        if (res.status === 404 && onRecoverChapter) {
          const recoveredId = await onRecoverChapter();
          if (recoveredId && !cancelled) {
            targetChapterId = recoveredId;
            res = await resilientFetch(
              `/api/chapters/${targetChapterId}/words/${encodeURIComponent(activeLemma)}/studio`,
              undefined,
              { retries: 1, timeoutMs: 45000 }
            );
          }
        }

        const data = await safeParseJson<
          WordStudioPayload & { error?: string }
        >(res);
        if (!res.ok || !data) {
          throw new Error(data?.error || `无法加载单词精学卡片 (HTTP ${res.status})`);
        }
        if (!cancelled) {
          setStudio(data as WordStudioPayload);
          onSyncTargetsAndProgress(data.targets, data.progress);
        }
      } catch (err) {
        if (!cancelled) {
          setStudioError(
            err instanceof Error ? err.message : "加载单词卡片失败，请点击重试"
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingStudio(false);
        }
      }
    };

    void loadWordStudio();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterId, activeLemma, retryToken]);

  const handleCheckSpelling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studio || !activeLemma) return;
    const expected = (studio.card.cloze_answer || studio.lemma)
      .trim()
      .toLowerCase();
    const typed = spellInput.trim().toLowerCase();
    if (!typed) return;

    if (typed === expected || typed === studio.lemma.toLowerCase()) {
      setSpellStatus("correct");
      void playAudio("spell-ok", studio.lemma, 1.0);
      try {
        const res = await resilientFetch(
          `/api/chapters/${chapterId}/words/${encodeURIComponent(activeLemma)}/spell-check`,
          { method: "POST" },
          { retries: 1 }
        );
        const data = await safeParseJson<{
          targets?: ChapterTarget[];
          progress?: ClearanceProgress;
        }>(res);
        if (res.ok && data?.targets && data?.progress) {
          onSyncTargetsAndProgress(data.targets, data.progress);
        }
      } catch {
        // non-blocking
      }
    } else {
      setSpellStatus("wrong");
    }
  };

  const formatRecordTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const startFallbackSpeechRecognition = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNotice("当前浏览器不支持录音，请直接打字输入。");
      return;
    }

    stopAudio();
    setVoiceNotice(null);
    keepRecognitionAliveRef.current = true;
    const baseText = practiceInput.trim();
    let accumulated = "";

    const startInstance = () => {
      const recognition = new SpeechRec();
      recognition.lang = "zh-CN";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = (event) => {
        let sessionFinal = "";
        let sessionInterim = "";
        for (let i = 0; i < event.results.length; i++) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            sessionFinal += piece;
          } else {
            sessionInterim += piece;
          }
        }
        const combined = [baseText, accumulated, sessionFinal, sessionInterim]
          .filter(Boolean)
          .join(" ")
          .trim();
        setPracticeInput(combined);
      };
      recognition.onerror = () => {
        keepRecognitionAliveRef.current = false;
        setIsRecording(false);
      };
      recognition.onend = () => {
        if (keepRecognitionAliveRef.current) {
          // Keep alive across pauses until user explicitly clicks Stop!
          accumulated = "";
          try {
            startInstance();
          } catch {
            keepRecognitionAliveRef.current = false;
            setIsRecording(false);
          }
        } else {
          setIsRecording(false);
        }
      };
      recognitionRef.current = recognition;
      recognition.start();
    };

    setIsRecording(true);
    setRecordingSec(0);
    recordTimerRef.current = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
    startInstance();
  };

  const startVoiceRecording = async () => {
    if (isRecording || isTranscribing) return;
    stopAudio();
    setVoiceNotice(null);

    const canRecord =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== "undefined";

    if (!canRecord) {
      startFallbackSpeechRecognition();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeCandidates = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ];
      const chosenMime =
        mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      cancelRecordingRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      const uploadAudioForStt = async (blob: Blob, finalMime: string) => {
        setIsTranscribing(true);
        setVoiceNotice(null);
        try {
          const ext = finalMime.includes("mp4")
            ? "m4a"
            : finalMime.includes("ogg")
            ? "ogg"
            : "webm";
          const fd = new FormData();
          fd.append("audio", blob, `recording.${ext}`);
          fd.append("mime_type", finalMime);
          if (activeLemma) fd.append("target_word", activeLemma);

          const res = await resilientFetch(
            "/api/stt",
            {
              method: "POST",
              body: fd,
            },
            { retries: 2, baseDelayMs: 700, timeoutMs: 30000 }
          );
          const data = await safeParseJson<{ text?: string; error?: string }>(res);
          if (!res.ok) {
            throw new Error(data?.error || `语音识别失败 (HTTP ${res.status})`);
          }
          const transcribed =
            typeof data?.text === "string" ? data.text.trim() : "";
          lastFailedAudioRef.current = null;
          setHasRetryableAudio(false);
          if (!transcribed) {
            setVoiceNotice("没有识别到清晰人声，请靠近麦克风再试一次。");
          } else {
            setPracticeInput((prev) =>
              prev.trim() ? `${prev.trim()} ${transcribed}` : transcribed
            );
          }
        } catch (err) {
          lastFailedAudioRef.current = { blob, mime: finalMime };
          setHasRetryableAudio(true);
          setVoiceNotice(
            err instanceof Error ? err.message : "语音转文字失败，请点击重试。"
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelRecordingRef.current;
        const chunks = [...audioChunksRef.current];
        const finalMime = recorder.mimeType || chosenMime || "audio/webm";
        cleanupRecorderResources();
        setIsRecording(false);

        if (wasCancelled || chunks.length === 0) {
          return;
        }

        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size < 400) {
          setVoiceNotice("录音时间太短，请再说久一点。");
          return;
        }

        await uploadAudioForStt(blob, finalMime);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250); // Collect slices every 250ms so zero audio is lost on stop
      setIsRecording(true);
      setRecordingSec(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => {
          if (s >= 89) {
            stopVoiceRecording(false);
            return 90;
          }
          return s + 1;
        });
      }, 1000);
    } catch {
      setVoiceNotice("无法访问麦克风，请检查浏览器麦克风权限，或直接打字输入。");
    }
  };

  const stopVoiceRecording = (cancel = false) => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }

    if (mediaRecorderRef.current) {
      cancelRecordingRef.current = cancel;
      try {
        if (mediaRecorderRef.current.state !== "inactive") {
          mediaRecorderRef.current.stop();
        } else {
          cleanupRecorderResources();
          setIsRecording(false);
        }
      } catch {
        cleanupRecorderResources();
        setIsRecording(false);
      }
      return;
    }

    // Fallback SpeechRecognition cleanup
    keepRecognitionAliveRef.current = false;
    recognitionRef.current?.stop();
    setIsRecording(false);
    if (cancel) {
      setPracticeInput("");
    }
  };

  const retryLastFailedStt = async () => {
    const saved = lastFailedAudioRef.current;
    if (!saved || isTranscribing) return;
    setIsTranscribing(true);
    setVoiceNotice(null);
    try {
      const ext = saved.mime.includes("mp4")
        ? "m4a"
        : saved.mime.includes("ogg")
        ? "ogg"
        : "webm";
      const fd = new FormData();
      fd.append("audio", saved.blob, `recording.${ext}`);
      fd.append("mime_type", saved.mime);
      if (activeLemma) fd.append("target_word", activeLemma);

      const res = await resilientFetch(
        "/api/stt",
        { method: "POST", body: fd },
        { retries: 2, baseDelayMs: 700, timeoutMs: 30000 }
      );
      const data = await safeParseJson<{ text?: string; error?: string }>(res);
      if (!res.ok) {
        throw new Error(data?.error || `语音识别失败 (HTTP ${res.status})`);
      }
      const transcribed = typeof data?.text === "string" ? data.text.trim() : "";
      lastFailedAudioRef.current = null;
      setHasRetryableAudio(false);
      if (!transcribed) {
        setVoiceNotice("没有识别到清晰人声，请靠近麦克风再试一次。");
      } else {
        setPracticeInput((prev) =>
          prev.trim() ? `${prev.trim()} ${transcribed}` : transcribed
        );
      }
    } catch (err) {
      setVoiceNotice(
        err instanceof Error ? err.message : "语音转文字失败，请重试。"
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  const sendPracticeMessage = async (rawMessage: string) => {
    const msg = rawMessage.trim();
    if (!msg || !activeLemma || isSendingPractice) return;
    if (isRecording) {
      stopVoiceRecording(true);
    }

    setIsSendingPractice(true);
    setStudioError(null);
    setVoiceNotice(null);
    setPracticeInput("");
    try {
      let targetChapterId = chapterId;
      let res = await resilientFetch(
        `/api/chapters/${targetChapterId}/words/${encodeURIComponent(activeLemma)}/practice`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: msg }),
        },
        { retries: 2, timeoutMs: 45000 }
      );

      if (res.status === 404 && onRecoverChapter) {
        const recoveredId = await onRecoverChapter();
        if (recoveredId) {
          targetChapterId = recoveredId;
          res = await resilientFetch(
            `/api/chapters/${targetChapterId}/words/${encodeURIComponent(activeLemma)}/practice`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ message: msg }),
            },
            { retries: 1, timeoutMs: 45000 }
          );
        }
      }

      const data = await safeParseJson<{
        practice_turns: WordStudioPayload["practice_turns"];
        vocab: WordStudioPayload["vocab"];
        targets: ChapterTarget[];
        progress: ClearanceProgress;
        feedback?: { natural_version_en?: string };
        error?: string;
      }>(res);
      if (!res.ok || !data) {
        throw new Error(data?.error || `对话回应失败 (HTTP ${res.status})`);
      }

      setStudio((prev) =>
        prev
          ? {
              ...prev,
              practice_turns: data.practice_turns,
              vocab: data.vocab,
              targets: data.targets,
              progress: data.progress,
            }
          : prev
      );
      onSyncTargetsAndProgress(data.targets, data.progress);
      if (data.feedback?.natural_version_en) {
        void playAudio("feedback-en", data.feedback.natural_version_en, 0.96);
      }
    } catch (err) {
      setPracticeInput(msg);
      setStudioError(err instanceof Error ? err.message : "提交对话失败");
    } finally {
      setIsSendingPractice(false);
    }
  };

  const handleSubmitPractice = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendPracticeMessage(practiceInput);
  };

  const handleResetPractice = async () => {
    if (!activeLemma || isResettingPractice) return;
    setIsResettingPractice(true);
    try {
      const res = await resilientFetch(
        `/api/chapters/${chapterId}/words/${encodeURIComponent(activeLemma)}/practice/reset`,
        { method: "POST" },
        { retries: 1 }
      );
      if (res.ok) {
        setStudio((prev) => (prev ? { ...prev, practice_turns: [] } : prev));
        setPracticeInput("");
        setVoiceNotice(null);
      }
    } finally {
      setIsResettingPractice(false);
    }
  };

  const currentGroundingStage: "anchor" | "express" | "activate" = useMemo(() => {
    const turns = studio?.practice_turns || [];
    for (let i = turns.length - 1; i >= 0; i--) {
      const st = turns[i].feedback?.grounding_stage;
      if (st) return st;
      if (turns[i].feedback?.score_level === 3) return "activate";
      if (turns[i].feedback?.score_level === 2) return "express";
    }
    return "anchor";
  }, [studio?.practice_turns]);

  const goToNextWord = (updatedTargets: ChapterTarget[]) => {
    const currentIdx = updatedTargets.findIndex((t) => t.lemma === activeLemma);
    const nextUnmastered =
      updatedTargets.slice(currentIdx + 1).find((t) => t.level < 2) ||
      updatedTargets.find((t) => t.lemma !== activeLemma && t.level < 2) ||
      updatedTargets[(currentIdx + 1) % updatedTargets.length];
    if (nextUnmastered && nextUnmastered.lemma !== activeLemma) {
      onSelectLemma(nextUnmastered.lemma);
    }
  };

  const handleMarkMasteredAndNext = async () => {
    if (!activeLemma) return;
    try {
      const res = await resilientFetch(
        `/api/chapters/${chapterId}/words/${encodeURIComponent(activeLemma)}/master`,
        { method: "POST" },
        { retries: 1 }
      );
      const data = await safeParseJson<{
        targets?: ChapterTarget[];
        progress?: ClearanceProgress;
      }>(res);
      if (res.ok && data?.targets && data?.progress) {
        onSyncTargetsAndProgress(data.targets, data.progress);
        goToNextWord(data.targets);
        return;
      }
    } catch {
      // Still advance smoothly even if network blipped
    }
    goToNextWord(targets);
  };

  const handleMarkMasteredAndReturnToRead = async () => {
    if (!activeLemma) {
      onProceedToRead();
      return;
    }
    try {
      const res = await resilientFetch(
        `/api/chapters/${chapterId}/words/${encodeURIComponent(activeLemma)}/master`,
        { method: "POST" },
        { retries: 1 }
      );
      const data = await safeParseJson<{
        targets?: ChapterTarget[];
        progress?: ClearanceProgress;
      }>(res);
      if (res.ok && data?.targets && data?.progress) {
        onSyncTargetsAndProgress(data.targets, data.progress);
      }
    } catch {
      // Return to reading smoothly even if mark-mastered blips
    }
    onProceedToRead();
  };

  const progressPct = Math.round(progress.clearance_ratio * 100);

  return (
    <div className="mx-auto max-w-[1280px] px-6 py-6 lg:py-8">
      {/* Top Progress & Bidirectional Return Gate */}
      <div className="mb-6 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold text-slate-900">
                单字实景精学 · 已搞定{" "}
                <span className="font-mono-tabular">
                  {progress.cleared_count} / {progress.total_count}
                </span>
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="truncate text-xs text-slate-500">
                {chapterTitle}
              </span>
              {progress.ready_to_read && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-medium text-[#047857]">
                    达标 {progressPct}%，可以顺滑直读
                  </span>
                </>
              )}
            </div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  progress.ready_to_read ? "bg-[#047857]" : "bg-[#1D4ED8]"
                }`}
                style={{ width: `${Math.min(100, progressPct)}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {returnedFromReader ? (
              <button
                type="button"
                onClick={onProceedToRead}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>学完了，回到原文继续读</span>
              </button>
            ) : progress.ready_to_read ? (
              <button
                type="button"
                onClick={onProceedToRead}
                className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#065F46] whitespace-nowrap shrink-0"
              >
                <BookOpen className="h-4 w-4" />
                <span>准备好了，去读本章</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onProceedToRead}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>去读本章</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Two-Zone Grounded Word Studio */}
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
        {/* Left Zone (8 cols): STRICTLY ONE WORD AT A TIME */}
        <section className="space-y-6 lg:col-span-8">
          {studioError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]">
              <span>{studioError}</span>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className="rounded-md border border-[#FDA4AF] bg-white px-3 py-1 text-xs font-medium text-[#9F1239] transition-colors hover:bg-[#FFE4E6] whitespace-nowrap shrink-0"
              >
                重新加载
              </button>
            </div>
          )}

          {isLoadingStudio ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
              <p className="font-serif-book text-xl font-semibold text-slate-900">
                {activeLemma || "准备中"}
              </p>
              <p className="mt-2 text-sm text-slate-500">
                正在为这个词匹配真实实物图片、结构图解与发音词根拆解...
              </p>
            </div>
          ) : !studio ? (
            <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
              <p className="font-serif-book text-xl font-semibold text-slate-900">
                {activeLemma || "未能加载单词卡片"}
              </p>
              <p className="mt-2 text-xs text-slate-500">
                {studioError || "单词卡片暂时未能加载，请点击下方按钮重试。"}
              </p>
              <button
                type="button"
                onClick={() => setRetryToken((n) => n + 1)}
                className="mt-4 rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
              >
                重新加载「{activeLemma}」
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
              {/* 1. Word Header + Listen & Pronunciation (听) */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-6">
                <div>
                  <div className="flex flex-wrap items-baseline gap-3">
                    <h1 className="font-serif-book text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
                      {studio.lemma}
                    </h1>
                    <span className="font-mono-tabular text-sm text-slate-500">
                      {studio.card.ipa}
                    </span>
                    <span className="text-sm text-slate-400">
                      {studio.card.pos}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="text-xl font-semibold text-[#1D4ED8]">
                      {studio.card.meaning_zh}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono-tabular text-xs text-slate-500">
                      音节切分：{studio.card.syllables}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void playAudio(`word-norm-${studio.lemma}`, studio.lemma, 1.0)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>
                      {playingKey === `word-norm-${studio.lemma}`
                        ? "播放中..."
                        : "正常发音"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void playAudio(`word-slow-${studio.lemma}`, studio.lemma, 0.72)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 whitespace-nowrap shrink-0"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[#1D4ED8]" />
                    <span>慢速跟读</span>
                  </button>
                </div>
              </div>

              {/* 2. Real-World Visual Grounding (词连实物 + 真实结构/物理过程) */}
              <div className="mt-6">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900">
                    01. 真实世界里的它（词连实物，拒绝空洞比喻）
                  </h2>
                  <span className="text-xs text-slate-400">
                    {studio.card.concept_kind === "concrete_entity"
                      ? "具体实物 / 真实结构"
                      : "可观测物理过程 / 现象"}
                  </span>
                </div>

                {/* Dual-layer FREE visual grid: Real Wikimedia Photo + Interactive Labeled SVG Diagram */}
                <div
                  className={`grid grid-cols-1 gap-4 ${
                    studio.photo && !photoFailed ? "md:grid-cols-2" : ""
                  }`}
                >
                  {studio.photo && !photoFailed && (
                    <figure className="flex flex-col justify-between overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                      <div className="flex h-52 items-center justify-center overflow-hidden bg-white p-2">
                        <img
                          src={studio.photo.proxy_url}
                          alt={`${studio.lemma} — ${studio.photo.caption}`}
                          referrerPolicy="no-referrer"
                          onError={() => setPhotoFailed(true)}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <figcaption className="border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-[11px] text-slate-500">
                        真实图谱：{studio.photo.source_title} ·{" "}
                        {studio.photo.caption}
                      </figcaption>
                    </figure>
                  )}

                  <InteractiveRealWorldDiagram
                    lemma={studio.lemma}
                    diagram={studio.card.visual_diagram}
                  />
                </div>

                {/* Direct factual reality explanation */}
                <div className="mt-4 space-y-2.5 rounded-lg bg-[#F8FAFC] p-4 text-sm leading-relaxed text-slate-700">
                  <p>
                    <span className="font-semibold text-slate-900">
                      它到底是什么：
                    </span>
                    {studio.card.what_it_is_zh}
                  </p>
                  <p>
                    <span className="font-semibold text-slate-900">
                      现实中在哪里见到：
                    </span>
                    {studio.card.where_in_real_world_zh}
                  </p>
                </div>
              </div>

              {/* 3. Word Structure & Morphology Dissection (拆词构 + 变形后的正确拼写) */}
              <div className="mt-7 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">
                  02. 构词拆解与变形拼合（看清词根如何变形为正确单词）
                </h2>

                <div className="mt-3 flex flex-wrap items-stretch gap-2.5">
                  {studio.card.morphemes.map((m, idx) => (
                    <React.Fragment key={idx}>
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono-tabular text-sm font-semibold text-slate-900">
                            {m.part}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {m.role}
                          </span>
                        </div>
                        <div className="mt-1 text-xs text-slate-700">
                          {m.meaning_zh}
                        </div>
                      </div>
                      {idx < studio.card.morphemes.length - 1 && (
                        <div className="flex items-center font-mono-tabular text-slate-400">
                          +
                        </div>
                      )}
                    </React.Fragment>
                  ))}

                  {/* Explicit arrow + resulting correctly spelled word */}
                  <div className="flex items-center font-mono-tabular text-base font-semibold text-[#1D4ED8]">
                    →
                  </div>
                  <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5">
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif-book text-base font-semibold text-[#1E3A8A]">
                        {studio.lemma}
                      </span>
                      <span className="text-[11px] font-medium text-[#1D4ED8]">
                        变形后正确单词
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono-tabular text-xs text-slate-600">
                      音节：{studio.card.syllables}
                    </div>
                  </div>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-slate-700">
                  <span className="font-medium text-slate-900">变形说明：</span>
                  {studio.card.morpheme_summary_zh}
                </p>
                {studio.card.related_forms.length > 0 && (
                  <p className="mt-1.5 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">常见变形词：</span>
                    {studio.card.related_forms.join(" · ")}
                  </p>
                )}
              </div>

              {/* 4. Read Real Scene + Write/Spell Micro-Drill (读 & 写) */}
              <div className="mt-7 border-t border-slate-100 pt-6">
                <h2 className="text-sm font-semibold text-slate-900">
                  03. 实景真句 & 听写拼写（读 + 写）
                </h2>

                <div className="mt-3 space-y-3">
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-[#F8FAFC] px-4 py-3">
                    <div className="min-w-0">
                      <p className="font-serif-book text-[15.5px] leading-relaxed text-slate-900">
                        {studio.card.scene_sentence_en}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {studio.card.scene_sentence_zh}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void playAudio(
                          `scene-sent-${studio.lemma}`,
                          studio.card.scene_sentence_en,
                          0.95
                        )
                      }
                      aria-label="朗读实景真句"
                      className="p-1.5 text-slate-500 hover:text-[#1D4ED8] shrink-0"
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                  </div>

                  {studio.context_sentence && (
                    <p className="text-xs leading-relaxed text-slate-500">
                      <span className="font-medium text-slate-700">
                        本书原句出处：
                      </span>
                      <span className="font-serif-book italic">
                        “{studio.context_sentence}”
                      </span>
                    </p>
                  )}

                  {/* Quick Cloze / Dictation Check */}
                  <form
                    onSubmit={handleCheckSpelling}
                    className="rounded-lg border border-slate-200 bg-white p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        拼写巩固（把刚学的词填入真实句子）：
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            void playAudio(
                              `dictate-${studio.lemma}`,
                              studio.card.cloze_answer || studio.lemma,
                              0.85
                            )
                          }
                          className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline whitespace-nowrap"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>听音拼写</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSpellHint((s) => !s)}
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 whitespace-nowrap"
                          title={showSpellHint ? "点击隐藏提示" : "查看拼写提示"}
                        >
                          {showSpellHint ? (
                            <>
                              <span className="font-mono-tabular font-medium text-slate-700">
                                {studio.card.cloze_answer || studio.lemma}
                              </span>
                              <X className="h-3.5 w-3.5 text-slate-400 hover:text-slate-700" />
                            </>
                          ) : (
                            <>
                              <Eye className="h-3.5 w-3.5" />
                              <span>看提示</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <p className="font-serif-book mt-2 text-sm text-slate-800">
                      {studio.card.cloze_sentence_en}
                    </p>

                    <div className="mt-3 flex items-center gap-2.5">
                      <input
                        type="text"
                        value={spellInput}
                        onChange={(e) => {
                          setSpellInput(e.target.value);
                          if (spellStatus !== "idle") setSpellStatus("idle");
                        }}
                        placeholder="输入英文拼写..."
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        className="h-9 flex-1 rounded-lg border border-slate-200 bg-slate-50/50 px-3 font-mono-tabular text-sm text-slate-900 focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-800 hover:border-slate-500 whitespace-nowrap shrink-0"
                      >
                        检查拼写
                      </button>
                    </div>

                    {spellStatus === "correct" && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#047857]">
                        <Check className="h-3.5 w-3.5" />
                        <span>拼写完全正确！记忆牢固度已提升。</span>
                      </p>
                    )}
                    {spellStatus === "wrong" && (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-[#FECDD3] bg-[#FFF1F2] px-3 py-1.5 text-xs text-[#BE123C]">
                        <span>
                          拼写有一点出入，可以点「听音拼写」再试一次。
                        </span>
                        <button
                          type="button"
                          onClick={() => setSpellStatus("idle")}
                          aria-label="关闭拼写错误提示"
                          className="shrink-0 rounded p-0.5 text-[#BE123C]/70 transition-colors hover:bg-[#FFE4E6] hover:text-[#9F1239]"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </form>
                </div>
              </div>

              {/* 5. Personal-Reality Grounding & Live Visual-Seeking Dialogue */}
              <div className="mt-7 border-t border-slate-100 pt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      04. 联系你的真实生活 · 实景对话激活（把词连到你的真实世界）
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      不背固定例句：先说一个你生活里的真实物体或真实感受（中英文都行），AI 会结合你说的画面配图并带你用英文说出来。
                    </p>
                  </div>
                  {studio.practice_turns.length > 0 && (
                    <button
                      type="button"
                      disabled={isResettingPractice}
                      onClick={() => void handleResetPractice()}
                      className="inline-flex items-center gap-1 text-xs text-slate-500 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>换个生活画面重聊</span>
                    </button>
                  )}
                </div>

                {/* Clean 3-stage inline progression */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3 text-xs">
                  <span
                    className={
                      currentGroundingStage === "anchor"
                        ? "font-semibold text-[#1D4ED8]"
                        : "text-[#047857]"
                    }
                  >
                    1. 找到你生活里的真实事物/感受
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    →
                  </span>
                  <span
                    className={
                      currentGroundingStage === "express"
                        ? "font-semibold text-[#1D4ED8]"
                        : currentGroundingStage === "activate"
                        ? "text-[#047857]"
                        : "text-slate-400"
                    }
                  >
                    2. 把你自己的画面说成英文
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    →
                  </span>
                  <span
                    className={
                      currentGroundingStage === "activate"
                        ? "font-semibold text-[#047857]"
                        : "text-slate-400"
                    }
                  >
                    3. 聊天自然调用
                  </span>
                </div>

                {/* Opening Personal-Life Retrieval Prompt from Coach */}
                <div className="mt-4 rounded-lg border border-slate-200 bg-[#F8FAFC] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium leading-relaxed text-slate-900">
                        {studio.card.speak_prompt_zh}
                      </p>
                      {studio.card.speak_prompt_en && (
                        <p className="font-serif-book mt-1.5 text-xs text-slate-500">
                          {studio.card.speak_prompt_en}
                        </p>
                      )}
                    </div>
                    {studio.card.speak_prompt_en && (
                      <button
                        type="button"
                        onClick={() =>
                          void playAudio(
                            `opener-${studio.lemma}`,
                            studio.card.speak_prompt_en,
                            0.95
                          )
                        }
                        aria-label="朗读英文提问"
                        className="p-1.5 text-slate-400 hover:text-[#1D4ED8] shrink-0"
                      >
                        <Volume2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {/* Everyday real-life sparks (only shown before conversation starts) */}
                  {studio.practice_turns.length === 0 &&
                    studio.card.life_triggers_zh &&
                    studio.card.life_triggers_zh.length > 0 && (
                      <div className="mt-3.5 border-t border-slate-200/70 pt-3">
                        <p className="text-[11px] text-slate-400">
                          一时想不到？点一个你熟悉的生活画面直接开聊：
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {studio.card.life_triggers_zh.map((trigger, i) => (
                            <button
                              key={i}
                              type="button"
                              disabled={isSendingPractice}
                              onClick={() => void sendPracticeMessage(trigger)}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-50"
                            >
                              {trigger}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                </div>

                {/* Multi-turn Personal-Reality Grounding Dialogue */}
                {studio.practice_turns.length > 0 && (
                  <div className="mt-4 space-y-3.5">
                    {studio.practice_turns.map((pt) =>
                      pt.role === "user" ? (
                        <div key={pt.id} className="flex justify-end">
                          <div className="max-w-[85%] rounded-lg bg-[#0F172A] px-3.5 py-2.5 text-sm leading-relaxed text-white">
                            {pt.content}
                          </div>
                        </div>
                      ) : (
                        <div
                          key={pt.id}
                          className="rounded-lg border border-slate-200 bg-white p-4 text-sm"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span
                              className={
                                pt.feedback?.grounding_stage === "activate" ||
                                pt.feedback?.score_level === 3
                                  ? "font-semibold text-[#047857]"
                                  : "font-semibold text-[#1D4ED8]"
                              }
                            >
                              {pt.feedback?.mastery_layer_zh ||
                                (pt.feedback?.grounding_stage === "activate" ||
                                pt.feedback?.score_level === 3
                                  ? "第6层 · 自然调用与迁移"
                                  : pt.feedback?.grounding_stage === "express" ||
                                    pt.feedback?.score_level === 2
                                  ? "第4层 · 现实辨认（准备主动调用）"
                                  : "第3层 · 概念本质理解")}
                            </span>
                            {pt.feedback?.user_anchor_zh && (
                              <span className="text-[11px] text-slate-400">
                                探讨焦点：{pt.feedback.user_anchor_zh}
                              </span>
                            )}
                          </div>

                          {/* Dynamic real-world photograph matching what the user just mentioned */}
                          {pt.feedback?.matched_photo &&
                            !failedTurnPhotos.has(pt.id) && (
                              <figure className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                                <div className="flex h-44 items-center justify-center bg-white p-2">
                                  <img
                                    src={pt.feedback.matched_photo.proxy_url}
                                    alt={pt.feedback.matched_photo.caption}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setFailedTurnPhotos((prev) => {
                                        const next = new Set(prev);
                                        next.add(pt.id);
                                        return next;
                                      })
                                    }
                                    className="max-h-full max-w-full object-contain"
                                  />
                                </div>
                                <figcaption className="border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                                  实景对照：
                                  {pt.feedback.matched_photo.source_title}
                                </figcaption>
                              </figure>
                            )}

                          <p className="mt-2.5 leading-[1.7] text-slate-800">
                            {pt.feedback?.feedback_zh || pt.content}
                          </p>

                          {/* Structured deep conceptual breakdown / boundary contrasts */}
                          {pt.feedback?.deep_points_zh &&
                            pt.feedback.deep_points_zh.length > 0 && (
                              <ul className="mt-3 space-y-1.5 rounded-md border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-3 text-xs leading-relaxed text-slate-700">
                                {pt.feedback.deep_points_zh.map((point, idx) => (
                                  <li key={idx} className="flex items-start gap-2">
                                    <span className="font-mono-tabular text-[#1D4ED8] shrink-0">
                                      •
                                    </span>
                                    <span>{point}</span>
                                  </li>
                                ))}
                              </ul>
                            )}

                          {/* Natural spoken English expression of THE USER'S OWN thought */}
                          {pt.feedback?.natural_version_en && (
                            <div className="mt-3 rounded-md border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-slate-500">
                                  对应的地道英文表达：
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void playAudio(
                                        `nat-${pt.id}`,
                                        pt.feedback!.natural_version_en,
                                        0.96
                                      )
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                                  >
                                    <Volume2 className="h-3.5 w-3.5" />
                                    <span>听原速</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void playAudio(
                                        `nat-slow-${pt.id}`,
                                        pt.feedback!.natural_version_en,
                                        0.75
                                      )
                                    }
                                    className="text-[11px] text-slate-500 hover:text-slate-900 whitespace-nowrap"
                                  >
                                    慢速跟读
                                  </button>
                                </div>
                              </div>
                              <p className="font-serif-book mt-1 text-[15px] text-slate-900">
                                {pt.feedback.natural_version_en}
                              </p>
                            </div>
                          )}

                          {/* Coach's live conversational next step */}
                          {(pt.feedback?.follow_up_zh ||
                            pt.feedback?.follow_up_en) && (
                            <div className="mt-3 border-t border-slate-100 pt-2.5">
                              {pt.feedback?.follow_up_zh && (
                                <p className="text-xs font-medium leading-relaxed text-slate-800">
                                  {pt.feedback.follow_up_zh}
                                </p>
                              )}
                              {pt.feedback?.follow_up_en && (
                                <div className="mt-1 flex items-center justify-between gap-2">
                                  <p className="font-serif-book text-xs text-slate-500">
                                    {pt.feedback.follow_up_en}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void playAudio(
                                        `fup-${pt.id}`,
                                        pt.feedback!.follow_up_en,
                                        0.95
                                      )
                                    }
                                    aria-label="朗读追问"
                                    className="p-1 text-slate-400 hover:text-[#1D4ED8] shrink-0"
                                  >
                                    <Volume2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    )}
                  </div>
                )}

                {voiceNotice && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#FECDD3] bg-[#FFF1F2] px-3 py-2 text-xs text-[#BE123C]">
                    <span>{voiceNotice}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {hasRetryableAudio && (
                        <button
                          type="button"
                          disabled={isTranscribing}
                          onClick={() => void retryLastFailedStt()}
                          className="rounded border border-[#FDA4AF] bg-white px-2.5 py-1 text-xs font-medium text-[#9F1239] hover:bg-[#FFE4E6] disabled:opacity-50 whitespace-nowrap"
                        >
                          {isTranscribing ? "重试中..." : "重新识别这段录音"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setVoiceNotice(null)}
                        aria-label="关闭语音提示"
                        className="rounded p-0.5 text-[#BE123C]/70 hover:bg-[#FFE4E6] hover:text-[#9F1239]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                <form
                  onSubmit={handleSubmitPractice}
                  className="mt-4 flex flex-wrap items-center gap-2 sm:flex-nowrap"
                >
                  {voiceSupported && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isRecording ? (
                        <button
                          type="button"
                          disabled={isTranscribing || isSendingPractice}
                          onClick={() => void startVoiceRecording()}
                          title="支持中英文混说，停顿思考不会自动断掉，说完再点结束"
                          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <Mic className="h-4 w-4 text-[#1D4ED8]" />
                          <span>{isTranscribing ? "识别中..." : "语音说"}</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => stopVoiceRecording(false)}
                            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#BE123C] px-3 text-xs font-medium text-white transition-colors hover:bg-[#9F1239] whitespace-nowrap shrink-0"
                          >
                            <Square className="h-3.5 w-3.5 fill-current" />
                            <span>
                              说完转文字{" "}
                              <span className="font-mono-tabular">
                                {formatRecordTimer(recordingSec)}
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => stopVoiceRecording(true)}
                            aria-label="取消录音"
                            title="取消本次录音"
                            className="inline-flex h-10 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-900 shrink-0"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  <input
                    type="text"
                    value={practiceInput}
                    onChange={(e) => setPracticeInput(e.target.value)}
                    disabled={isSendingPractice || isTranscribing}
                    placeholder={
                      isRecording
                        ? "正在持续录音（停顿思考不会断，支持中英混说）..."
                        : isTranscribing
                        ? "正在高精度转文字..."
                        : currentGroundingStage === "anchor"
                        ? "追问「它到底是什么 / 和近义词区别」，或说说你生活里的真实事物与感受..."
                        : currentGroundingStage === "express"
                        ? `继续探讨疑问，或试着用上 ${studio.lemma} 把你的画面说成 1 句英文...`
                        : `继续探讨或自然聊一句，也可随时点下方学下一个词...`
                    }
                    className="h-10 min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:outline-none disabled:opacity-60"
                  />

                  <button
                    type="submit"
                    disabled={
                      isSendingPractice ||
                      isTranscribing ||
                      isRecording ||
                      !practiceInput.trim()
                    }
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0F172A] px-4 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-4 w-4" />
                    <span>{isSendingPractice ? "思考中" : "发送"}</span>
                  </button>
                </form>
              </div>

              {/* Bottom Single-Word Navigation Footer */}
              <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
                {returnedFromReader ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        targets.length > 1
                          ? goToNextWord(targets)
                          : onProceedToRead()
                      }
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0"
                    >
                      {targets.length > 1
                        ? "继续学下一个待学词"
                        : "直接返回原文（暂不标记已掌握）"}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleMarkMasteredAndReturnToRead()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#065F46] whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>学完了，回到原文继续阅读</span>
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => goToNextWord(targets)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0"
                    >
                      暂时跳过，看下一个词
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleMarkMasteredAndNext()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#047857] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#065F46] whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>彻底记住了，学下一个词</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right Zone (4 cols): Chapter Context & Focused Single-Word Queue */}
        <aside className="space-y-6 lg:sticky lg:top-24 lg:col-span-4">
          {summary && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-xs font-semibold text-slate-500">
                本章导读（无剧透）
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-700">
                {summary}
              </p>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                本章待学词单（逐词精学）
              </h2>
              <span className="font-mono-tabular text-xs text-slate-500">
                {progress.cleared_count}/{progress.total_count}
              </span>
            </div>
            <p className="mb-3 text-[11px] text-slate-400">
              每次专注 1 个词，点任意词可切换精学
            </p>

            <ul className="divide-y divide-slate-100">
              {targets.map((t) => {
                const isActive = t.lemma === activeLemma;
                const isCleared = t.level >= 2;
                return (
                  <li key={t.lemma}>
                    <button
                      type="button"
                      onClick={() => onSelectLemma(t.lemma)}
                      className={`flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2.5 text-left text-sm transition-colors ${
                        isActive
                          ? "bg-[#EFF6FF] text-[#1D4ED8]"
                          : "hover:bg-slate-50"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-serif-book font-medium ${
                              isActive ? "text-[#1D4ED8]" : "text-slate-900"
                            }`}
                          >
                            {t.lemma}
                          </span>
                          <span className="text-xs text-slate-400">
                            {t.cluster_tag}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 font-mono-tabular text-xs shrink-0">
                        <span
                          className={
                            t.level >= 3
                              ? "font-medium text-[#047857]"
                              : isCleared
                              ? "font-medium text-[#1D4ED8]"
                              : "text-slate-500"
                          }
                        >
                          {masteryLabel(t.level)}
                        </span>
                        <span className="text-slate-400">
                          {Math.round(t.prob * 100)}%
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
};
