import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  FaCheck,
  FaCloudDownloadAlt,
  FaCog,
  FaCookieBite,
  FaDownload,
  FaExclamationTriangle,
  FaLaptop,
  FaLock,
  FaRedo,
  FaSignInAlt,
  FaTrash,
  FaUpload,
} from "react-icons/fa";
import { useAuth } from "../../hooks/useAuth";
import { getSecuritySessionToken, useSecuritySession } from "../../hooks/useSecuritySession";
import { recordPolicyConsent } from "../../api/policy";
import {
  bilibiliExtensionDownloadUrl,
  destroyBilibiliVault,
  getBilibiliVaultStatus,
  listBilibiliSyncDevices,
  revokeBilibiliSyncDevice,
  uploadBilibiliVault,
  type BilibiliSyncDevice,
  type BilibiliVaultSummary,
} from "../../api/bilibiliCookieSync";
import { api } from "../../api/api";
import EstablishSecuritySession from "../auth/EstablishSecuritySession";
import PolicyConsentChecklist from "../policy/PolicyConsentChecklist";
import {
  InfoBadge,
  InfoMetricCard,
  studioFieldClassName,
  studioGhostButtonClassName,
  studioPageClassName,
  studioPanelClassName,
  studioPrimaryButtonClassName,
  studioSecondaryButtonClassName,
} from "../studioTheme";
import { StudioModal, StudioModalDangerButton, StudioModalHeader } from "../studioFeedback";
import {
  createPolicyConsentSelection,
  isPolicyConsentComplete,
  type PolicyConsentSelection,
} from "../../utils/policyConsent";

/**
 * 跨设备 B 站登录态同步工作台（/bilibili-sync）。
 *
 * 页面本身不持有任何 Cookie 明文：云端状态只显示脱敏 UID 与计数，注入/上传都发生在
 * 浏览器扩展里（见 extension/bilibili-sync/）。网页端能做的只有：粘贴 JSON 上传、销毁云端副本、
 * 查看并踢出已授权设备、下载扩展安装包。
 *
 * 三处需要「二次确认」的动作都走既有基础设施，不自己造：
 *   · 政策同意 → 沿后端 403 的 `requiredAgreements` 渲染 PolicyConsentChecklist，同意后续跑原操作；
 *   · 销毁 / 踢设备 → EstablishSecuritySession（与全站安全会话同一口径）；
 *   · 危险操作确认 → StudioModal，不用原生 confirm。
 */

type ConsentGate = {
  message: string;
  requiredAgreements: string[];
  missingAgreements: string[];
};

type PendingAction = { label: string; run: () => Promise<void> };

const formatDate = (value?: string | null): string => {
  if (!value) return "—";
  const time = Date.parse(value);
  if (Number.isNaN(time)) return value;
  return new Date(time).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
};

const STATUS_META: Record<BilibiliVaultSummary["status"], { label: string; tone: "slate" | "emerald" | "amber" }> = {
  empty: { label: "未上传", tone: "slate" },
  destroyed: { label: "已清空", tone: "slate" },
  active: { label: "有效", tone: "emerald" },
  expired: { label: "可能已过期", tone: "amber" },
};

function describeError(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null) {
    const response = (error as { response?: { data?: { error?: string } } }).response;
    if (response?.data?.error) return response.data.error;
    const message = (error as { message?: string }).message;
    if (message) return message;
  }
  return fallback;
}

/** 后端 403 的统一识别：只有带 `POLICY_CONSENT_REQUIRED` 才弹同意清单，别的 403 走普通错误。 */
function readConsentGate(error: unknown): ConsentGate | null {
  const data = (error as { response?: { data?: Record<string, unknown> } })?.response?.data;
  if (!data || data.code !== "POLICY_CONSENT_REQUIRED") return null;
  return {
    message: typeof data.message === "string" ? data.message : "调用该功能前需要先同意相关条款。",
    requiredAgreements: Array.isArray(data.requiredAgreements) ? data.requiredAgreements.map(String) : [],
    missingAgreements: Array.isArray(data.missingAgreements) ? data.missingAgreements.map(String) : [],
  };
}

function readSecuritySessionError(error: unknown): boolean {
  const code = (error as { response?: { data?: { code?: unknown } } })?.response?.data?.code;
  return typeof code === "string" && code.startsWith("SECURITY_SESSION");
}

export default function BilibiliSyncPage() {
  const { user } = useAuth();
  const { clear: clearSecuritySession } = useSecuritySession();
  const [summary, setSummary] = useState<BilibiliVaultSummary | null>(null);
  const [devices, setDevices] = useState<BilibiliSyncDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteValue, setPasteValue] = useState("");
  const [consentGate, setConsentGate] = useState<ConsentGate | null>(null);
  const [consentSelection, setConsentSelection] = useState<PolicyConsentSelection>(createPolicyConsentSelection);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<BilibiliSyncDevice | null>(null);
  const [confirmDestroy, setConfirmDestroy] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [nextSummary, nextDevices] = await Promise.all([getBilibiliVaultStatus(), listBilibiliSyncDevices()]);
      setSummary(nextSummary);
      setDevices(nextDevices);
      setError("");
    } catch (caught) {
      setError(describeError(caught, "云端登录态暂时无法读取，请稍后重试。"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    void refresh();
  }, [refresh, user?.id]);

  /**
   * 统一的动作包装：先把「未同意政策」「安全会话缺失」这两类可恢复错误接住，其余直接展示。
   * 同意 / 二次验证完成后自动重跑同一个动作，用户不用再点一次。
   */
  const runAction = useCallback(async (action: () => Promise<void>, options: { requiresSession?: boolean } = {}) => {
    if (busy) return;
    if (options.requiresSession && !getSecuritySessionToken()) {
      setPendingAction({ label: "继续", run: () => runAction(action, options) });
      setSessionOpen(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      const gate = readConsentGate(caught);
      if (gate) {
        setConsentGate(gate);
        setConsentSelection(createPolicyConsentSelection());
        setPendingAction({ label: "同意并继续", run: () => runAction(action, options) });
        return;
      }
      if (readSecuritySessionError(caught)) {
        clearSecuritySession();
        setPendingAction({ label: "继续", run: () => runAction(action, options) });
        setSessionOpen(true);
        return;
      }
      setError(describeError(caught, "操作暂时无法完成，请稍后重试。"));
    } finally {
      setBusy(false);
    }
  }, [busy, clearSecuritySession]);

  const acceptConsent = async () => {
    if (!consentGate || !isPolicyConsentComplete(consentSelection)) return;
    setBusy(true);
    try {
      await recordPolicyConsent();
      const next = pendingAction;
      setConsentGate(null);
      setPendingAction(null);
      if (next) await next.run();
      else await refresh();
    } catch (caught) {
      setError(describeError(caught, "记录同意失败，请稍后重试。"));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadPaste = () => {
    if (!pasteValue.trim()) {
      setError("请先粘贴 Cookie 内容。");
      return;
    }
    void runAction(async () => {
      const next = await uploadBilibiliVault(pasteValue.trim());
      setSummary(next);
      setPasteOpen(false);
      setPasteValue("");
      setNotice("云端登录态已更新。");
    });
  };

  const handleDestroy = () => {
    void runAction(async () => {
      const result = await destroyBilibiliVault();
      setSummary((current) => (current ? { ...current, hasVault: false, status: "destroyed", cookieCount: 0, cookiesExpireAt: null } : current));
      setConfirmDestroy(false);
      setNotice(result.deleted ? "云端登录态已清空，已授权设备下一次请求就会失效。" : "云端本来就没有登录态。");
    }, { requiresSession: true });
  };

  const handleRevoke = (device: BilibiliSyncDevice) => {
    void runAction(async () => {
      await revokeBilibiliSyncDevice(device.deviceId);
      setDevices((items) => items.map((item) => (item.deviceId === device.deviceId ? { ...item, status: "revoked" } : item)));
      setConfirmRevoke(null);
      setNotice("该设备已被移出同步，扩展下次请求时会自动清空本机 Cookie。");
    }, { requiresSession: true });
  };

  const handleDownload = () => {
    void runAction(async () => {
      const response = await api.get(bilibiliExtensionDownloadUrl, { responseType: "blob" });
      const url = URL.createObjectURL(response.data as Blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "synapse-bilibili-sync.zip";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setNotice("安装包已下载。");
    });
  };

  const statusMeta = STATUS_META[summary?.status ?? "empty"];
  const activeDevices = devices.filter((device) => device.status === "active");

  if (!user?.id) {
    return (
      <div className={studioPageClassName}>
        <div className="mx-auto w-full max-w-3xl">
          <section className={studioPanelClassName}>
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-slate-900 text-white"><FaLock /></span>
              <div className="min-w-0">
                <h1 className="text-lg font-semibold text-slate-900">B 站登录态同步</h1>
                <p className="mt-1 text-sm text-slate-600">登录后才能管理自己的云端登录态与已授权设备。</p>
                <Link to="/login" className={`${studioPrimaryButtonClassName} mt-4`}><FaSignInAlt /> 去登录</Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className={studioPageClassName}>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Bilibili Sync</p>
            <h1 className="mt-1 text-2xl font-semibold text-slate-900">B 站登录态同步</h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              让新设备免登录直接使用你本人的 B 站账号。Cookie 由服务端加密保管，只在你授权的浏览器里解密注入；
              随时可以销毁云端副本或踢掉某台设备。
            </p>
          </div>
          <button type="button" onClick={() => void refresh()} disabled={loading || busy} className={studioGhostButtonClassName}>
            <FaRedo /> 刷新
          </button>
        </header>

        {error && (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>
        )}
        {notice && (
          <p role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{notice}</p>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <InfoMetricCard
            label="云端登录态"
            value={loading ? "读取中…" : statusMeta.label}
            detail={summary?.hasVault ? `脱敏账号 ${summary.biliUidMasked}` : "还没有上传"}
            icon={FaCookieBite}
            tone={statusMeta.tone}
          />
          <InfoMetricCard
            label="Cookie 条数"
            value={loading ? "—" : String(summary?.cookieCount ?? 0)}
            detail={summary?.cookiesExpireAt ? `预计有效至 ${formatDate(summary.cookiesExpireAt)}` : "无持久 Cookie"}
            icon={FaLock}
          />
          <InfoMetricCard
            label="已授权设备"
            value={loading ? "—" : String(activeDevices.length)}
            detail={devices.length ? `共 ${devices.length} 台，其余已吊销` : "还没有扩展接入"}
            icon={FaLaptop}
          />
        </div>

        <section className={studioPanelClassName}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Cloud Vault</p>
              <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold text-slate-900"><FaCookieBite /> 云端凭据</h2>
            </div>
            <InfoBadge tone={statusMeta.tone}>{statusMeta.label}</InfoBadge>
          </div>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3">
              <dt className="text-xs text-slate-500">脱敏账号</dt>
              <dd className="mt-1 font-semibold text-slate-800">{summary?.hasVault ? summary.biliUidMasked : "—"}</dd>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 px-4 py-3">
              <dt className="text-xs text-slate-500">最近上传</dt>
              <dd className="mt-1 font-semibold text-slate-800">{formatDate(summary?.lastUploadAt)}</dd>
            </div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => setPasteOpen(true)} disabled={busy} className={studioSecondaryButtonClassName}><FaUpload /> 粘贴 JSON 更新</button>
            <button type="button" onClick={() => setConfirmDestroy(true)} disabled={busy || !summary?.hasVault} className={studioGhostButtonClassName}><FaTrash /> 清空云端登录态</button>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            网页端上传需要你从浏览器开发者工具或扩展复制 Cookie JSON；日常使用建议安装下方扩展，主设备一键上传。
          </p>
        </section>

        <section className={studioPanelClassName}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Extension</p>
              <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold text-slate-900"><FaCloudDownloadAlt /> 浏览器扩展</h2>
              <p className="mt-1 text-sm text-slate-600">下载安装包后按三步安装；扩展同样通过 Synapse 账号授权，不会直接接触你的密码。</p>
            </div>
            <button type="button" onClick={handleDownload} disabled={busy} className={studioPrimaryButtonClassName}><FaDownload /> 下载扩展</button>
          </div>
          <ol className="mt-4 grid gap-2 text-sm text-slate-600 sm:grid-cols-3">
            <li className="rounded-2xl border border-slate-200 px-4 py-3"><span className="font-semibold text-slate-800">1.</span> 解压后打开 <span className="font-mono text-xs">chrome://extensions/</span></li>
            <li className="rounded-2xl border border-slate-200 px-4 py-3"><span className="font-semibold text-slate-800">2.</span> 右上角开启「开发者模式」</li>
            <li className="rounded-2xl border border-slate-200 px-4 py-3"><span className="font-semibold text-slate-800">3.</span> 「加载已解压的扩展程序」选择解压目录</li>
          </ol>
          <p className="mt-3 text-xs text-slate-500">Chrome 不接受直接拖入 zip；安装包需要先解压，这是浏览器的限制。</p>
        </section>

        <section className={studioPanelClassName}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">Devices</p>
              <h2 className="mt-1 flex items-center gap-2 text-lg font-semibold text-slate-900"><FaLaptop /> 已授权设备</h2>
              <p className="mt-1 text-sm text-slate-600">踢出后，扩展下一次心跳就会清空那台浏览器里的 B 站 Cookie 与本地 Token。</p>
            </div>
          </div>
          {loading ? (
            <p className="mt-4 text-sm text-slate-500" role="status">正在读取设备列表…</p>
          ) : devices.length === 0 ? (
            <p className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              还没有设备接入。安装扩展并在主设备上「提取并同步」后，这里会出现第一台设备。
            </p>
          ) : (
            <ul className="mt-4 grid gap-2">
              {devices.map((device) => (
                <li key={device.deviceId} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <FaLaptop className="shrink-0 text-slate-400" />
                      <span className="min-w-0 break-words">{device.deviceLabel}</span>
                      {device.status === "revoked" && <InfoBadge tone="slate">已吊销</InfoBadge>}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {device.ipMasked} · 最近活动 {formatDate(device.lastHeartbeatAt)} · 拉取 {device.fetchCount} 次
                    </p>
                  </div>
                  {device.status === "active" && (
                    <button type="button" onClick={() => setConfirmRevoke(device)} disabled={busy} className={`${studioGhostButtonClassName} shrink-0`}>
                      <FaExclamationTriangle /> 踢出并清除
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 粘贴上传 */}
      <StudioModal open={pasteOpen} onClose={() => setPasteOpen(false)} labelledBy="bilibili-paste-title">
        <StudioModalHeader
          title="粘贴 B 站 Cookie"
          titleId="bilibili-paste-title"
          description="支持扩展导出的 JSON 数组、{ name: value } 对象，或 SESSDATA=…; bili_jct=… 形式的 Cookie 头。内容只在提交时发送一次。"
          icon={<FaCookieBite />}
          onClose={() => setPasteOpen(false)}
        />
        <textarea
          value={pasteValue}
          onChange={(event) => setPasteValue(event.target.value)}
          rows={8}
          spellCheck={false}
          className={`${studioFieldClassName} mt-4 w-full font-mono text-xs`}
          placeholder='[{"name":"SESSDATA","value":"…","domain":".bilibili.com"}]'
          aria-label="Cookie 内容"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setPasteOpen(false)} className={studioGhostButtonClassName}>取消</button>
          <button type="button" onClick={handleUploadPaste} disabled={busy} className={studioPrimaryButtonClassName}><FaUpload /> 加密保存</button>
        </div>
      </StudioModal>

      {/* 销毁确认 */}
      <StudioModal open={confirmDestroy} onClose={() => setConfirmDestroy(false)} labelledBy="bilibili-destroy-title">
        <StudioModalHeader
          title="清空云端登录态"
          titleId="bilibili-destroy-title"
          description="清空后已授权设备将无法再拉取云端登录态；本机浏览器里已有的 Cookie 不受影响。重新上传可以恢复。"
          icon={<FaTrash />}
          iconClassName="bg-rose-600 text-white"
          onClose={() => setConfirmDestroy(false)}
        />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setConfirmDestroy(false)} className={studioGhostButtonClassName}>取消</button>
          <StudioModalDangerButton onClick={handleDestroy} disabled={busy}>确认销毁</StudioModalDangerButton>
        </div>
      </StudioModal>

      {/* 踢设备确认 */}
      <StudioModal open={confirmRevoke !== null} onClose={() => setConfirmRevoke(null)} labelledBy="bilibili-revoke-title">
        <StudioModalHeader
          title="踢出这台设备"
          titleId="bilibili-revoke-title"
          description={`「${confirmRevoke?.deviceLabel ?? ""}」将无法再拉取云端登录态，它的授权会立即失效。`}
          icon={<FaExclamationTriangle />}
          iconClassName="bg-amber-500 text-white"
          onClose={() => setConfirmRevoke(null)}
        />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setConfirmRevoke(null)} className={studioGhostButtonClassName}>取消</button>
          <StudioModalDangerButton onClick={() => confirmRevoke && handleRevoke(confirmRevoke)} disabled={busy}>确认踢出</StudioModalDangerButton>
        </div>
      </StudioModal>

      {/* 政策同意 */}
      <StudioModal open={consentGate !== null} onClose={() => { setConsentGate(null); setPendingAction(null); }} labelledBy="bilibili-consent-title" maxWidthClassName="max-w-2xl">
        <StudioModalHeader
          title="需要先同意相关条款"
          titleId="bilibili-consent-title"
          description={consentGate?.message}
          icon={<FaCheck />}
          onClose={() => { setConsentGate(null); setPendingAction(null); }}
        />
        <div className="mt-4">
          <PolicyConsentChecklist selection={consentSelection} onChange={setConsentSelection} showInvalid={false} />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <Link to="/policy" className="text-xs text-slate-500 underline underline-offset-4">查看政策全文</Link>
          <div className="flex gap-2">
            <button type="button" onClick={() => { setConsentGate(null); setPendingAction(null); }} className={studioGhostButtonClassName}>暂不</button>
            <button type="button" onClick={() => void acceptConsent()} disabled={busy || !isPolicyConsentComplete(consentSelection)} className={studioPrimaryButtonClassName}>
              {pendingAction?.label ?? "同意并继续"}
            </button>
          </div>
        </div>
      </StudioModal>

      {/* 安全会话 */}
      <StudioModal open={sessionOpen} onClose={() => { setSessionOpen(false); setPendingAction(null); }} labelledBy="bilibili-session-title" maxWidthClassName="max-w-xl">
        <StudioModalHeader
          title="验证身份后继续"
          titleId="bilibili-session-title"
          description="销毁云端凭据与踢出设备属于敏感操作，需要先完成一次身份验证。"
          icon={<FaCog />}
          onClose={() => { setSessionOpen(false); setPendingAction(null); }}
        />
        <div className="mt-4">
          <EstablishSecuritySession
            showActiveBar={false}
            onEstablished={() => {
              const next = pendingAction;
              setSessionOpen(false);
              setPendingAction(null);
              if (next) void next.run();
            }}
          />
        </div>
      </StudioModal>
    </div>
  );
}
