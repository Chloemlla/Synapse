import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FaCheck, FaExclamationTriangle, FaMicrophone, FaSave, FaSlidersH, FaTrash, FaUpload } from 'react-icons/fa';
import { mediaToolApi } from '../../../api/mediaTool';
import type { BiliCookiesStatus, MediaTarget, MediaToolSettings, TranscribeOutput } from '../../../api/mediaTool';
import { InfoSectionTitle, studioDangerButtonClassName, studioSurfaceClassName } from '../../studioTheme';
import { StudioErrorState, StudioLoadingState } from '../../studioFeedback';
import { SimpleLoadingSpinner } from '../../shared/LoadingSpinner';
import { useConfirm } from '../../confirm/ConfirmDialogProvider';
import { btnPrimary, ErrLine, Field, OkLine, Toggle, WarnLine, inputCls, cx } from './ui';

const SECRET_MASK = '********';

const OUTPUT_CHOICES: Array<{ value: TranscribeOutput; label: string; suffix: string }> = [
  { value: 'plain', label: '纯文本', suffix: '.txt' },
  { value: 'timed', label: '带时间线', suffix: '.timed.txt' },
  { value: 'srt', label: 'SRT 字幕', suffix: '.srt' },
];

const clone = (s: MediaToolSettings): MediaToolSettings => JSON.parse(JSON.stringify(s)) as MediaToolSettings;

const NumInput: React.FC<{
  value: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}> = ({ value, min = 0, max, onChange, disabled }) => (
  <input
    type="number"
    min={min}
    max={max}
    value={String(value)}
    disabled={disabled}
    onChange={(e) => {
      const v = Number(e.target.value);
      const clamped = max == null ? Math.max(min, v) : Math.max(min, Math.min(max, v));
      onChange(Number.isFinite(v) ? clamped : min);
    }}
    className={inputCls}
  />
);

const secretField = (s: string): boolean => s === SECRET_MASK;

/**
 * 媒体工具设置(引擎参数 / 账号凭据 / 工具路径 / 并发)。密钥字段以占位展示,
 * 不修改直接保存时后端会保留原值;输入新值即为覆盖。
 */
export const SettingsPanel: React.FC<{ target: MediaTarget; canManage?: boolean }> = ({ target, canManage = false }) => {
  const confirm = useConfirm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [form, setForm] = useState<MediaToolSettings | null>(null);
  // cookies 走独立端点（正文入库，不进设置快照）：状态 + 待保存文本 + 防竞态计数
  const [cookies, setCookies] = useState<BiliCookiesStatus | null>(null);
  const [cookieText, setCookieText] = useState('');
  const [cookieBusy, setCookieBusy] = useState(false);
  const cookiesSeq = useRef(0);

  const reloadCookies = useCallback(async () => {
    const seq = ++cookiesSeq.current;
    try {
      const status = await mediaToolApi.getCookies(target);
      if (seq === cookiesSeq.current) setCookies(status);
    } catch (err) {
      if (seq === cookiesSeq.current) setCookies(null);
      console.error('读取 B 站 cookies 状态失败:', err);
    }
  }, [target]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const health = await mediaToolApi.health(target);
      setForm(clone(health.settings));
    } catch (err) {
      setError('读取设置失败:请确认目标后端已启动且本页连接正确。');
      console.error('加载媒体工具设置失败:', err);
    } finally {
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void reloadCookies();
  }, [reloadCookies]);

  const pickCookiesFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setCookieText(await file.text());
      setError(null);
      setOk(`已读入 ${file.name}（${(file.size / 1024).toFixed(1)} KB），点「保存到数据库」才会生效。`);
    } catch (err) {
      setError('读取本地文件失败。');
      console.error('读取 cookies 文件失败:', err);
    }
  };

  const saveCookies = async () => {
    if (!canManage) return;
    const content = cookieText.trim();
    if (!content) return;
    setCookieBusy(true);
    setError(null);
    setOk(null);
    try {
      const res = await mediaToolApi.saveCookies(target, cookieText);
      setOk(`cookies 已存进数据库（${res.entries} 条 / ${(res.bytes / 1024).toFixed(1)} KB），下载任务立即生效。`);
      setCookieText('');
      await reloadCookies();
    } catch (err) {
      // 400 带的是后端的格式诊断（比如“不是 Netscape 格式”），直接给人看比一句「保存失败」有用
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? String((err as { response?: { data?: { error?: string } } }).response?.data?.error || '')
          : '';
      setError(detail || '保存 cookies 失败（需超级管理员，且格式要符合 Netscape cookies.txt）。');
      console.error('保存 B 站 cookies 失败:', err);
    } finally {
      setCookieBusy(false);
    }
  };

  const clearCookies = async () => {
    if (!canManage) return;
    const ok = await confirm({
      title: '清除已入库的 B 站 cookies？',
      description: '清除后 B 站下载将按游客请求走，很容易撞 412 风控；需要重新上传 cookies 才能恢复。',
      tone: 'danger',
      confirmLabel: '清除',
    });
    if (!ok) return;
    setCookieBusy(true);
    setError(null);
    setOk(null);
    try {
      await mediaToolApi.clearCookies(target);
      setOk('已清除数据库里的 cookies（后续 B 站下载按游客请求走，容易撞 412）。');
      await reloadCookies();
    } catch (err) {
      setError('清除失败（需超级管理员）。');
      console.error('清除 B 站 cookies 失败:', err);
    } finally {
      setCookieBusy(false);
    }
  };

  const setL = (patch: Partial<MediaToolSettings['lasr']>) =>
    setForm((f) => (f ? { ...f, lasr: { ...f.lasr, ...patch } } : f));
  const setB = (patch: Partial<MediaToolSettings['bili']>) =>
    setForm((f) => (f ? { ...f, bili: { ...f.bili, ...patch } } : f));
  const setU = (patch: Partial<MediaToolSettings['user']>) =>
    setForm((f) => (f ? { ...f, user: { ...f.user, ...patch } } : f));

  const toggleDefaultOutput = (value: TranscribeOutput) =>
    setForm((f) => {
      if (!f) return f;
      const next = f.lasr.outputs?.includes(value)
        ? f.lasr.outputs.filter((o) => o !== value)
        : [...(f.lasr.outputs ?? []), value];
      return { ...f, lasr: { ...f.lasr, outputs: next.length ? next : ['plain'] } };
    });

  const save = async () => {
    if (!form || !canManage) return;
    setSaving(true);
    setError(null);
    setOk(null);
    try {
      const next = await mediaToolApi.updateSettings(target, {
        enabled: form.enabled,
        workDir: form.workDir,
        maxUploadBytes: form.maxUploadBytes,
        maxJobLogLines: form.maxJobLogLines,
        lasr: { ...form.lasr },
        bili: { ...form.bili },
        user: { ...form.user },
      });
      setForm(clone(next));
      setOk('设置已保存。密钥字段未改动时保持原值。');
    } catch (err) {
      setError('保存失败:可能是权限不足(需超级管理员)或后端校验未通过。');
      console.error('保存媒体工具设置失败:', err);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <StudioLoadingState minHeightClassName="min-h-[240px]" text="正在读取媒体工具设置…" />;
  }

  if (!form) {
    return (
      <StudioErrorState
        message="设置暂时读不出来。请确认目标后端已启动、本页连接配置正确后重试。"
        onRetry={() => void load()}
      />
    );
  }

  const hasMaskedLasr =
    secretField(form.lasr.appKey) || secretField(form.lasr.token) || secretField(form.lasr.openid);

  return (
    <fieldset disabled={!canManage} className="space-y-4">
      {!canManage && <WarnLine>当前账号可查看设置；修改设置及 cookies 需要超级管理员权限。</WarnLine>}
      <InfoSectionTitle
        title="媒体工具设置"
        description="转写接口参数、yt-dlp / cookies、代理与并发。密钥输入框显示 ******** 表示沿用当前值；cookies 正文单独入库保存。"
        icon={FaSlidersH}
        tone="slate"
      />

      {error ? <ErrLine>{error}</ErrLine> : null}
      {ok ? <OkLine>{ok}</OkLine> : null}

      <div className={cx(studioSurfaceClassName, 'space-y-5 p-5')}>
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-semibold text-slate-800">启用媒体工具</div>
            <div className="text-xs text-slate-500">关闭后新任务会被拒;运行中任务不受影响</div>
          </div>
          <Toggle checked={form.enabled} onChange={(v) => setForm((f) => (f ? { ...f, enabled: v } : f))} label="" />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="工作目录(workDir)" hint="文件浏览/上传/转写的安全根目录;留空=进程工作目录下 data/media-tool">
            <input
              className={inputCls}
              value={form.workDir}
              onChange={(e) => setForm((f) => (f ? { ...f, workDir: e.target.value } : f))}
              placeholder="例如 /srv/media-tool 或 C:\\media-tool"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="上传上限(MB)">
              <NumInput
                min={1}
                value={Math.round(form.maxUploadBytes / (1024 * 1024))}
                onChange={(v) => setForm((f) => (f ? { ...f, maxUploadBytes: v * 1024 * 1024 } : f))}
              />
            </Field>
            <Field label="日志条数上限">
              <NumInput min={50} value={form.maxJobLogLines} onChange={(v) => setForm((f) => (f ? { ...f, maxJobLogLines: v } : f))} />
            </Field>
          </div>
        </div>
      </div>

      <div className={cx(studioSurfaceClassName, 'space-y-4 p-5')}>
        <div className="text-sm font-semibold text-slate-800">录音转写</div>
        {hasMaskedLasr ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
            检测到密钥以占位符展示。若沿用当前密钥，请勿改动该输入框。
          </div>
        ) : null}
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-5 text-slate-500">
          接口地址、AppId/AppKey、账号凭据、目录类参数若同时在环境变量（「系统配置 → 语音转文本与媒体工具」）里写了值，
          <strong>以环境变量为准</strong>；本节其余参数只走这里。
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="接口地址">
            <input className={inputCls} value={form.lasr.serverUrl} onChange={(e) => setL({ serverUrl: e.target.value })} />
          </Field>
          <Field label="AppId">
            <input className={inputCls} value={form.lasr.appId} onChange={(e) => setL({ appId: e.target.value })} />
          </Field>
          <Field label="AppKey(密钥)">
            <input
              className={inputCls}
              type="password"
              value={form.lasr.appKey}
              onChange={(e) => setL({ appKey: e.target.value })}
              placeholder="********"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="语种">
              <input className={inputCls} value={form.lasr.language} onChange={(e) => setL({ language: e.target.value })} />
            </Field>
            <Field label="场景">
              <input className={inputCls} value={form.lasr.scene} onChange={(e) => setL({ scene: e.target.value })} />
            </Field>
          </div>
          <Field label="token（账号）" hint="留空走未登录;填入后为登录态">
            <input
              className={inputCls}
              type="password"
              value={form.lasr.token}
              onChange={(e) => setL({ token: e.target.value })}
              placeholder="********"
            />
          </Field>
          <Field label="openid">
            <input
              className={inputCls}
              type="password"
              value={form.lasr.openid}
              onChange={(e) => setL({ openid: e.target.value })}
              placeholder="********"
            />
          </Field>
          <Field label="转写并发" hint="一个任务里同时转写几个文件（脚本默认 3）">
            <NumInput min={1} max={8} value={form.lasr.concurrency} onChange={(v) => setL({ concurrency: v })} />
          </Field>
          <Field label="分片上传并发">
            <NumInput min={1} max={8} value={form.lasr.uploadConcurrency ?? 1} onChange={(v) => setL({ uploadConcurrency: v })} />
          </Field>
          <Field label="单片重试次数">
            <NumInput min={0} max={10} value={form.lasr.uploadRetries ?? 4} onChange={(v) => setL({ uploadRetries: v })} />
          </Field>
          <div className="flex items-end pb-1">
            <Toggle
              checked={form.lasr.resumeEnabled ?? true}
              onChange={(v) => setL({ resumeEnabled: v })}
              label="断点续传(复用已上传分片)"
            />
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center gap-4">
            <span className="text-xs font-semibold text-slate-700">默认产物</span>
            {OUTPUT_CHOICES.map((choice) => (
              <Toggle
                key={choice.value}
                checked={(form.lasr.outputs ?? ['plain']).includes(choice.value)}
                onChange={() => toggleDefaultOutput(choice.value)}
                label={`${choice.label}(${choice.suffix})`}
              />
            ))}
            <span className="text-[11px] text-slate-400">单条任务可临时覆盖</span>
          </div>
        </div>
      </div>

      <div className={cx(studioSurfaceClassName, 'space-y-4 p-5')}>
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <FaMicrophone className="text-slate-400" />
          语音转文本(用户页 /transcribe)
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-800">开放给普通用户</div>
              <div className="text-xs text-slate-500">关闭后管理端仍可用,用户页提交会被拒</div>
            </div>
            <Toggle checked={form.user?.enabled ?? true} onChange={(v) => setU({ enabled: v })} label="" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="单任务文件数">
              <NumInput min={1} max={20} value={form.user?.maxFilesPerJob ?? 5} onChange={(v) => setU({ maxFilesPerJob: v })} />
            </Field>
            <Field label="每人活跃任务">
              <NumInput min={1} max={10} value={form.user?.maxActiveJobs ?? 2} onChange={(v) => setU({ maxActiveJobs: v })} />
            </Field>
          </div>
        </div>
        <div className="text-[11px] leading-4 text-slate-400">
          用户只能看到自己目录（workDir/users/&lt;uid&gt;）里的文件与任务；转写产物与该目录同层。上述限额仅限制用户页，管理端不受限。
        </div>
      </div>

      <div className={cx(studioSurfaceClassName, 'space-y-4 p-5')}>
        <div className="text-sm font-semibold text-slate-800">哔哩哔哩下载(yt-dlp)</div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="yt-dlp 路径" hint="留空自动探测 PATH;Windows 常需填绝对路径">
            <input className={inputCls} value={form.bili.ytDlpPath} onChange={(e) => setB({ ytDlpPath: e.target.value })} />
          </Field>
          <Field label="cookies 文件路径（可选覆盖）" hint="填服务器/容器内的 Netscape 文件路径；镜像未挂持久卷时重新部署会丢，建议用下面的「上传/粘贴入库」">
            <input className={inputCls} value={form.bili.cookiesFile} onChange={(e) => setB({ cookiesFile: e.target.value })} />
          </Field>
          <Field label="下载代理(proxyUrl)" hint="http:// 或 socks5:// 透传 yt-dlp --proxy；境外机器下 B 站常需国内出口，留空=直连">
            <input className={inputCls} value={form.bili.proxyUrl ?? ''} onChange={(e) => setB({ proxyUrl: e.target.value })} placeholder="http://127.0.0.1:7890" />
          </Field>

          {/* cookies 正文走独立端点：存进数据库而不是只存一个路径，重启/重新部署后自动恢复 */}
          <div className="md:col-span-2 space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-700">B 站 cookies（正文持久化到数据库）</div>
            {cookies == null ? (
              <ErrLine>读不到 cookies 状态（目标后端版本过旧或接口失败）。</ErrLine>
            ) : cookies.configured && cookies.ok ? (
              <OkLine>
                {cookies.source === 'db'
                  ? `已入库并生效：${typeof cookies.bytes === 'number' ? `${(cookies.bytes / 1024).toFixed(1)} KB` : '正文'}${
                      cookies.updatedAt ? `，更新于 ${new Date(cookies.updatedAt).toLocaleString()}` : ''
                    }`
                  : `按路径生效：${cookies.path}`}
              </OkLine>
            ) : (
              <ErrLine>
                {cookies.configured
                  ? cookies.hint || `cookies 不可用：${cookies.path || '(无路径)'}`
                  : '未配置：B 站按游客请求处理，很容易撞风控 412'}
              </ErrLine>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept=".txt,.cookies,text/plain"
                className="text-xs text-slate-500"
                onChange={(e) => void pickCookiesFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => void saveCookies()}
                disabled={cookieBusy || !cookieText.trim()}
                className={btnPrimary}
              >
                {cookieBusy ? <SimpleLoadingSpinner size={0.7} /> : <FaUpload className="text-xs" />}
                保存到数据库
              </button>
              <button
                type="button"
                onClick={() => void clearCookies()}
                disabled={cookieBusy || !cookies?.configured}
                className={cx(studioDangerButtonClassName, 'px-3 py-1.5 text-xs')}
              >
                <FaTrash className="text-xs" />
                清除
              </button>
            </div>
            <textarea
              className={cx(inputCls, 'h-24 font-mono text-[11px]')}
              placeholder={'# Netscape HTTP Cookie File\n.bilibili.com\tTRUE\t/\tTRUE\t1799999999\tSESSDATA\txxxx'}
              value={cookieText}
              onChange={(e) => setCookieText(e.target.value)}
            />
            <div className="text-[11px] leading-4 text-slate-400">
              只接受 Netscape/curl 的 cookies.txt（每行 7 个 tab 分隔字段），不要粘请求头里那串 Cookie。
              正文只写进后端，页面不再回显；保存后下一个下载任务立即生效，无需重启。
            </div>
          </div>
          <Field label="下载目录(downloadDir)" hint="留空=与 workDir 相同">
            <input className={inputCls} value={form.bili.downloadDir} onChange={(e) => setB({ downloadDir: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="音频格式">
              <input className={inputCls} value={form.bili.audioFormat} onChange={(e) => setB({ audioFormat: e.target.value })} />
            </Field>
            <Field label="下载并发">
              <NumInput min={1} max={8} value={form.bili.concurrency} onChange={(v) => setB({ concurrency: v })} />
            </Field>
          </div>
          <div className="flex items-end gap-6 pb-1">
            <Toggle checked={form.bili.videoMode} onChange={(v) => setB({ videoMode: v })} label="默认下载完整视频" />
            <Toggle checked={form.bili.transcribeAfter} onChange={(v) => setB({ transcribeAfter: v })} label="默认下载后自动转写" />
            <Toggle
              checked={form.bili.apiFallback !== false}
              onChange={(v) => setB({ apiFallback: v })}
              label="412 时走 API 直取"
            />
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <button type="button" onClick={() => void save()} disabled={saving} className={btnPrimary}>
          {saving ? <SimpleLoadingSpinner size={0.7} /> : <FaSave className="text-xs" />}
          保存设置
        </button>
      </div>

      <div className="flex items-start gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-500">
        <FaCheck className="mt-0.5 shrink-0 text-slate-400" />
        <span>
          保存的密钥以明文写回后端配置(内置态走超级管理员接口)。工作目录与下载目录通常指向服务器本机路径,浏览器上传文件会落到
          workDir/inbox。
        </span>
      </div>
    </fieldset>
  );
};

export default SettingsPanel;
