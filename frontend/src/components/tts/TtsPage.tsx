import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { useTts } from "../../hooks/useTts";
import { TtsForm } from "./TTSForm";
import { TtsHistoryList } from "./TtsHistoryList";
import { useDomProtection } from "../../hooks/useDomProtection";
import {
  FaVolumeUp,
  FaDownload,
  FaPlay,
  FaPause,
  FaInfoCircle,
  FaShieldAlt,
  FaCheckCircle,
  FaHistory,
  FaEnvelope,
} from "react-icons/fa";
import { cn } from "../../utils/cn";
import type { TtsHistoryRecord, TtsHistoryUserUpdatePayload } from "../../types/tts";
import {
  studioAccentBlobBlueClassName,
  studioAccentBlobSkyClassName,
  studioDisplayFont,
  studioEyebrowAccentPillClassName,
  studioEyebrowClassName,
  studioGhostButtonClassName,
  studioHeroCardClassName,
  studioMainSurfaceClassName,
  studioPageClassName,
  studioPageFont,
  studioPanelClassName,
  studioPrimaryButtonClassName,
  studioStrongBadgeClassName,
} from "../studioTheme";

const getAudioMimeType = (outputFormat?: string) => {
  switch (outputFormat) {
    case "aac":
      return "audio/aac";
    case "flac":
      return "audio/flac";
    case "opus":
      return "audio/ogg; codecs=opus";
    case "mp3":
    default:
      return "audio/mpeg";
  }
};

const formatAudioSize = (value?: number) => {
  if (!value || value <= 0) return "未知大小";
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
};

const buildDownloadUrl = (audioUrl: string) => {
  const downloadUrl = new URL(audioUrl, window.location.origin);
  downloadUrl.searchParams.set("download", "1");
  return downloadUrl.toString();
};

export const TtsPage: React.FC = () => {
  const reducedMotion = useReducedMotion();
  const {
    loading,
    stage,
    error,
    audioUrl,
    result,
    history,
    historyLoading,
    historyError,
    cancel,
    generateSpeech,
    fetchHistory,
    updateHistoryRecord,
    deleteHistoryRecord,
  } = useTts();
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [historyAudioElement, setHistoryAudioElement] = useState<HTMLAudioElement | null>(null);
  // G12-19：结果卡片里那个可见 <audio> 的 ref，替代容易过期且不随 audioUrl 更新的 new Audio()
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const noticeRef = useDomProtection("legal-notice");

  useEffect(() => {
    void fetchHistory(20).catch(() => {});
  }, [fetchHistory]);

  useEffect(() => {
    return () => {
      audioElement?.pause();
      historyAudioElement?.pause();
    };
  }, [audioElement, historyAudioElement]);

  // G12-19：audioUrl 变化时暂停旧音频，并把 audioElement 状态同步到可见 <audio>，
  // 供 TtsHistoryList 做互斥；避免 JS 新 Audio() 永远播上一次生成的那段。
  useEffect(() => {
    if (audioElement) {
      audioElement.pause();
      setIsPlaying(false);
    }
    setPlaybackError(null);
    setAudioElement(audioRef.current);
  }, [audioUrl, result]);

  const handleSuccess = useCallback(() => {
    if (audioElement) {
      audioElement.pause();
      setIsPlaying(false);
    }
    if (historyAudioElement) {
      historyAudioElement.pause();
      setActiveHistoryId(null);
    }
  }, [audioElement, historyAudioElement]);

  const togglePlayPause = useCallback(() => {
    if (!audioUrl) return;

    if (historyAudioElement) {
      historyAudioElement.pause();
      setActiveHistoryId(null);
    }

    // G12-19：直接操作可见 <audio>，删除 new Audio() 那条永不更新的支路
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
    } else {
      setPlaybackError(null);
      void audio.play().catch(() => {
        setIsPlaying(false);
        setPlaybackError("播放失败：音频可能尚未就绪或已被清理，请重试，或点击「下载音频」保存后本地播放。");
      });
    }
  }, [audioUrl, historyAudioElement, isPlaying]);

  const handleDownload = useCallback(() => {
    if (!audioUrl) return;

    const extension = result?.outputFormat || "mp3";
    const link = document.createElement("a");
    link.href = buildDownloadUrl(audioUrl);
    link.download = result?.fileName || `tts-${Date.now()}.${extension}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, [audioUrl, result?.fileName, result?.outputFormat]);

  const toggleHistoryPlayback = useCallback(
    (record: TtsHistoryRecord) => {
      if (!record.audioUrl) return;

      if (audioElement) {
        audioElement.pause();
        setIsPlaying(false);
      }

      if (historyAudioElement && activeHistoryId === record.id) {
        historyAudioElement.pause();
        setActiveHistoryId(null);
        return;
      }

      if (historyAudioElement) {
        historyAudioElement.pause();
      }

      const audio = new Audio(record.audioUrl);
      audio.onended = () => setActiveHistoryId(null);
      audio.onpause = () => setActiveHistoryId((current) => (current === record.id ? null : current));
      audio.onplay = () => setActiveHistoryId(record.id);
      setHistoryAudioElement(audio);
      void audio.play().catch(() => setActiveHistoryId(null));
    },
    [activeHistoryId, audioElement, historyAudioElement],
  );

  const handleHistoryDownload = useCallback((record: TtsHistoryRecord) => {
    if (!record.audioUrl) return;

    const link = document.createElement("a");
    link.href = buildDownloadUrl(record.audioUrl);
    link.download = record.fileName || `tts-history-${Date.now()}.${record.outputFormat || "mp3"}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, []);

  // 列表由 hook 就地更新，这里只透传；in-flight 与错误展示都在 TtsHistoryList 内部处理
  const handleUpdateHistoryRecord = useCallback(
    async (recordId: string, patch: TtsHistoryUserUpdatePayload) => {
      await updateHistoryRecord(recordId, patch);
    },
    [updateHistoryRecord],
  );

  const handleDeleteHistoryRecord = useCallback(
    async (recordId: string) => {
      await deleteHistoryRecord(recordId);
    },
    [deleteHistoryRecord],
  );

  // 空态「去生成」：把用户带回上方生成表单并聚焦文本输入框；找不到时退回滚动到页首。
  const handleGoGenerate = useCallback(() => {
    const target = document.getElementById("tts-input-text");
    if (target instanceof HTMLTextAreaElement) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.focus({ preventScroll: true });
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const usageSummary = useMemo(() => {
    if (!result?.usage) return null;
    if (result.usage.isAdmin) {
      return "管理员账号，不受每日额度限制";
    }
    if (result.usage.remainingToday === null || result.usage.dailyLimit === null) {
      return "当前请求未返回额度信息";
    }

    return `今日剩余 ${result.usage.remainingToday}/${result.usage.dailyLimit} 次`;
  }, [result]);

  const statusTitle = result?.status === "reused" ? "已返回历史音频" : "语音已生成";
  const statusIcon =
    result?.status === "reused" ? (
      <FaHistory className="text-amber-500" />
    ) : (
      <FaCheckCircle className="text-emerald-500" />
    );

  // 宽屏版式：结果栏不存在时不要给它留轨道，否则表单卡片比上方 hero 卡片窄一截（右边缘对不齐）。
  // 但 useTts 每次生成都会先把 result/audioUrl 清成 null，若只看当前结果，点「生成」的一瞬
  // 表单就会拉宽、出结果又缩回去。所以「出过一次结果」就把两列版式固定下来：
  // 首屏单列齐宽，之后保持两列（AnimatePresence 的退场动画也就仍在第二列里，不会被甩到下一行）。
  const hasResultPanel = Boolean(result && audioUrl);
  const [resultColumnPinned, setResultColumnPinned] = useState(false);
  useEffect(() => {
    if (hasResultPanel) setResultColumnPinned(true);
  }, [hasResultPanel]);
  const reserveResultColumn = hasResultPanel || resultColumnPinned;

  return (
    <div
      className={cn(studioPageClassName, "min-w-0 max-w-full overflow-x-hidden")}
      style={{ fontFamily: studioPageFont }}
    >
      <div className="mx-auto w-full max-w-full min-w-0 space-y-5 sm:space-y-8 lg:max-w-7xl">
        {/* Hero */}
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className={cn("relative w-full min-w-0 max-w-full overflow-hidden", studioHeroCardClassName)}
        >
          <div className={cn(studioAccentBlobBlueClassName, "-right-12 top-0")} aria-hidden />
          <div className={cn(studioAccentBlobSkyClassName, "-left-10 bottom-0")} aria-hidden />
          <div className="relative flex min-w-0 flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl min-w-0">
              <div className={studioEyebrowAccentPillClassName}>
                <FaVolumeUp />
                Synapse Text-to-Speech
              </div>
              <h1
                className="mt-4 text-[2rem] font-semibold leading-[1.05] text-slate-900 sm:text-5xl sm:leading-tight"
                style={{ fontFamily: studioDisplayFont }}
              >
                文本转语音
              </h1>
              <p className="mt-3 max-w-xl text-[13px] leading-6 text-slate-600 sm:text-base sm:leading-7">
                将文本转换为自然流畅的语音，支持多种音色与导出格式。
              </p>
            </div>

            <div className="w-full lg:w-auto lg:max-w-sm">
              <div
                ref={noticeRef as React.RefObject<HTMLDivElement | null>}
                className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:rounded-2xl"
              >
                <div className={cn(studioEyebrowClassName, "flex items-center gap-2")}>
                  <FaInfoCircle className="text-slate-500" />
                  使用须知与联系方式
                </div>
                <ul className="mt-3 space-y-2 text-[13px] leading-6 text-slate-600">
                  <li className="flex items-start gap-2">
                    <FaShieldAlt className="mt-1 shrink-0 text-slate-400" />
                    <span>禁止生成政治敏感、色情暴力、虚假误导或侵权类内容，违规会立即停服并保留追责权利。</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <FaEnvelope className="mt-1 shrink-0 text-slate-400" />
                    <span>
                      问题反馈：
                      <a
                        href="mailto:admin@chloemlla.com"
                        className="ml-1 font-semibold text-slate-900 underline decoration-slate-300 underline-offset-2 transition hover:text-slate-700"
                      >
                        admin@chloemlla.com
                      </a>
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </motion.div>

        <div
          className={cn(
            "grid w-full min-w-0 max-w-full gap-4 sm:gap-6",
            reserveResultColumn &&
              "lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] xl:grid-cols-[minmax(0,1fr)_minmax(380px,480px)]",
          )}
        >
          {/* Form */}
          <motion.div
            initial={reducedMotion ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.05 }}
            className={cn(studioMainSurfaceClassName, "w-full max-w-full")}
          >
            <div className="min-w-0 max-w-full overflow-hidden rounded-2xl border border-slate-200 bg-white/80 p-4 sm:p-6">
              <TtsForm
                loading={loading}
                stage={stage}
                error={error}
                latestResult={result}
                onSubmit={generateSpeech}
                onSuccess={handleSuccess}
                onCancel={cancel}
              />
            </div>
          </motion.div>

          {/* Result */}
          <AnimatePresence>
            {result && audioUrl && (
              <motion.div
                initial={reducedMotion ? false : { opacity: 0, y: 24, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.98 }}
                transition={{ duration: 0.45 }}
                className={cn(studioPanelClassName, "w-full min-w-0 lg:sticky lg:top-6")}
              >
                <div className="mb-4 flex items-center gap-3">
                  <div className={studioStrongBadgeClassName}>
                    {statusIcon}
                  </div>
                  <div>
                    <div className={studioEyebrowClassName}>Synapse Output</div>
                    <div className="mt-1 text-lg font-semibold text-slate-900">{statusTitle}</div>
                  </div>
                </div>

                <div className="min-w-0 space-y-4">
                  <div className="min-w-0 rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4 sm:rounded-2xl">
                    <p className="text-sm font-medium leading-6 text-emerald-900">{result.message}</p>
                    {usageSummary && (
                      <p className="mt-2 text-xs leading-5 text-emerald-700">{usageSummary}</p>
                    )}
                    {result.nextAction?.message && (
                      <p className="mt-2 text-xs leading-5 text-emerald-700">
                        下一步：{result.nextAction.message}
                      </p>
                    )}
                  </div>

                  <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-5 text-slate-600 sm:rounded-2xl">
                    <div className={studioEyebrowClassName}>Generated Text</div>
                    <p className="mt-2 break-words text-sm leading-6 text-slate-800">
                      {result.text || "未返回生成文本"}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600">
                        {result.audioStorage === "mongo" ? "已存档音频" : "临时文件"}
                      </span>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600">
                        {result.audioMimeType || getAudioMimeType(result.outputFormat)}
                      </span>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600">
                        {formatAudioSize(result.audioSize)}
                      </span>
                      {result.audioFileId && (
                        <span className="max-w-full break-all rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-600">
                          Mongo ID: {result.audioFileId}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:rounded-2xl">
                    <audio
                      ref={audioRef}
                      controls
                      preload="none"
                      className="w-full max-w-full"
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      onError={() => setPlaybackError("音频加载失败，请点击「下载音频」保存后本地播放，或稍后重试。")}
                    >
                      <source src={audioUrl} type={result.audioMimeType || getAudioMimeType(result.outputFormat)} />
                      您的浏览器不支持音频播放
                    </audio>
                    {playbackError ? (
                      <p role="alert" className="mt-2 break-words text-xs leading-5 text-rose-600">
                        {playbackError}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:gap-3">
                    <motion.button
                      type="button"
                      onClick={togglePlayPause}
                      className={cn(studioPrimaryButtonClassName, "w-full")}
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.99 }}
                    >
                      {isPlaying ? <FaPause /> : <FaPlay />}
                      {isPlaying ? "暂停播放" : "立即播放"}
                    </motion.button>
                    <motion.button
                      type="button"
                      onClick={handleDownload}
                      className={cn(studioGhostButtonClassName, "w-full sm:w-auto")}
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.99 }}
                    >
                      <FaDownload />
                      下载音频
                    </motion.button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <TtsHistoryList
          history={history}
          historyLoading={historyLoading}
          historyError={historyError}
          activeHistoryId={activeHistoryId}
          audioElement={audioElement}
          historyAudioElement={historyAudioElement}
          onRefresh={() => void fetchHistory(20).catch(() => {})}
          onGoGenerate={handleGoGenerate}
          onTogglePlayback={toggleHistoryPlayback}
          onDownload={handleHistoryDownload}
          onUpdateRecord={handleUpdateHistoryRecord}
          onDeleteRecord={handleDeleteHistoryRecord}
          onHistoryPlay={() => {
            audioElement?.pause();
            historyAudioElement?.pause();
            setActiveHistoryId(null);
          }}
          setActiveHistoryId={setActiveHistoryId}
        />
      </div>
    </div>
  );
};
