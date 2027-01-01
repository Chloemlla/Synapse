import React, { useCallback, useEffect, useMemo, useState } from "react";
import { FaChartBar, FaCopy, FaDatabase, FaGavel, FaKey, FaList, FaListUl, FaPlus, FaSlidersH, FaSync, FaTrash } from "react-icons/fa";
import {
  createPixelCdk,
  createPixelEvidenceApproval,
  createPixelLegalHold,
  deletePixelCdk,
  getPixelAdminDashboard,
  getPixelCdkUsage,
  getPixelCdkUsageDetail,
  getPixelCdks,
  getPixelEvidenceApprovals,
  getPixelEvidenceRecords,
  getPixelIntegrationConfig,
  getPixelLegalHolds,
  getPixelKeyRotationStatus,
  readPixelEvidenceRecord,
  reencryptPixelSecrets,
  releasePixelLegalHold,
  revokePixelEvidenceApproval,
  savePixelIntegrationConfig,
  type PixelAdminDashboardView,
  type PixelCdkMappingCreated,
  type PixelCdkMappingView,
  type PixelEvidenceApprovalView,
  type PixelEvidenceHoldView,
  type PixelEvidenceView,
  type PixelIntegrationConfigView,
  type PixelKeyRotationStatus,
  type PixelUsageLogView,
} from "@/api/pixelAdmin";
import { api } from "@/api/api";
import { useAuth } from "@/hooks/useAuth";
import { useNotification } from "@/components/shared/Notification";
import { InfoBadge, InfoMetricCard, InfoPanel, InfoQueryHero, InfoQueryShell } from "@/components/studioTheme";
import { useConfirm } from "@/components/confirm/ConfirmDialogProvider";
import { cn } from "@/lib/utils";

// Pixel 管理面板（PIX-11…PIX-14）。
//
// 设计要点：
//  - CDK 映射的**分发卡密明文只在创建成功的那一次出现**：用一次性弹窗 + 复制按钮，
//    关闭即消失，且绝不写进 localStorage / URL / console。
//  - 上游 CDK 永远只显示遮罩值；本页面没有任何地方能读到它。
//  - 集成配置的写操作服务端只允许超级管理员：普通管理员看到的是只读视图（按钮禁用 + 说明）。
//  - 没有可核对数据源的指标一律显示「无数据」，不编造。
type TabKey = "overview" | "mappings" | "usage" | "config" | "compliance";

const TABS: ReadonlyArray<{ key: TabKey; label: string; icon: React.ReactNode }> = [
  { key: "overview", label: "总览", icon: <FaSlidersH /> },
  { key: "mappings", label: "CDK 映射", icon: <FaKey /> },
  { key: "usage", label: "使用溯源", icon: <FaListUl /> },
  { key: "config", label: "集成配置", icon: <FaSlidersH /> },
  { key: "compliance", label: "法律保全与取证", icon: <FaGavel /> },
];

function formatTime(value: string | null): string {
  return value ? new Date(value).toLocaleString("zh-CN") : "无数据";
}

// PIX-13：服务端在配置视图里补了来源/覆盖/热更分类；这里用交叉类型兼容旧响应，
// 避免为三个展示字段再去改 api/pixelAdmin.ts 的公开类型（接线由协调者统一收口）。
type PixelConfigWithMeta = PixelIntegrationConfigView & {
  source?: "db" | "env" | "default";
  overridden?: boolean;
  reload?: "runtime" | "restart";
};

// PIX-14：总览新增 runtime（proxy/worker/queue）与 metrics（errors/latency/requestSize）。
// 无数据源时服务端显式返回 null + 原因，前端只负责显示「无数据」占位。
type PixelDashboardWithRuntime = PixelAdminDashboardView & {
  runtime?: {
    upstream?: { configured: boolean; enabled: boolean; host: string; source?: string; reload?: string };
    proxy: null;
    worker: null;
    queue: null;
    unavailableReasons?: { proxy?: string; worker?: string; queue?: string };
  };
  metrics?: {
    errors: { total: number; failed: number; rate: number; byOutcome: Record<string, number> } | null;
    latency: { samples: number; avgMs: number; p95Ms: number; p99Ms: number; maxMs: number } | null;
    requestSize: { samples: number; avgBytes: number; p95Bytes: number; maxBytes: number } | null;
    unavailableReasons?: { errors?: string | null; latency?: string | null; requestSize?: string | null };
  };
};

const CONFIG_SOURCE_LABEL: Record<string, string> = {
  db: "数据库覆盖",
  env: "环境变量",
  default: "内置默认",
};

function configSourceLabel(source: string | undefined): string {
  return source ? CONFIG_SOURCE_LABEL[source] ?? source : "未知";
}

const PixelAdminPanel: React.FC = () => {
  const { setNotification } = useNotification();
  const { user } = useAuth();
  const confirm = useConfirm();
  const [tab, setTab] = useState<TabKey>("overview");
  const [dashboard, setDashboard] = useState<PixelDashboardWithRuntime | null>(null);
  const [mappings, setMappings] = useState<PixelCdkMappingView[]>([]);
  const [usage, setUsage] = useState<PixelUsageLogView[]>([]);
  const [usageCursor, setUsageCursor] = useState<string | null>(null);
  const [usageDetail, setUsageDetail] = useState<PixelUsageLogView | null>(null);
  const [config, setConfig] = useState<PixelConfigWithMeta | null>(null);
  const [holds, setHolds] = useState<PixelEvidenceHoldView[]>([]);
  const [approvals, setApprovals] = useState<PixelEvidenceApprovalView[]>([]);
  const [evidence, setEvidence] = useState<PixelEvidenceView[]>([]);
  const [holdForm, setHoldForm] = useState({ userId: "", caseRef: "", legalBasis: "", reason: "" });
  const [approvalForm, setApprovalForm] = useState({ userId: "", caseRef: "", legalBasis: "", validDays: 7 });
  const [readCaseRef, setReadCaseRef] = useState("");
  const [readResult, setReadResult] = useState<{ meta: PixelEvidenceView; accountsText: string } | null>(null);
  const [rotation, setRotation] = useState<PixelKeyRotationStatus | null>(null);
  const [reencryptResult, setReencryptResult] = useState<string>("");
  const [created, setCreated] = useState<PixelCdkMappingCreated | null>(null);
  const [form, setForm] = useState({ distributionCdk: "", upstreamCdk: "", note: "" });
  const [configForm, setConfigForm] = useState({ upstreamBaseUrl: "", allowedHosts: "", enabled: false, requestTimeoutMs: 20000 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isSuperAdmin = useMemo(() => String(user?.role ?? "") === "superadmin", [user?.role]);

  const loadDashboard = useCallback(async () => {
    try {
      setDashboard((await getPixelAdminDashboard()) as PixelDashboardWithRuntime);
    } catch {
      setError("暂时无法读取总览数据。");
    }
  }, []);

  const loadMappings = useCallback(async () => {
    try {
      setMappings(await getPixelCdks());
    } catch {
      setError("暂时无法读取映射列表。");
    }
  }, []);

  const loadUsage = useCallback(async (cursor?: string) => {
    try {
      const page = await getPixelCdkUsage({ limit: 50, cursor });
      setUsage((items) => (cursor ? [...items, ...page.items] : page.items));
      setUsageCursor(page.nextCursor);
    } catch {
      setError("暂时无法读取溯源记录。");
    }
  }, []);

  const loadConfig = useCallback(async () => {
    try {
      const view = (await getPixelIntegrationConfig()) as PixelConfigWithMeta;
      setConfig(view);
      setConfigForm({
        upstreamBaseUrl: view.upstreamBaseUrl,
        allowedHosts: view.allowedHosts.join("\n"),
        enabled: view.enabled,
        requestTimeoutMs: view.requestTimeoutMs,
      });
    } catch {
      setError("暂时无法读取集成配置。");
    }
  }, []);

  const loadCompliance = useCallback(async () => {
    try {
      const [nextHolds, nextApprovals, nextEvidence, nextRotation] = await Promise.all([
        getPixelLegalHolds(true),
        getPixelEvidenceApprovals(true),
        getPixelEvidenceRecords({ limit: 50 }),
        getPixelKeyRotationStatus(),
      ]);
      setHolds(nextHolds);
      setApprovals(nextApprovals);
      setEvidence(nextEvidence);
      setRotation(nextRotation);
    } catch {
      setError("暂时无法读取保全与取证记录。");
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    await Promise.all([loadDashboard(), loadMappings(), loadUsage(), loadConfig(), loadCompliance()]);
    setLoading(false);
  }, [loadCompliance, loadConfig, loadDashboard, loadMappings, loadUsage]);

  useEffect(() => { void refresh(); }, [refresh]);

  const handleCreate = async () => {
    if (!form.upstreamCdk.trim()) {
      setNotification?.({ type: "error", message: "请填写上游卡密。" });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await createPixelCdk({
        distributionCdk: form.distributionCdk.trim() || undefined,
        upstreamCdk: form.upstreamCdk.trim(),
        note: form.note.trim() || undefined,
      });
      // 明文只进这一次的弹窗 state；表单立刻清空，避免它留在 DOM 里。
      setCreated(result);
      setForm({ distributionCdk: "", upstreamCdk: "", note: "" });
      setMappings((items) => [result.mapping, ...items]);
      setNotification?.({ type: "success", message: "映射已创建，请立刻复制分发给用户的卡密。" });
    } catch (caught) {
      const status = (caught as { response?: { status?: number } })?.response?.status;
      setError(status === 409 ? "这张分发卡密已经存在，请换一个或留空自动生成。" : "创建失败，请检查上游卡密后重试。");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (mapping: PixelCdkMappingView) => {
    const approved = await confirm({
      title: "删除卡密映射",
      description: "删除后使用这张分发卡密的新任务将无法提交，已有任务不受影响。",
      confirmLabel: "删除映射",
      tone: "danger",
    });
    if (!approved) return;
    try {
      await deletePixelCdk(mapping.mappingId);
      setMappings((items) => items.filter((item) => item.mappingId !== mapping.mappingId));
      setNotification?.({ type: "success", message: "映射已删除。" });
    } catch {
      setError("删除失败，请稍后重试。");
    }
  };

  const handleSaveConfig = async () => {
    if (!isSuperAdmin) return;
    setBusy(true);
    setError("");
    try {
      const view = (await savePixelIntegrationConfig({
        upstreamBaseUrl: configForm.upstreamBaseUrl.trim(),
        allowedHosts: configForm.allowedHosts.split(/\r?\n/).map((item) => item.trim()).filter(Boolean),
        enabled: configForm.enabled,
        requestTimeoutMs: Number(configForm.requestTimeoutMs) || 20000,
      })) as PixelConfigWithMeta;
      setConfig(view);
      setNotification?.({ type: "success", message: "集成配置已保存。" });
    } catch {
      setError("保存失败：地址必须为 HTTPS 公网地址，且主机需在允许清单内。");
    } finally {
      setBusy(false);
    }
  };

  /**
   * PIX-13「恢复默认」：删除数据库配置，回到 env / 内置默认来源。
   * 明确告知管理员这不会变出一个可用上游——默认仍然 fail-closed。
   */
  const handleResetConfig = async () => {
    if (!isSuperAdmin) return;
    const approved = await confirm({
      title: "恢复默认集成配置",
      description: "会删除数据库中的上游地址、主机清单与开关。默认没有上游地址，此后所有上游调用会按 fail-closed 拒绝（除非部署侧显式配置了环境变量）。",
      confirmLabel: "恢复默认",
      tone: "danger",
    });
    if (!approved) return;
    setBusy(true);
    setError("");
    try {
      const response = await api.delete<{ success: boolean; data: PixelConfigWithMeta }>("/api/admin/pixel/configs");
      const view = response.data.data;
      setConfig(view);
      setConfigForm({
        upstreamBaseUrl: view.upstreamBaseUrl,
        allowedHosts: view.allowedHosts.join("\n"),
        enabled: view.enabled,
        requestTimeoutMs: view.requestTimeoutMs,
      });
      setNotification?.({ type: "success", message: "已恢复默认配置；上游调用将按 fail-closed 处理。" });
      await loadDashboard();
    } catch {
      setError("恢复默认失败（需超级管理员与有效安全会话）。");
    } finally {
      setBusy(false);
    }
  };

  const copyCreated = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.distributionCdk);
      setNotification?.({ type: "success", message: "已复制分发卡密。" });
    } catch {
      setNotification?.({ type: "error", message: "复制失败，请手动选中后复制。" });
    }
  };

  const handleCreateHold = async () => {
    if (!isSuperAdmin) return;
    setBusy(true);
    setError("");
    try {
      const createdHold = await createPixelLegalHold({
        userId: holdForm.userId.trim(),
        caseRef: holdForm.caseRef.trim(),
        legalBasis: holdForm.legalBasis.trim(),
        reason: holdForm.reason.trim() || undefined,
      });
      setHolds((items) => [createdHold, ...items]);
      setHoldForm({ userId: "", caseRef: "", legalBasis: "", reason: "" });
      setNotification?.({ type: "success", message: `已登记保全：快照 ${createdHold.taskAccessCount + createdHold.usageLogCount} 行（已进审计）。` });
    } catch {
      setError("登记保失败：需填写账号、案件编号与法律依据。");
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseHold = async (hold: PixelEvidenceHoldView) => {
    if (!isSuperAdmin) return;
    const approved = await confirm({
      title: "解除法律保全",
      description: `解除后快照再保留 30 天后自动删除（案件：${hold.caseRef}）。`,
      confirmLabel: "解除保全",
      tone: "danger",
    });
    if (!approved) return;
    try {
      const released = await releasePixelLegalHold(hold.holdId, { releaseReason: "case closed" });
      setHolds((items) => items.map((item) => (item.holdId === released.holdId ? released : item)));
      setNotification?.({ type: "success", message: "已解除保全，快照将在到期后自动回收。" });
    } catch {
      setError("解除保失败，请稍后重试。");
    }
  };

  const handleCreateApproval = async () => {
    if (!isSuperAdmin) return;
    setBusy(true);
    setError("");
    try {
      const createdApproval = await createPixelEvidenceApproval({
        userId: approvalForm.userId.trim(),
        caseRef: approvalForm.caseRef.trim(),
        legalBasis: approvalForm.legalBasis.trim(),
        validDays: Number(approvalForm.validDays) || undefined,
      });
      setApprovals((items) => [createdApproval, ...items]);
      setApprovalForm({ userId: "", caseRef: "", legalBasis: "", validDays: 7 });
      setNotification?.({ type: "success", message: "已开启个案取证审批（已进审计）。" });
    } catch {
      setError("开启审批失败：需填写账号、案件编号与法律依据。");
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeApproval = async (approval: PixelEvidenceApprovalView) => {
    if (!isSuperAdmin) return;
    try {
      const revoked = await revokePixelEvidenceApproval(approval.approvalId, "revoked from admin panel");
      setApprovals((items) => items.map((item) => (item.approvalId === revoked.approvalId ? revoked : item)));
      setNotification?.({ type: "success", message: "已撤销取证审批（已进审计）。" });
    } catch {
      setError("撤销失败，请稍后重试。");
    }
  };

  const handleReencrypt = async (apply: boolean) => {
    if (!isSuperAdmin) return;
    setBusy(true);
    setError("");
    setReencryptResult("");
    try {
      const result = await reencryptPixelSecrets({ apply, limit: 200 });
      setReencryptResult(
        `${apply ? "已重加密" : "仅扫描"}：本次扫描 ${result.scanned} 条，重加密 ${result.reencrypted} 条，`
        + `待重加密 ${result.pending} 条，无法解密 ${result.undecryptable} 条。`,
      );
      setRotation(await getPixelKeyRotationStatus());
    } catch {
      setError("重加密未能完成（需超级管理员与有效安全会话）。");
    } finally {
      setBusy(false);
    }
  };

  const handleReadEvidence = async (record: PixelEvidenceView) => {
    if (!isSuperAdmin) return;
    if (readCaseRef.trim() !== record.caseRef) {
      setError(`请先填写与记录一致的条件编号（${record.caseRef}）再读取；本次读取会进审计。`);
      return;
    }
    try {
      setReadResult(await readPixelEvidenceRecord(record.evidenceId, readCaseRef.trim()));
    } catch {
      setError("读取失败（可能已过期或密钥不对），本次尝试已进审计。");
    }
  };

  return (
    <InfoQueryShell maxWidthClassName="max-w-6xl">
      <InfoQueryHero
        eyebrow="Pixel"
        title="Pixel 任务与卡密"
        description="卡密映射、调用溯源与上游集成配置。上游未配置时所有任务接口一律拒绝（fail-closed）。"
        icon={FaKey}
        meta={(
          <div className="flex flex-wrap gap-2">
            <InfoBadge tone={config?.configured && config?.enabled ? "emerald" : "amber"}>
              {config?.configured ? (config.enabled ? "上游已启用" : "上游已配置但已关闭") : "上游未配置"}
            </InfoBadge>
            {!isSuperAdmin && <InfoBadge tone="slate">只读（写操作需超级管理员）</InfoBadge>}
          </div>
        )}
        actions={(
          <button type="button" onClick={() => void refresh()} disabled={loading} className="min-h-11 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:border-slate-300">
            <FaSync className={cn("mr-2 inline", loading && "animate-spin")} />刷新
          </button>
        )}
      />

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            aria-pressed={tab === item.key}
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold",
              tab === item.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
            )}
          >
            {item.icon}{item.label}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}

      {tab === "overview" && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <InfoMetricCard label="卡密映射" value={dashboard?.mappings.total ?? 0} detail={`启用 ${dashboard?.mappings.enabled ?? 0}`} icon={FaKey} />
            <InfoMetricCard label="调用总数" value={dashboard?.usage.total ?? 0} detail={`24 小时 ${dashboard?.usage.last24h ?? 0} · 7 天 ${dashboard?.usage.last7d ?? 0}`} icon={FaDatabase} />
            <InfoMetricCard label="任务归属" value={dashboard?.tasks.total ?? 0} icon={FaList} />
            <InfoMetricCard label="最近调用" value={dashboard?.usage.lastAt ? new Date(dashboard.usage.lastAt).toLocaleString("zh-CN") : "无数据"} icon={FaChartBar} />
          </div>
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">保留策略</h3>
            <p className="mt-2 text-sm text-slate-600">
              脱敏溯源保留 {dashboard?.usage.retentionDays ?? "—"} 天（环境变量 <code>PIXEL_USAGE_LOG_RETENTION_DAYS</code>，
              改后需重建 TTL 索引才真正生效）。溯源里只有遮罩卡密、账号数、上游状态与耗时，不含账号内容。
            </p>
            <p className="mt-1 text-xs text-slate-500">需要为法律程序保全证据时，拉一份受限快照，而不是把全库保留期调长。</p>
          </InfoPanel>
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">上游状态</h3>
            <dl className="mt-2 grid gap-2 text-sm text-slate-600 sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">主机</dt><dd>{dashboard?.config.host || "无数据"}</dd></div>
              <div><dt className="text-xs text-slate-500">启用状态</dt><dd>{dashboard?.config.configured ? (dashboard.config.enabled ? "已启用" : "已关闭") : "未配置"}</dd></div>
            </dl>
          </InfoPanel>
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">任务提交状态分布</h3>
            {dashboard && Object.keys(dashboard.tasks.bySubmitState).length > 0
              ? <div className="mt-2 flex flex-wrap gap-2">{Object.entries(dashboard.tasks.bySubmitState).map(([state, count]) => <InfoBadge key={state}>{state}: {count}</InfoBadge>)}</div>
              : <p className="mt-2 text-sm text-slate-500">无数据。</p>}
          </InfoPanel>
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">运行时状态</h3>
            <p className="mt-1 text-xs text-slate-500">
              代理 / worker / 队列目前没有可核对的数据源，按「无数据 + 原因」展示；不用 0 或推算值冒充指标。
            </p>
            <dl className="mt-3 grid gap-3 text-sm text-slate-600 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">代理（proxy）</dt>
                <dd className="mt-1">无数据：{dashboard?.runtime?.unavailableReasons?.proxy ?? "服务端未提供原因。"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">worker</dt>
                <dd className="mt-1">无数据：{dashboard?.runtime?.unavailableReasons?.worker ?? "服务端未提供原因。"}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">队列（queue）</dt>
                <dd className="mt-1">无数据：{dashboard?.runtime?.unavailableReasons?.queue ?? "服务端未提供原因。"}</dd>
              </div>
            </dl>
          </InfoPanel>
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">错误 / 延迟 / 请求大小</h3>
            <p className="mt-1 text-xs text-slate-500">数字只来自脱敏溯源（调用结果分类、耗时、请求字节数）；没有样本时显示无数据。</p>
            <dl className="mt-3 grid gap-3 text-sm text-slate-600 sm:grid-cols-3">
              <div>
                <dt className="text-xs text-slate-500">错误率</dt>
                <dd className="mt-1">
                  {dashboard?.metrics?.errors
                    ? `${(dashboard.metrics.errors.rate * 100).toFixed(2)}%（${dashboard.metrics.errors.failed}/${dashboard.metrics.errors.total}）`
                    : `无数据：${dashboard?.metrics?.unavailableReasons?.errors ?? "服务端未提供原因。"}`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">耗时（均值 / P95 / P99）</dt>
                <dd className="mt-1">
                  {dashboard?.metrics?.latency
                    ? `${dashboard.metrics.latency.avgMs} / ${dashboard.metrics.latency.p95Ms} / ${dashboard.metrics.latency.p99Ms} ms（${dashboard.metrics.latency.samples} 次）`
                    : `无数据：${dashboard?.metrics?.unavailableReasons?.latency ?? "服务端未提供原因。"}`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">请求大小（均值 / P95 / 最大）</dt>
                <dd className="mt-1">
                  {dashboard?.metrics?.requestSize
                    ? `${dashboard.metrics.requestSize.avgBytes} / ${dashboard.metrics.requestSize.p95Bytes} / ${dashboard.metrics.requestSize.maxBytes} B（${dashboard.metrics.requestSize.samples} 次）`
                    : `无数据：${dashboard?.metrics?.unavailableReasons?.requestSize ?? "服务端未提供原因。"}`}
                </dd>
              </div>
            </dl>
            {dashboard?.metrics?.errors && Object.keys(dashboard.metrics.errors.byOutcome).length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {Object.entries(dashboard.metrics.errors.byOutcome).map(([outcome, count]) => (
                  <InfoBadge key={outcome}>{outcome}: {count}</InfoBadge>
                ))}
              </div>
            )}
          </InfoPanel>
        </div>
      )}

      {tab === "mappings" && (
        <div className="space-y-4">
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">新建映射</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-semibold text-slate-600">分发卡密（留空自动生成）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={form.distributionCdk} onChange={(event) => setForm((prev) => ({ ...prev, distributionCdk: event.target.value }))} autoComplete="off" spellCheck={false} />
              </label>
              <label className="text-xs font-semibold text-slate-600">上游卡密（必填，加密存储）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={form.upstreamCdk} onChange={(event) => setForm((prev) => ({ ...prev, upstreamCdk: event.target.value }))} autoComplete="off" spellCheck={false} />
              </label>
              <label className="text-xs font-semibold text-slate-600">备注（可选）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={form.note} onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))} />
              </label>
            </div>
            <button type="button" onClick={() => void handleCreate()} disabled={busy || !isSuperAdmin} className="mt-3 min-h-11 rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">
              <FaPlus className="mr-2 inline" />{busy ? "创建中…" : "创建映射"}
            </button>
            {!isSuperAdmin && <p className="mt-2 text-xs text-slate-500">上游卡密属于凭据，创建与删除仅超级管理员可操作。</p>}
          </InfoPanel>

          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">映射列表（{mappings.length}）</h3>
            {mappings.length === 0
              ? <p className="mt-2 text-sm text-slate-500">还没有映射。</p>
              : (
                <ul className="mt-3 space-y-2">
                  {mappings.map((mapping) => (
                    <li key={mapping.mappingId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600">
                      <span className="min-w-0">
                        <span className="block font-mono text-sm text-slate-800">{mapping.distributionCdkMasked}</span>
                        <span className="mt-0.5 block">上游 {mapping.upstreamCdkMasked} · {mapping.note || "无备注"} · {mapping.createdByUsername || "未知"}</span>
                        <span className="mt-0.5 block text-slate-400">{formatTime(mapping.createdAt)}</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <InfoBadge tone={mapping.enabled ? "emerald" : "slate"}>{mapping.enabled ? "启用" : "停用"}</InfoBadge>
                        {isSuperAdmin && (
                          <button type="button" onClick={() => void handleDelete(mapping)} aria-label="删除映射" className="min-h-9 rounded-2xl border border-slate-200 px-3 text-rose-700 hover:border-rose-200 hover:bg-rose-50">
                            <FaTrash />
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
          </InfoPanel>
        </div>
      )}

      {tab === "usage" && (
        <InfoPanel>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">调用溯源（默认 50 条）</h3>
            <button type="button" onClick={() => void loadUsage()} className="min-h-10 rounded-2xl border border-slate-200 bg-white px-3 text-sm text-slate-700">重新载入</button>
          </div>
          <p className="mt-1 text-xs text-slate-500">这里只有脱敏摘要：不含账号文本、密码、辅助邮箱、2FA 秘钥与完整结果链接。</p>
          {usage.length === 0
            ? <p className="mt-3 text-sm text-slate-500">无数据。</p>
            : (
              <>
                <ul className="mt-3 space-y-2">
                  {usage.map((item) => (
                    <li key={item.logId} className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600">
                      <button type="button" onClick={() => void getPixelCdkUsageDetail(item.logId).then(setUsageDetail).catch(() => setError("暂时无法读取该条详情。"))} className="w-full text-left">
                        <span className="block text-sm text-slate-800">{item.method} {item.path}</span>
                        <span className="mt-0.5 block">卡密 {item.requestedCdkMasked} · 命中映射 {item.matchedMapping ? "是" : "否"} · 结果 {item.outcome} · {item.durationMs} ms</span>
                        <span className="mt-0.5 block text-slate-400">{formatTime(item.createdAt)} · 账号数 {item.accountCount ?? "—"} · 上游状态 {item.upstreamStatus ?? "—"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {usageCursor && (
                  <button type="button" onClick={() => void loadUsage(usageCursor)} className="mt-3 min-h-10 rounded-2xl border border-slate-200 bg-white px-3 text-sm text-slate-700">加载更多</button>
                )}
              </>
            )}
          {usageDetail && (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/80 p-3 text-xs text-slate-600">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900">详情</h4>
                <button type="button" onClick={() => setUsageDetail(null)} className="text-slate-500 underline-offset-2 hover:underline">关闭</button>
              </div>
              <dl className="mt-2 grid gap-1 sm:grid-cols-2">
                <div><dt className="text-slate-500">请求标识</dt><dd className="font-mono">{usageDetail.requestId}</dd></div>
                <div><dt className="text-slate-500">用户</dt><dd>{usageDetail.userId}</dd></div>
                <div><dt className="text-slate-500">服务类型</dt><dd>{usageDetail.serviceType ?? "—"}</dd></div>
                <div><dt className="text-slate-500">请求/响应字节</dt><dd>{usageDetail.requestBytes} / {usageDetail.responseBytes ?? "—"}</dd></div>
              </dl>
            </div>
          )}
        </InfoPanel>
      )}

      {tab === "config" && (
        <InfoPanel>
          <h3 className="text-sm font-semibold text-slate-900">上游集成配置</h3>
          <p className="mt-1 text-xs text-slate-500">
            未配置或关闭时，用户侧的任务接口一律拒绝（fail-closed），不会回落到任何默认地址。
            {config ? ` 最近更新：${formatTime(config.updatedAt)}${config.updatedByUsername ? ` · ${config.updatedByUsername}` : ""}` : ""}
          </p>
          {config && (
            <div className="mt-3 flex flex-wrap gap-2">
              <InfoBadge tone="slate">来源：{configSourceLabel(config.source)}</InfoBadge>
              <InfoBadge tone={config.overridden ? "amber" : "slate"}>{config.overridden ? "数据库已覆盖默认值" : "未覆盖默认值"}</InfoBadge>
              <InfoBadge tone={config.reload === "restart" ? "amber" : "emerald"}>
                {config.reload === "restart" ? "需重启/重新部署生效" : "保存后即时生效"}
              </InfoBadge>
            </div>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">上游地址（https）
              <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={configForm.upstreamBaseUrl} onChange={(event) => setConfigForm((prev) => ({ ...prev, upstreamBaseUrl: event.target.value }))} disabled={!isSuperAdmin} placeholder="https://upstream.example.com" />
            </label>
            <label className="text-xs font-semibold text-slate-600">请求超时（毫秒）
              <input type="number" min={1000} max={60000} className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={configForm.requestTimeoutMs} onChange={(event) => setConfigForm((prev) => ({ ...prev, requestTimeoutMs: Number(event.target.value) }))} disabled={!isSuperAdmin} />
            </label>
            <label className="text-xs font-semibold text-slate-600 sm:col-span-2">允许主机清单（每行一个）
              <textarea className="mt-1 block min-h-24 w-full rounded-2xl border border-slate-200 px-3 py-2 text-sm" value={configForm.allowedHosts} onChange={(event) => setConfigForm((prev) => ({ ...prev, allowedHosts: event.target.value }))} disabled={!isSuperAdmin} />
            </label>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={configForm.enabled} onChange={(event) => setConfigForm((prev) => ({ ...prev, enabled: event.target.checked }))} disabled={!isSuperAdmin} />
            启用该上游（关闭后所有任务接口立即拒绝）
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void handleSaveConfig()} disabled={busy || !isSuperAdmin} className="min-h-11 rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? "保存中…" : "保存配置"}
            </button>
            <button type="button" onClick={() => void handleResetConfig()} disabled={busy || !isSuperAdmin} className="min-h-11 rounded-2xl border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 hover:border-rose-300 hover:bg-rose-100 disabled:opacity-50">
              恢复默认
            </button>
          </div>
          {!isSuperAdmin && <p className="mt-2 text-xs text-slate-500">来源/覆盖/热更分类对管理员只读；保存与恢复默认仅超级管理员可操作。</p>}
        </InfoPanel>
      )}

      {tab === "compliance" && (
        <div className="space-y-4">
          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">法律保全</h3>
            <p className="mt-1 text-xs text-slate-500">
              登记后该账号的物理清理会被跳过，并把当时的任务归属与脱敏溯源快照留存（不带 TTL）。
              案件编号与法律依据必填：没有这两项就无法说明为什么保留了这些数据。
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-600">账号（userId）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={holdForm.userId} onChange={(event) => setHoldForm((prev) => ({ ...prev, userId: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
              <label className="text-xs font-semibold text-slate-600">案件编号
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={holdForm.caseRef} onChange={(event) => setHoldForm((prev) => ({ ...prev, caseRef: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
              <label className="text-xs font-semibold text-slate-600">法律依据（文书编号 / 用户授权）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={holdForm.legalBasis} onChange={(event) => setHoldForm((prev) => ({ ...prev, legalBasis: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
              <label className="text-xs font-semibold text-slate-600">备注（可选）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={holdForm.reason} onChange={(event) => setHoldForm((prev) => ({ ...prev, reason: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
            </div>
            <button type="button" onClick={() => void handleCreateHold()} disabled={busy || !isSuperAdmin} className="mt-3 min-h-11 rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">
              登记保全并快照
            </button>
            {holds.length === 0
              ? <p className="mt-3 text-sm text-slate-500">无数据。</p>
              : (
                <ul className="mt-3 space-y-2">
                  {holds.map((hold) => (
                    <li key={hold.holdId} className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">{hold.caseRef}</span>
                        <InfoBadge tone={hold.releasedAt ? "slate" : "amber"}>{hold.releasedAt ? "已解除" : "保全中"}</InfoBadge>
                      </div>
                      <div className="mt-1">账号 {hold.userId} · 快照 {hold.taskAccessCount} 条归属 / {hold.usageLogCount} 条溯源{hold.truncated ? "（已截断）" : ""}</div>
                      <div className="mt-0.5 text-slate-400">依据 {hold.legalBasis} · 经办 {hold.issuedByUsername} · {formatTime(hold.issuedAt)}{hold.purgeAfter ? ` · 回收于 ${formatTime(hold.purgeAfter)}` : ""}</div>
                      {isSuperAdmin && !hold.releasedAt && (
                        <button type="button" onClick={() => void handleReleaseHold(hold)} className="mt-2 min-h-9 rounded-2xl border border-slate-200 px-3 text-rose-700 hover:border-rose-200 hover:bg-rose-50">解除保全</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
          </InfoPanel>

          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">内容级取证审批</h3>
            <p className="mt-1 text-xs text-slate-500">
              默认不留存账号内容。只有在这里开启了个案审批（含法律依据与有效期）后，该账号之后的提交才会被加密留存，最长 30 天，到期自动删除。
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-600">账号（userId）
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={approvalForm.userId} onChange={(event) => setApprovalForm((prev) => ({ ...prev, userId: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
              <label className="text-xs font-semibold text-slate-600">案件编号
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={approvalForm.caseRef} onChange={(event) => setApprovalForm((prev) => ({ ...prev, caseRef: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
              <label className="text-xs font-semibold text-slate-600">法律依据
                <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={approvalForm.legalBasis} onChange={(event) => setApprovalForm((prev) => ({ ...prev, legalBasis: event.target.value }))} disabled={!isSuperAdmin} />
              </label>
              <label className="text-xs font-semibold text-slate-600">有效期（天，上限 30）
                <input type="number" min={1} max={30} className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={approvalForm.validDays} onChange={(event) => setApprovalForm((prev) => ({ ...prev, validDays: Number(event.target.value) }))} disabled={!isSuperAdmin} />
              </label>
            </div>
            <button type="button" onClick={() => void handleCreateApproval()} disabled={busy || !isSuperAdmin} className="mt-3 min-h-11 rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">开启审批</button>
            {approvals.length > 0 && (
              <ul className="mt-3 space-y-2">
                {approvals.map((approval) => (
                  <li key={approval.approvalId} className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">{approval.caseRef}</span>
                      <InfoBadge tone={approval.revokedAt ? "slate" : "emerald"}>{approval.revokedAt ? "已撤销" : "生效中"}</InfoBadge>
                    </div>
                    <div className="mt-1">账号 {approval.userId} · 依据 {approval.legalBasis} · 到期 {formatTime(approval.expiresAt)}</div>
                    <div className="mt-0.5 text-slate-400">审批 {approval.approvedByUsername} · {formatTime(approval.approvedAt)}</div>
                    {isSuperAdmin && !approval.revokedAt && (
                      <button type="button" onClick={() => void handleRevokeApproval(approval)} className="mt-2 min-h-9 rounded-2xl border border-slate-200 px-3 text-rose-700 hover:border-rose-200 hover:bg-rose-50">撤销</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </InfoPanel>

          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">取证记录（只有元数据）</h3>
            <p className="mt-1 text-xs text-slate-500">读取内容需填写与记录一致的条件编号；每一次读取都会写审计（谁、凭哪个案件、读了哪条）。</p>
            <label className="mt-3 block text-xs font-semibold text-slate-600">本次读取引用的案件编号
              <input className="mt-1 block min-h-11 w-full rounded-2xl border border-slate-200 px-3 text-sm" value={readCaseRef} onChange={(event) => setReadCaseRef(event.target.value)} placeholder="必须与记录一致" />
            </label>
            {evidence.length === 0
              ? <p className="mt-3 text-sm text-slate-500">无数据（默认就不会有）。</p>
              : (
                <ul className="mt-3 space-y-2">
                  {evidence.map((record) => (
                    <li key={record.evidenceId} className="rounded-2xl border border-slate-200 bg-white/80 px-3 py-2 text-xs text-slate-600">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-slate-800">{record.evidenceId}</span>
                        <InfoBadge tone="amber">到期 {formatTime(record.expiresAt)}</InfoBadge>
                      </div>
                      <div className="mt-1">账号 {record.userId} · 案件 {record.caseRef} · {record.accountCount} 个账号 · {record.byteSize} 字节</div>
                      <div className="mt-0.5 text-slate-400">留取 {formatTime(record.capturedAt)} · 已读取 {record.accessCount} 次{record.lastAccessedAt ? ` · 最近 ${formatTime(record.lastAccessedAt)}` : ""}</div>
                      {isSuperAdmin && (
                        <button type="button" onClick={() => void handleReadEvidence(record)} className="mt-2 min-h-9 rounded-2xl border border-slate-200 px-3 text-slate-700 hover:border-slate-300">读取内容</button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            {readResult && (
              <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900">内容（案件 {readResult.meta.caseRef}）— 本次读取已进审计</h4>
                  <button type="button" onClick={() => setReadResult(null)} className="text-xs text-slate-500 underline-offset-2 hover:underline">关闭并清屏</button>
                </div>
                <pre className="mt-2 max-h-64 overflow-auto rounded-2xl border border-amber-200 bg-white p-3 text-[11px] leading-5 text-slate-700">{readResult.accountsText}</pre>
              </div>
            )}
          </InfoPanel>

          <InfoPanel>
            <h3 className="text-sm font-semibold text-slate-900">主密钥轮换</h3>
            <p className="mt-1 text-xs text-slate-500">
              轮换主密钥后，旧密文靠 <code>AES_KEY_PREV</code> 只能“只解不写”。这里把 Pixel 的两处密文
              （上游卡密、取证内容）重加密为当前主密钥；全量迁完后才能真正退役上一代密钥。
              本操作需超级管理员 + 有效安全会话。
            </p>
            {rotation ? (
              <div className="mt-3 space-y-2 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <InfoBadge tone={rotation.master.previousConfigured ? "amber" : "slate"}>
                    当前主密钥 {rotation.master.origin} · 指纹 {rotation.master.fingerprint}
                  </InfoBadge>
                  {rotation.master.previousConfigured && (
                    <InfoBadge tone="slate">上一代指纹 {rotation.master.previousFingerprint}</InfoBadge>
                  )}
                </div>
                <div>上游卡密：共 {rotation.mappings.total} 条（本次扫描 {rotation.mappings.scanned}）· 已是当前密钥 {rotation.mappings.encryptedWithCurrentKey} · 待重加密 {rotation.mappings.needsReencrypt} · 无法解密 {rotation.mappings.undecryptable}</div>
                <div>取证内容：共 {rotation.evidence.total} 条（本次扫描 {rotation.evidence.scanned}）· 已是当前密钥 {rotation.evidence.encryptedWithCurrentKey} · 待重加密 {rotation.evidence.needsReencrypt} · 无法解密 {rotation.evidence.undecryptable}</div>
                {(rotation.mappings.scanned < rotation.mappings.total || rotation.evidence.scanned < rotation.evidence.total) && (
                  <div className="text-amber-700">还有密文没扫到（单次上限 1000 条/集合），请反复执行重加密后再看退役判据。</div>
                )}
                <div className={rotation.retirePreviousKey.canRetire ? "text-emerald-700" : "text-amber-700"}>
                  退役上一代密钥：{rotation.retirePreviousKey.canRetire ? "可以" : "不可以"} —— {rotation.retirePreviousKey.reason}
                </div>
              </div>
            ) : <p className="mt-2 text-sm text-slate-500">无数据。</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => void handleReencrypt(false)} disabled={busy || !isSuperAdmin} className="min-h-11 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">仅扫描（不写）</button>
              <button type="button" onClick={() => void handleReencrypt(true)} disabled={busy || !isSuperAdmin} className="min-h-11 rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-50">执行重加密</button>
            </div>
            {reencryptResult && <p role="status" className="mt-2 text-xs text-slate-600">{reencryptResult}</p>}
          </InfoPanel>
        </div>
      )}

      {created && (
        <div className="fixed inset-0 z-[10050] grid place-items-center bg-slate-950/30 p-4 backdrop-blur-sm" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="pixel-cdk-created-title" className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <h2 id="pixel-cdk-created-title" className="text-lg font-semibold text-slate-900">分发卡密（只显示这一次）</h2>
            <p className="mt-2 text-sm text-slate-600">请立刻复制并发给用户；关闭本窗口后无法再次查看。</p>
            <p className="mt-3 break-all rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-800">{created.distributionCdk}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => void copyCreated()} className="min-h-11 rounded-2xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700">
                <FaCopy className="mr-2 inline" />复制
              </button>
              <button type="button" onClick={() => setCreated(null)} className="min-h-11 rounded-2xl bg-slate-900 px-4 text-sm font-semibold text-white">我已保存，关闭</button>
            </div>
          </section>
        </div>
      )}
    </InfoQueryShell>
  );
};

export default PixelAdminPanel;
