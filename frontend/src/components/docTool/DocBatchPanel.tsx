// Markdown → Word 批量转换面板。
//
// 职责：来源上传、选项（冲突策略/输出位置/参考样式）、提交任务、轮询进度，
// 具体列表与进度/结果渲染分别交给 DocFileList / DocJobProgress。
//
// 本文件只在懒加载路径里被引用（App.tsx 与 MarkdownExportPage.tsx 都走 React.lazy），
// 不要从首屏静态 import —— 首屏静态闭包有 800 KiB gzip 预算。

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FaExclamationTriangle, FaFileWord, FaFolderOpen, FaPlusCircle, FaSync, FaUpload } from 'react-icons/fa';
import {
  CONFLICT_MODES,
  DEFAULT_DOC_PREFS,
  OUT_MODES,
  docToolApi,
} from '../../api/docTool';
import type {
  ConflictMode,
  DocFileEntry,
  DocJobRecord,
  DocJobStatus,
  DocPrefs,
  DocSettingsView,
  OutMode,
} from '../../api/docTool';
import { fmtBytes } from '../admin/media-tool/ui';
import { SimpleLoadingSpinner } from '../shared/LoadingSpinner';
import {
  InfoSectionTitle,
  studioBadgeClassName,
  studioFieldClassName,
  studioGhostButtonClassName,
  studioPillClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
  studioSurfaceClassName,
} from '../studioTheme';
import { StudioErrorNote, StudioSuccessNote } from '../studioFeedback';
import { cn } from '../../utils/cn';
import { POLICY_CONSENT_REQUIRED_EVENT } from '../../utils/policyConsent';
import DocFileList from './DocFileList';
import DocJobProgress from './DocJobProgress';

const POLL_INTERVAL_MS = 1000;

const CONFLICT_LABEL: Record<ConflictMode, string> = {
  skip: '跳过',
  rename: '自动重命名',
  overwrite: '覆盖',
};

const OUT_MODE_LABEL: Record<OutMode, string> = {
  alongside: '与源文件同目录',
  custom: '指定文件夹',
};

// 文件夹选择靠非标准的 webkitdirectory；React 的类型里没有这个属性，只能展开注入。
const DIRECTORY_INPUT_PROPS = { webkitdirectory: 'true' } as unknown as React.InputHTMLAttributes<HTMLInputElement>;

/** 分段切换：用 studioPillClassName 的激活态，避免页内再出现一种「选中色」。 */
const segClass = (active: boolean): string => cn(studioPillClassName(active), 'min-h-11');

const isJobActive = (status: DocJobStatus): boolean => status === 'queued' || status === 'running';

/** 选文件夹时浏览器给出「目录/子目录/文件」形式的 webkitRelativePath；选文件时只有文件名。 */
const relativePathOf = (file: File): string => {
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return relative && relative.trim() ? relative : file.name;
};

/**
 * 页面级门禁在 DocConvertPage 里包住本面板，但用户可能在页面已开着的时候被撑销同意
 * （或在另一个标签页里撑销），此时接口会回 403 + POLICY_CONSENT_REQUIRED。
 * 面板自己没法把外面的门禁换回同意清单，所以发一个窗口事件让门禁重查：
 * 比在面板里再实现一份同意清单少一大块重复代码。
 * 靠稳定 code 识别（不靠文案匹配）。
 */
const isConsentRequired = (err: unknown): boolean => {
  const response = (err as { response?: { status?: number; data?: { code?: string } } } | undefined)?.response;
  return response?.status === 403 && response?.data?.code === 'POLICY_CONSENT_REQUIRED';
};

const describeError = (err: unknown, fallback: string): string => {
  if (isConsentRequired(err)) {
    window.dispatchEvent(new CustomEvent(POLICY_CONSENT_REQUIRED_EVENT));
    return '该功能需要先同意相关条款，已为你打开同意清单。';
  }
  const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
  if (status === 401) return '请先登录后再使用批量转换。';
  if (status === 413) return '文件超过上传大小上限，请分批上传。';
  if (status === 429) return '操作过于频繁，请稍后再试。';
  return fallback;
};

const DocBatchPanel: React.FC = () => {
  const [settings, setSettings] = useState<DocSettingsView | null>(null);
  const [files, setFiles] = useState<DocFileEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [conflict, setConflict] = useState<ConflictMode>(DEFAULT_DOC_PREFS.conflict);
  const [outMode, setOutMode] = useState<OutMode>(DEFAULT_DOC_PREFS.outMode);
  const [outDir, setOutDir] = useState(DEFAULT_DOC_PREFS.outDir);
  const [referenceDoc, setReferenceDoc] = useState(DEFAULT_DOC_PREFS.referenceDoc);
  // 空 = 不做契约处理。老用户打开面板时的默认值必须是空，否则「上了个新功能」会悄悄改掉他们的产物。
  // `?? ''`：老后端/老 mock 没有这个字段时，select 的 value 不能是 undefined（会变成非受控）
  const [contractId, setContractId] = useState<string>(DEFAULT_DOC_PREFS.contractId ?? '');
  const [importingContract, setImportingContract] = useState(false);
  const [recursive, setRecursive] = useState(DEFAULT_DOC_PREFS.recursive);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 列表自己的失败态：与面板级 error 分开，服务端不可用时列表不能画成「还没有文件」。
  const [listError, setListError] = useState<string | null>(null);
  // 轮询失败后进度会停在上一次的值：必须让用户看得见并能手动续上。
  const [pollError, setPollError] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<DocJobRecord | null>(null);
  const [visibilityTick, setVisibilityTick] = useState(0);
  /** 列表侧打包下载进行中：防重复点击，也让按钮能显示忙碌态。 */
  const [downloadingExisting, setDownloadingExisting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);
  const contractInputRef = useRef<HTMLInputElement>(null);
  /**
   * 输出位置（模式 + 目录）用 ref 追一份当前值：listFiles 是空依赖的 useCallback，
   * 直接闭包会拿到旧 state；把这两个值随每次渲染同步进 ref，列文件时读 ref 就不会预告错目标名。
   */
  const outRef = useRef({ outMode, outDir });
  useEffect(() => {
    outRef.current = { outMode, outDir };
  }, [outMode, outDir]);
  /** 记录已经触发过「完成后刷新列表」的任务，避免轮询把它变成对 /files 的连续请求。 */
  const refreshedJobRef = useRef<string | null>(null);

  const loadFiles = useCallback(
    async (mode: ConflictMode, recursiveMode: boolean, select: 'all' | 'needed') => {
      setLoadingFiles(true);
      try {
        const res = await docToolApi.listFiles({
          recursive: recursiveMode,
          conflict: mode,
          outMode: outRef.current.outMode,
          outDir: outRef.current.outDir,
        });
        setFiles(res.files);
        setSelected(
          res.files.filter((entry) => (select === 'all' ? true : entry.status !== 'fresh')).map((entry) => entry.rel),
        );
        setListError(null);
      } catch (err) {
        setListError(describeError(err, '读取文件列表失败，请稍后重试。'));
        console.error('doc-tool 读取文件列表失败:', err);
      } finally {
        setLoadingFiles(false);
      }
    },
    [],
  );

  // 首次打开：拉偏好与引擎状态，然后按这套偏好列一次文件。
  useEffect(() => {
    let alive = true;
    void (async () => {
      let prefs: DocPrefs = DEFAULT_DOC_PREFS;
      try {
        const view = await docToolApi.getSettings();
        if (!alive) return;
        setSettings(view);
        prefs = view.prefs ?? DEFAULT_DOC_PREFS;
        setConflict(prefs.conflict);
        setOutMode(prefs.outMode);
        setOutDir(prefs.outDir ?? DEFAULT_DOC_PREFS.outDir);
        setReferenceDoc(prefs.referenceDoc ?? '');
        setContractId(prefs.contractId ?? '');
        setRecursive(prefs.recursive);
      } catch (err) {
        if (!alive) return;
        setError(describeError(err, '读取转换设置失败，已按默认选项显示。'));
        console.error('doc-tool 读取设置失败:', err);
      }
      if (!alive) return;
      // 默认只勾「需要生成的」：已是最新的项再转一次，在 rename 策略下会多出一份 (2) 副本。
      await loadFiles(prefs.conflict, prefs.recursive, 'needed');
    })();
    return () => {
      alive = false;
    };
  }, [loadFiles]);

  // 轮询：1s 一次，任务进终态就停；页面切到后台也停表，切回来立刻续上。
  useEffect(() => {
    const onVisibilityChange = () => setVisibilityTick((tick) => tick + 1);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  useEffect(() => {
    if (!jobId) return;
    if (job && !isJobActive(job.status)) return;
    if (document.hidden) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void docToolApi
        .getJob(jobId)
        .then((next) => {
          if (!cancelled && next) {
            setJob(next);
            setPollError(false);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            console.error('doc-tool 轮询任务失败:', err);
            setPollError(true);
          }
        });
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [jobId, job, visibilityTick]);

  // 任务结束后刷新列表：徽章要从「待生成」变成「已是最新」，并默认只勾选还需要生成的项。
  useEffect(() => {
    if (!jobId || !job || isJobActive(job.status)) return;
    if (refreshedJobRef.current === jobId) return;
    refreshedJobRef.current = jobId;
    void loadFiles(conflict, recursive, 'needed');
  }, [job, jobId, conflict, recursive, loadFiles]);

  /** 列表里单个已存在的产物：直接下载，不重新转换。 */
  const handleDownloadExisting = (rel: string) => {
    void docToolApi
      .downloadFile(rel)
      .catch((err) => {
        setError(describeError(err, '下载失败，请稍后重试。'));
        console.error('doc-tool 下载产物失败:', err);
      });
  };

  /** 列表里全部已存在的产物：后端打包成 zip（避免为拿回旧产物再转一次）。 */
  const handleDownloadAllExisting = async (paths: string[]) => {
    if (paths.length === 0) return;
    setDownloadingExisting(true);
    try {
      await docToolApi.downloadExistingBundle(paths);
    } catch (err) {
      setError(describeError(err, '打包下载失败，请稍后重试。'));
      console.error('doc-tool 打包下载已转换文件失败:', err);
    } finally {
      setDownloadingExisting(false);
    }
  };

  const changeConflict = (mode: ConflictMode) => {
    if (mode === conflict) return;
    setConflict(mode);
    // destRel / willRename 都随策略变化，必须带着新 conflict 重新列一次。
    // 重新列会重置勾选，默认仍按「只选需要生成的」——免得换一次策略就把已是最新的项也带上。
    void loadFiles(mode, recursive, 'needed');
  };

  const changeRecursive = (next: boolean) => {
    setRecursive(next);
    void loadFiles(conflict, next, 'needed');
  };

  const pickFiles = async (picked: FileList | null) => {
    const picks = Array.from(picked ?? [])
      .filter((file) => /\.(md|markdown)$/i.test(file.name))
      .map((file) => ({ file, relPath: relativePathOf(file) }));
    if (picks.length === 0) {
      setError('只支持 .md / .markdown 文件。');
      return;
    }
    setUploading(true);
    setError(null);
    setNotice(null);
    setRejected([]);
    try {
      const res = await docToolApi.uploadFiles(picks);
      setRejected(res.rejected.map((item) => (item.reason ? `${item.name}：${item.reason}` : item.name)));
      // 只报真实被接收的数量：全部被拒时还说「已上传 N 个」会让用户以为文件已经在列表里了。
      setNotice(res.files.length > 0 ? `已上传 ${res.files.length} 个文件。` : '没有文件被接收，请查看下面的原因。');
      await loadFiles(conflict, recursive, 'needed');
    } catch (err) {
      setError(describeError(err, '上传失败，请检查网络后重试。'));
      console.error('doc-tool 上传失败:', err);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (dirInputRef.current) dirInputRef.current.value = '';
    }
  };

  const startJob = async (targetFiles: string[]) => {
    if (targetFiles.length === 0) {
      setError('请先勾选要转换的文件。');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    setJob(null);
    setJobId(null);
    try {
      const prefs: DocPrefs = { conflict, outMode, outDir, recursive, referenceDoc, contractId: contractId ?? '' };
      // 偏好先落服务端：下次打开面板时能带出同一套选项。
      await docToolApi.updateSettings(prefs);
      const created = await docToolApi.createJob({ files: targetFiles, outMode, outDir, conflict, referenceDoc, contractId });
      refreshedJobRef.current = null;
      setJobId(created);
      setNotice(`已提交 ${targetFiles.length} 个文件。`);
    } catch (err) {
      setError(describeError(err, '提交转换任务失败，请稍后重试。'));
      console.error('doc-tool 创建任务失败:', err);
    } finally {
      setBusy(false);
    }
  };

  const retryFailed = () => {
    const failedFiles = (job?.items ?? [])
      .filter((item) => item.status === 'failed')
      .map((item) => item.rel);
    void startJob(failedFiles);
  };

  const cancelJob = () => {
    if (!jobId) return;
    setBusy(true);
    void docToolApi
      .cancelJob(jobId)
      .catch((err) => {
        setError(describeError(err, '取消任务失败，请稍后重试。'));
        console.error('doc-tool 取消任务失败:', err);
      })
      .finally(() => setBusy(false));
  };

  const downloadReport = () => {
    if (!jobId) return;
    void docToolApi.downloadReport(jobId).catch((err) => {
      setError(describeError(err, '下载报告失败，请稍后重试。'));
      console.error('doc-tool 下载报告失败:', err);
    });
  };

  const copyReport = async () => {
    if (!jobId) return;
    try {
      const text = await docToolApi.fetchReport(jobId);
      await navigator.clipboard.writeText(text);
      setNotice('报告已复制到剪贴板。');
    } catch (err) {
      setError('复制报告失败，请改用「下载报告」。');
      console.error('doc-tool 复制报告失败:', err);
    }
  };

  const downloadBundle = () => {
    if (!jobId) return;
    void docToolApi.downloadBundle(jobId).catch((err) => {
      setError(describeError(err, '打包下载失败，请稍后重试。'));
      console.error('doc-tool 打包下载失败:', err);
    });
  };

  const downloadArtifact = (rel: string) => {
    void docToolApi.downloadFile(rel).catch((err) => {
      setError(describeError(err, `下载 ${rel} 失败。`));
      console.error('doc-tool 下载产物失败:', err);
    });
  };

  const generateTemplate = async () => {
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      await docToolApi.createTemplate();
      const view = await docToolApi.getSettings();
      setSettings(view);
      setNotice(`已生成默认样式模板，共 ${view.templates.length} 个可选。`);
    } catch (err) {
      setError(describeError(err, '生成默认样式模板失败，请稍后重试。'));
      console.error('doc-tool 生成模板失败:', err);
    } finally {
      setGenerating(false);
    }
  };

  /** 把一份 .docx 反向编译成契约：老师把教研组的模板丢进来就能全量生效，不需要懂任何参数。 */
  const importContractFromFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // 先清空 value：否则同一份文件连续导入两次（改完再导）浏览器不会再触发 change
    event.target.value = '';
    if (!file) return;
    setImportingContract(true);
    setError(null);
    setNotice(null);
    try {
      const fallbackName = file.name.replace(/\.docx$/i, '');
      const { contract } = await docToolApi.importContract(file, undefined, fallbackName);
      const view = await docToolApi.getSettings();
      setSettings(view);
      setContractId(contract.id);
      setNotice(`已导入契约「${contract.name}」，本次任务将按它体检。`);
    } catch (err) {
      setError(describeError(err, '导入排版契约失败，请确认这是一份可以正常打开的 .docx。'));
      console.error('doc-tool 导入契约失败:', err);
    } finally {
      setImportingContract(false);
    }
  };

  const toggleSelected = (rel: string) => {
    setSelected((prev) => (prev.includes(rel) ? prev.filter((item) => item !== rel) : [...prev, rel]));
  };

  const pandoc = settings?.pandoc;
  const limits = settings?.limits;
  const templates = settings?.templates ?? [];
  // 契约清单由服务端给（内置 + 该用户自己的），前端不缓存：删了契约下次打开就该消失
  const contracts = settings?.contracts ?? [];
  const serverDefaultReference = settings?.defaultReference;
  const engineUnavailable = pandoc ? !pandoc.available : false;
  const pandocLabel = pandoc
    ? pandoc.available
      ? pandoc.version || '转换引擎就绪'
      : '转换引擎不可用'
    : '正在检测转换引擎…';

  return (
    <div className="space-y-4">
      <InfoSectionTitle
        title="批量转换"
        description="上传 Markdown 文件，一次转换成 Word。可以保留子目录结构、按策略处理已存在的产物，并只重试失败项。"
        icon={FaFileWord}
        tone="slate"
        action={<span className={studioBadgeClassName(pandoc?.available ? 'green' : 'rose')}>{pandocLabel}</span>}
      />

      {error ? (
        <StudioErrorNote className="flex items-center gap-2">
          <FaExclamationTriangle className="shrink-0" aria-hidden />
          {error}
        </StudioErrorNote>
      ) : null}
      {notice ? <StudioSuccessNote>{notice}</StudioSuccessNote> : null}

      {pandoc && !pandoc.available ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <div className="font-semibold">转换引擎当前不可用</div>
          <p className="mt-1 text-xs leading-5">批量转换依赖服务端的 pandoc。引擎恢复后本页即可正常提交。</p>
          {pandoc.error ? (
            <details className="mt-2">
              <summary className="cursor-pointer text-[11px] font-semibold">详情</summary>
              <p className="mt-1 break-all font-mono text-[11px] text-amber-700">{pandoc.error}</p>
            </details>
          ) : null}
        </div>
      ) : null}

      <section className={`${studioSurfaceClassName} space-y-3 p-4 sm:p-5`}>
        <div className="text-sm font-semibold text-slate-700">来源文件</div>
        <p className="text-xs leading-5 text-slate-500">
          选择 .md 文件，或直接选择整个文件夹（保留子目录结构）。上传后的文件一直留在下面的列表里。
        </p>
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          multiple
          accept=".md,.markdown,text/markdown"
          aria-label="选择 Markdown 文件"
          onChange={(event) => void pickFiles(event.target.files)}
        />
        <input
          ref={dirInputRef}
          type="file"
          className="hidden"
          multiple
          aria-label="选择 Markdown 文件夹"
          {...DIRECTORY_INPUT_PROPS}
          onChange={(event) => void pickFiles(event.target.files)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className={studioSecondaryButtonClassName}
          >
            <FaUpload className="text-[11px]" />
            选择文件
          </button>
          <button
            type="button"
            onClick={() => dirInputRef.current?.click()}
            disabled={uploading}
            className={studioSecondaryButtonClassName}
          >
            <FaFolderOpen className="text-[11px]" />
            选择文件夹
          </button>
          {uploading ? (
            <span className="inline-flex items-center gap-2 text-xs text-slate-500">
              <SimpleLoadingSpinner size={0.7} />
              上传中…
            </span>
          ) : null}
          {limits ? (
            <span className="text-[11px] text-slate-400">
              {`单文件 ${fmtBytes(limits.maxFileBytes)} 以内，单次最多 ${limits.maxFilesPerJob} 个，产物保留 ${limits.retentionDays} 天`}
            </span>
          ) : null}
        </div>
        {rejected.length > 0 ? (
          <details className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-semibold text-amber-800">
              {`有 ${rejected.length} 个文件未接收`}
            </summary>
            <ul className="mt-1.5 space-y-0.5">
              {rejected.map((line) => (
                <li key={line} className="text-[11px] text-amber-700">
                  {line}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <DocFileList
        files={files}
        selected={selected}
        loading={loadingFiles}
        error={listError}
        onRetry={() => void loadFiles(conflict, recursive, 'needed')}
        onToggle={toggleSelected}
        onSelectAll={() => setSelected(files.map((entry) => entry.rel))}
        onSelectNone={() => setSelected([])}
        onSelectNeeded={() => setSelected(files.filter((entry) => entry.status !== 'fresh').map((entry) => entry.rel))}
        onDownload={handleDownloadExisting}
        onDownloadAll={handleDownloadAllExisting}
        downloading={downloadingExisting}
      />

      <section className={`${studioSurfaceClassName} space-y-4 p-4 sm:p-5`}>
        <div className="text-sm font-semibold text-slate-700">转换选项</div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-700">目标 .docx 已存在时</div>
            <div className="inline-flex flex-wrap rounded-2xl border border-slate-200 bg-slate-50 p-1" role="group">
              {CONFLICT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={conflict === mode}
                  onClick={() => changeConflict(mode)}
                  className={segClass(conflict === mode)}
                >
                  {CONFLICT_LABEL[mode]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-slate-700">输出位置</div>
            <div className="inline-flex flex-wrap rounded-2xl border border-slate-200 bg-slate-50 p-1" role="group">
              {OUT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={outMode === mode}
                  onClick={() => {
                    setOutMode(mode);
                    // 目标名随输出位置变：改了就重列，免得列表还写着上一个落点
                    if (files.length) void loadFiles(conflict, recursive, 'needed');
                  }}
                  className={segClass(outMode === mode)}
                >
                  {OUT_MODE_LABEL[mode]}
                </button>
              ))}
            </div>
            {outMode === 'custom' ? (
              <label className="mt-2 block">
                <span className="mb-1 block text-[11px] font-semibold text-slate-500">输出文件夹</span>
                <input
                  className={`${studioFieldClassName} py-2 text-xs`}
                  value={outDir}
                  onChange={(event) => setOutDir(event.target.value)}
                  // 失去焦点时才重列：边敲边列会把列表刷成半截目录
                  onBlur={() => {
                    if (files.length) void loadFiles(conflict, recursive, 'needed');
                  }}
                  placeholder="out"
                  aria-label="输出文件夹"
                />
              </label>
            ) : null}
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            className="size-4"
            checked={recursive}
            onChange={(event) => changeRecursive(event.target.checked)}
          />
          列表包含子目录里的 .md
        </label>

        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[200px] flex-1">
            <span className="mb-1 block text-[11px] font-semibold text-slate-500">参考样式文档</span>
            <select
              className={`${studioFieldClassName} py-2 text-xs`}
              value={referenceDoc}
              onChange={(event) => setReferenceDoc(event.target.value)}
              aria-label="参考样式文档"
            >
              <option value="">
                {serverDefaultReference?.available ? `服务器默认样式（${serverDefaultReference.name}）` : '不使用（用 pandoc 默认样式）'}
              </option>
              {templates.map((template) => (
                <option key={template.rel} value={template.rel}>
                  {template.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void generateTemplate()}
            disabled={generating || busy}
            className={studioSecondaryButtonClassName}
          >
            {generating ? <SimpleLoadingSpinner size={0.7} /> : <FaPlusCircle className="text-[11px]" />}
            生成默认样式模板
          </button>
        </div>
        <p className="text-[11px] leading-5 text-slate-400">
          参考样式决定正文中英文字体与标题层级样式；不选就用服务器自带的那份，也可以自己生成一份在 Word 里改好再替换。
        </p>

        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1">
            <span className="mb-1 block text-[11px] font-semibold text-slate-500">排版契约（体检 + 定向修复）</span>
            <select
              className={`${studioFieldClassName} py-2 text-xs`}
              value={contractId}
              onChange={(event) => setContractId(event.target.value)}
              aria-label="排版契约"
            >
              <option value="">不使用（只转换，不做体检）</option>
              {contracts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.source === 'user' ? `${item.name}（自定义）` : item.name}
                </option>
              ))}
            </select>
          </label>
          <input
            ref={contractInputRef}
            type="file"
            className="hidden"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            aria-label="导入 docx 作为排版契约"
            onChange={(event) => void importContractFromFile(event)}
          />
          <button
            type="button"
            onClick={() => contractInputRef.current?.click()}
            disabled={importingContract || busy}
            className={studioSecondaryButtonClassName}
          >
            {importingContract ? <SimpleLoadingSpinner size={0.7} /> : <FaPlusCircle className="text-[11px]" />}
            从 .docx 导入契约
          </button>
        </div>
        <p className="text-[11px] leading-5 text-slate-400">
          选中后每个产物都会做 8 项体检（框线、中文字体、页边距、公式、图片、表格行不跨页、标题层级、容器自洽），
          能自动修的自动修，修不了的列进报告的人工清单；选「不使用」与旧版行为完全一致。
        </p>
      </section>

      {pollError ? (
        <StudioErrorNote className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <FaExclamationTriangle className="shrink-0" aria-hidden />
            任务进度刷新失败，正在显示最后一次成功读取的进度。
          </span>
          <button
            type="button"
            onClick={() => setVisibilityTick((tick) => tick + 1)}
            className={cn(studioGhostButtonClassName, 'shrink-0')}
          >
            <FaSync aria-hidden />
            继续刷新
          </button>
        </StudioErrorNote>
      ) : null}

      {jobId ? (
        job ? (
          <DocJobProgress
            job={job}
            busy={busy}
            onCancel={cancelJob}
            onRetryFailed={retryFailed}
            onDownloadReport={downloadReport}
            onCopyReport={() => void copyReport()}
            onDownloadBundle={downloadBundle}
            onDownloadFile={downloadArtifact}
          />
        ) : (
          <div className={`${studioSurfaceClassName} px-4 py-8 text-center text-sm text-slate-400`}>
            任务已提交，正在读取进度…
          </div>
        )
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-slate-500">{`已勾选 ${selected.length} 个文件`}</span>
        <button
          type="button"
          onClick={() => void startJob(selected)}
          disabled={busy || selected.length === 0 || engineUnavailable}
          className={studioPrimaryButtonClassName}
        >
          {busy ? <SimpleLoadingSpinner size={0.7} /> : <FaFileWord className="text-xs" />}
          {busy ? '提交中…' : `开始转换（${selected.length}）`}
        </button>
      </div>
    </div>
  );
};

export default DocBatchPanel;
