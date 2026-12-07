import { api } from "./api";

export type BilibiliVaultSummary = {
  hasVault: boolean;
  biliUidMasked: string;
  cookieCount: number;
  cookiesExpireAt: string | null;
  lastUploadAt: string | null;
  lastUploadDeviceId: string | null;
  status: "empty" | "destroyed" | "active" | "expired";
};

export type BilibiliSyncDevice = {
  deviceId: string;
  deviceLabel: string;
  ipMasked: string;
  userAgent: string;
  status: "active" | "revoked";
  lastHeartbeatAt: string | null;
  lastFetchAt: string | null;
  fetchCount: number;
  revokedAt: string | null;
  createdAt: string;
};

type Envelope<T> = { success: boolean; data: T };

function data<T>(response: { data: Envelope<T> }): T {
  if (!response.data?.success) throw new Error("请求暂时无法完成，请稍后重试。");
  return response.data.data;
}

export async function getBilibiliVaultStatus(): Promise<BilibiliVaultSummary> {
  return data(await api.get<Envelope<BilibiliVaultSummary>>("/api/bilibili-cookie-sync/status"));
}

/** 网页端上传：接受扩展的 Cookie 数组，或用户粘贴的 JSON / Cookie 头文本。 */
export async function uploadBilibiliVault(payload: unknown): Promise<BilibiliVaultSummary> {
  return data(await api.post<Envelope<BilibiliVaultSummary>>("/api/bilibili-cookie-sync/upload", { payload }, { timeout: 20_000 }));
}

export async function destroyBilibiliVault(): Promise<{ deleted: boolean }> {
  return data(await api.delete<Envelope<{ deleted: boolean }>>("/api/bilibili-cookie-sync/vault"));
}

export async function listBilibiliSyncDevices(): Promise<BilibiliSyncDevice[]> {
  return data(await api.get<Envelope<{ devices: BilibiliSyncDevice[] }>>("/api/bilibili-cookie-sync/devices")).devices;
}

export async function revokeBilibiliSyncDevice(deviceId: string): Promise<{ deviceId: string; tokenRevoked: boolean }> {
  return data(await api.post<Envelope<{ deviceId: string; tokenRevoked: boolean }>>(
    `/api/bilibili-cookie-sync/devices/${encodeURIComponent(deviceId)}/revoke`,
  ));
}

export const bilibiliExtensionDownloadUrl = "/api/bilibili-cookie-sync/extension/download";

/** 管理端（/admin/bilibili-data 页签）：脱敏设备统计。 */
export type BilibiliCookieSyncStats = {
  totalDevices: number;
  activeDevices: number;
  revokedDevices: number;
  suspiciousDevices: Array<{
    userId: string;
    deviceId: string;
    deviceLabel: string;
    ipMasked: string;
    fetchCount: number;
    lastFetchAt: string | null;
  }>;
};

export async function getBilibiliCookieSyncStats(): Promise<BilibiliCookieSyncStats> {
  return data(await api.get<Envelope<BilibiliCookieSyncStats>>("/api/admin/bilibili-cookie-sync/devices"));
}
