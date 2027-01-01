import { mongoose } from "../infra/mongoService";
import logger from "../../utils/logger";
import { ChatProviderModel, type ChatProviderDoc } from "./models";
import { buildChatFailureDiagnostics } from "./diagnostics";
import {
  countContentImages,
  normalizeWire,
  validateContentParts,
  type WireChatContent,
  type WireChatMessage,
} from "./wire";
import { buildTryList, providerKey, type ProviderRequirement, type ResolvedProvider } from "./selection";
import { invokeWithFailover } from "./invoke";
import type { StructuredSpec } from "./structured";
import {
  runStructuredExtraction,
  runStructuredQuorum,
  type StructuredExtractionOutcome,
  type StructuredQuorumOutcome,
} from "./structuredRunner";
import {
  normalizeBaseUrl,
  type ChatOnceResult,
  type ProviderDescriptor,
} from "./typesAndHelpers";

export interface ProviderCacheState {
  providersCache: ChatProviderDoc[];
  providersLoadedAt: number;
  readonly PROVIDERS_TTL_MS: number;
}

export async function loadProvidersFromDb(state: ProviderCacheState): Promise<ChatProviderDoc[]> {
  try {
    if (mongoose.connection.readyState !== 1) return [];
    const docs: ChatProviderDoc[] = await ChatProviderModel.find({ enabled: { $ne: false } }).lean();
    const normalized = (docs || [])
      .map((d) => ({
        baseUrl: normalizeBaseUrl((d as any).baseUrl),
        apiKey: String((d as any).apiKey || ""),
        model: String((d as any).model || ""),
        wire: normalizeWire((d as any).wire),
        vision: (d as any).vision === true,
        enabled: (d as any).enabled !== false,
        weight: Number((d as any).weight || 1),
        group: String((d as any).group || ""),
        updatedAt: (d as any).updatedAt,
      }))
      .filter((p) => p.baseUrl && p.apiKey && p.model);
    state.providersCache = normalized;
    state.providersLoadedAt = Date.now();
    return state.providersCache;
  } catch (e) {
    logger.error("加载聊天提供者配置失败", e);
    return [];
  }
}

export async function getProvidersFreshFromCache(state: ProviderCacheState): Promise<ChatProviderDoc[]> {
  const now = Date.now();
  if (!state.providersLoadedAt || now - state.providersLoadedAt > state.PROVIDERS_TTL_MS) {
    await loadProvidersFromDb(state);
  }
  return state.providersCache;
}

/** 环境变量兼底 provider(与既有行为同口径:CHAT_BASE_URL + CHAT_API_KEY 都在才算配置)。 */
export function envProviderCandidate(): ChatProviderDoc | null {
  const envBase = normalizeBaseUrl(process.env.CHAT_BASE_URL || "");
  const envKey = process.env.CHAT_API_KEY || "";
  const envModel = process.env.CHAT_MODEL || "gpt-oss-120b";
  if (!envBase || !envKey) return null;
  // 环境变量兼底默认**不算**能识图:CHAT_VISION=1 才抬那个位,免得把图送给一个纯文本模型。
  return {
    baseUrl: envBase,
    apiKey: envKey,
    model: envModel,
    wire: normalizeWire(process.env.CHAT_WIRE),
    vision: process.env.CHAT_VISION === "1",
  };
}

export function buildProviderTryListFromCache(
  state: ProviderCacheState,
  envFallbackFirst = false,
  requirement: ProviderRequirement = {},
): ResolvedProvider[] {
  // X3-01:过滤 + weight 展开 + 洗牌全部交给 `selection.ts`(可注入随机、可单测)。
  return buildTryList({
    pool: state.providersCache,
    envProvider: envProviderCandidate(),
    envFirst: envFallbackFirst,
    requirement,
    random: Math.random,
  });
}

/** 当前可用的 provider 概览(无凭据),给管理端/评测报告用。 */
export function describeProviderCandidates(providers: ResolvedProvider[]): ProviderDescriptor[] {
  return providers.map((provider) => {
    let host = provider.baseUrl;
    try {
      host = new URL(provider.baseUrl).host;
    } catch {
      host = provider.baseUrl.replace(/^[a-z]+:\/\//i, "").replace(/\/.*$/, "");
    }
    return {
      key: providerKey(provider),
      model: provider.model,
      host,
      wire: provider.wire,
      vision: provider.vision,
      source: provider.source,
    };
  });
}

/**
 * X3-03:一次性、不写会话历史的上游调用。内部服务(抽取/审查/评测)走这里。
 *
 * 与 `sendMessage()` 的差别是有意的:没有客服 system、没有历史回灌、没有 SSE。
 * 一次性判定读到上一轮内容就是 `conversations.ts` 里记着的“跳样本串味”问题。
 */
export async function executeChatOnce(
  input: {
    system: string;
    messages: WireChatMessage[];
    requirement?: ProviderRequirement;
    responseFormat?: "json";
    maxTokens?: number;
    timeoutMs?: number;
  },
  getProvidersFresh: () => Promise<ChatProviderDoc[]>,
  buildProviderTryList: (envFallbackFirst?: boolean, requirement?: ProviderRequirement) => ResolvedProvider[],
): Promise<ChatOnceResult> {
  const images = (input.messages || []).reduce((sum, message) => sum + countContentImages(message?.content), 0);
  if (images > 0) {
    const issues = input.messages.flatMap((message) => validateContentParts(message?.content));
    if (issues.length) {
      return {
        ok: false,
        reason: "content_rejected",
        issues,
        diagnostics: buildChatFailureDiagnostics("content_rejected", []),
      };
    }
  }

  await getProvidersFresh();
  const providers = buildProviderTryList(false, input.requirement || {});
  if (!providers.length) {
    return {
      ok: false,
      reason: "no_provider_configured",
      diagnostics: buildChatFailureDiagnostics("no_provider_configured", []),
    };
  }
  // X1-06 fail-closed:没有能看图的就**不查上游**,而不是剔掉图再问 —— 后者会得到
  // 一个“看过图”的假答案,比失败更难发现。
  if (images > 0 && !providers.some((provider) => provider.vision)) {
    return {
      ok: false,
      reason: "vision_unavailable",
      diagnostics: buildChatFailureDiagnostics("vision_unavailable", []),
    };
  }

  const { outcome, attempts } = await invokeWithFailover({
    providers,
    request: {
      system: String(input.system || ""),
      messages: input.messages,
      ...(input.responseFormat === "json" ? { responseFormat: "json" as const } : {}),
      ...(Number.isFinite(Number(input.maxTokens)) ? { maxTokens: Math.trunc(Number(input.maxTokens)) } : {}),
    },
    ...(Number.isFinite(Number(input.timeoutMs)) ? { timeoutMs: Number(input.timeoutMs) } : {}),
  });
  if (outcome?.ok) return { ok: true, text: outcome.text, provider: outcome.provider };
  return {
    ok: false,
    reason: "all_providers_failed",
    diagnostics: buildChatFailureDiagnostics("all_providers_failed", attempts),
  };
}

/**
 * X2-08:结构化抽取(可含一次修复轮)。失败返回 `ok:false` + 稳定 code,
 * 绝不编一个默认对象回去(G-06)。
 */
export async function executeExtractStructured(
  input: {
    spec: StructuredSpec;
    user: WireChatContent;
    system?: string;
    requirement?: ProviderRequirement;
    maxRepairTurns?: number;
  },
  chatOnce: (req: {
    system: string;
    messages: WireChatMessage[];
    requirement?: ProviderRequirement;
    responseFormat?: "json";
  }) => Promise<ChatOnceResult>,
): Promise<StructuredExtractionOutcome> {
  return runStructuredExtraction({
    spec: input.spec,
    user: input.user,
    ...(typeof input.system === "string" && input.system.trim() ? { system: input.system } : {}),
    ...(Number.isFinite(Number(input.maxRepairTurns)) ? { maxRepairTurns: Number(input.maxRepairTurns) } : {}),
    invoke: async (turn) => {
      const result = await chatOnce({
        system: turn.system,
        messages: turn.messages,
        responseFormat: turn.responseFormat,
        ...(input.requirement ? { requirement: input.requirement } : {}),
      });
      if (!result.ok) throw new Error(`chat_once_failed:${result.reason}`);
      return result.text;
    },
  });
}

/**
 * X3-07:多票表决。每一票用 `exclude` 排掉用过的 provider,尽量拿到真正不同的模型;
 * 池子不够时就复用(结果里 `distinctProviders:false` 会诚实告知,别让“3 票”骗人)。
 */
export async function executeExtractStructuredQuorum(
  input: {
    spec: StructuredSpec;
    user: WireChatContent;
    system?: string;
    votes?: number;
    minVotes?: number;
    threshold?: number;
    requirement?: ProviderRequirement;
  },
  chatOnce: (req: {
    system: string;
    messages: WireChatMessage[];
    requirement?: ProviderRequirement;
    responseFormat?: "json";
  }) => Promise<ChatOnceResult>,
): Promise<StructuredQuorumOutcome & { distinctProviders: boolean }> {
  const usedKeys: string[] = [];
  const outcome = await runStructuredQuorum({
    spec: input.spec,
    user: input.user,
    ...(typeof input.system === "string" && input.system.trim() ? { system: input.system } : {}),
    ...(Number.isFinite(Number(input.votes)) ? { votes: Number(input.votes) } : {}),
    ...(Number.isFinite(Number(input.minVotes)) ? { minVotes: Number(input.minVotes) } : {}),
    ...(Number.isFinite(Number(input.threshold)) ? { threshold: Number(input.threshold) } : {}),
    invoke: async (turn) => {
      const requirement: ProviderRequirement = {
        ...(input.requirement || {}),
        exclude: [...usedKeys],
      };
      const result = await chatOnce({
        system: turn.system,
        messages: turn.messages,
        responseFormat: turn.responseFormat,
        requirement,
      });
      if (!result.ok) throw new Error(`chat_once_failed:${result.reason}`);
      usedKeys.push(providerKey(result.provider));
      return result.text;
    },
  });
  return { ...outcome, distinctProviders: new Set(usedKeys).size >= Math.max(1, outcome.votes.succeeded) };
}
