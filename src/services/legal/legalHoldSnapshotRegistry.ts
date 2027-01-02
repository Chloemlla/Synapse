import type { LegalHoldScope } from "../../models/legalHoldModel";
import logger from "../../utils/logger";

/**
 * 通用 Legal Hold 快照插件注册表（Phase 3）。
 *
 * 目的：把 Pixel 的「登记 hold 时就地快照有 TTL 的遥测/归属数据、解除 hold 时设置回收期」
 * 抽象成统一扩展点，后续任何带物理 TTL 的子系统都可以注册 provider 接入同一条法律保留流程。
 */

export interface LegalHoldSnapshotContext {
  holdId: string;
  scope: LegalHoldScope;
  value: string;
  caseRef: string;
  reason: string;
  actorUsername: string;
  actorId?: string;
}

export interface LegalHoldSnapshotResult {
  providerId: string;
  captured: boolean;
  count: number;
  truncated?: boolean;
  detail?: Record<string, unknown>;
  error?: string;
}

export interface LegalHoldSnapshotProvider {
  id: string;
  label: string;
  scopes: readonly LegalHoldScope[];
  captureSnapshot: (context: LegalHoldSnapshotContext) => Promise<Omit<LegalHoldSnapshotResult, "providerId">>;
  releaseSnapshot?: (context: LegalHoldSnapshotContext) => Promise<Omit<LegalHoldSnapshotResult, "providerId">>;
}

const providers = new Map<string, LegalHoldSnapshotProvider>();

export function registerLegalHoldSnapshotProvider(provider: LegalHoldSnapshotProvider): void {
  providers.set(provider.id, provider);
}

export function listLegalHoldSnapshotProviders(): Array<{
  id: string;
  label: string;
  scopes: readonly LegalHoldScope[];
}> {
  return Array.from(providers.values()).map((provider) => ({
    id: provider.id,
    label: provider.label,
    scopes: provider.scopes,
  }));
}

export async function captureSnapshotsForHold(
  context: LegalHoldSnapshotContext,
): Promise<LegalHoldSnapshotResult[]> {
  const results: LegalHoldSnapshotResult[] = [];
  for (const provider of providers.values()) {
    if (!provider.scopes.includes(context.scope)) continue;
    try {
      const outcome = await provider.captureSnapshot(context);
      results.push({ providerId: provider.id, ...outcome });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("[LegalHoldSnapshot] 插件快照失败", {
        providerId: provider.id,
        caseRef: context.caseRef,
        scope: context.scope,
        error: message,
      });
      results.push({ providerId: provider.id, captured: false, count: 0, error: message });
    }
  }
  return results;
}

export async function releaseSnapshotsForHold(
  context: LegalHoldSnapshotContext,
): Promise<LegalHoldSnapshotResult[]> {
  const results: LegalHoldSnapshotResult[] = [];
  for (const provider of providers.values()) {
    if (!provider.releaseSnapshot || !provider.scopes.includes(context.scope)) continue;
    try {
      const outcome = await provider.releaseSnapshot(context);
      results.push({ providerId: provider.id, ...outcome });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error("[LegalHoldSnapshot] 插件解除快照失败", {
        providerId: provider.id,
        caseRef: context.caseRef,
        scope: context.scope,
        error: message,
      });
      results.push({ providerId: provider.id, captured: false, count: 0, error: message });
    }
  }
  return results;
}
