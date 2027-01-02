import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Express } from "express";
import { compileTimeConfig, config, startupConfig } from "../config/config";
import { runStartupDiagnostics } from "../config/startupDiagnostics";
import { startApiKeyBillingReconciliation } from "../services/apiKey/apiKeyBillingService";
import { startGeoGebraJobRunner, stopGeoGebraJobRunner } from "../geogebra/jobService";
import { startMobileTokenIpRetention } from "../services/auth/mobileTokenIpRetentionService";
import { connectMongo } from "../services/infra/mongoService";
import { runSchemaMigrations } from "../services/migrations/migrationRunner";
import { SCHEMA_MIGRATIONS } from "../services/migrations/rc47UserDataPartialUniqueIndexes";
import { schedulerService } from "../services/infra/schedulerService";
import { startLegalHoldAwareCleanup, stopLegalHoldAwareCleanup } from "../services/legal/legalHoldCleanupService";
import { serviceRegistry } from "../services/infra/serviceRegistry";
import { installShutdownHandlers, registerShutdownStep } from "../services/infra/shutdown";
import { wsService } from "../services/ws/wsService";
import logger from "../utils/logger";
import { UserStorage } from "../utils/userStorage";
import { assertMongoUserStorageMode } from "../utils/userStorageMode";

export interface EmailServiceStatus {
  available: boolean;
  error?: string;
}

const ensureDirectories = async () => {
  const dirs = ["logs", "finish", "data"];
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      await mkdir(dir, { recursive: true });
    }
  }
};

const checkStartupFilePermissions = async () => {
  try {
    let checkFilePermissions;
    const possiblePaths = [
      "../scripts/check-file-permissions.js",
      "../../scripts/check-file-permissions.js",
      "./scripts/check-file-permissions.js",
      path.join(process.cwd(), "scripts", "check-file-permissions.js"),
    ];

    for (const scriptPath of possiblePaths) {
      try {
        const scriptModule = require(scriptPath);
        checkFilePermissions = scriptModule.checkFilePermissions;
        if (checkFilePermissions) {
          logger.info(`[启动] 找到文件权限检查脚本: ${scriptPath}`);
          break;
        }
      } catch (_error) {
        // continue search
      }
    }

    if (checkFilePermissions) {
      await Promise.resolve(checkFilePermissions());
    } else {
      logger.warn("[启动] 未找到文件权限检查脚本，跳过检查");
    }
  } catch (error) {
    logger.warn("[启动] 文件权限检查失败，继续启动", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

const initializeStorage = async () => {
  logger.info("[启动] 初始化 MongoDB 存储...");
  try {
    await connectMongo();
    logger.info("[启动] MongoDB 连接成功");

    // RC-47：启动期自动迁移。已落库标记的迁移会在读一次标记后直接跳过，
    // 不反复检查、不反复执行；未达标/半迁移/不安全状态才进入状态判定。
    // 失败**不阻断启动**（多数失败需人工介入，全站不可用比特性缺失严重），
    // 结果由 /health 与日志暴露。
    try {
      const migrationResults = await runSchemaMigrations({ migrations: SCHEMA_MIGRATIONS });
      const actionable = migrationResults.filter(
        (result) => result.outcome !== "already-marked" && result.outcome !== "skipped",
      );
      if (actionable.length > 0) {
        logger.warn("[启动] 迁移存在需关注的结果", {
          results: actionable.map((result) => `${result.id}:${result.outcome}:${result.state}`),
        });
      }
    } catch (migrationError) {
      logger.error("[启动] 迁移流程异常（服务继续启动）", {
        error: migrationError instanceof Error ? migrationError.message : String(migrationError),
      });
    }

    const initResult = await UserStorage.initializeDatabase();
    if (initResult.initialized) {
      logger.info(`[启动] ${initResult.message}`);
    } else {
      throw new Error(initResult.message);
    }
  } catch (error) {
    logger.error("[启动] MongoDB 初始化失败", {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};

const configureEmailServices = () => {
  const registry = serviceRegistry;

  if (!startupConfig.email.resendApiKey) {
    registry.register("emailEnabled", false);
    registry.register("emailStatus", { available: false, error: "未配置 RESEND_API_KEY" } satisfies EmailServiceStatus);
    registry.register("outemailStatus", { available: false, error: "未配置 RESEND_API_KEY" } satisfies EmailServiceStatus);
    console.warn("[邮件服务] 未检测到 RESEND_API_KEY，邮件发送功能已禁用");
    return;
  }

  registry.register("emailEnabled", true);

  void (async () => {
    try {
      require("../services/email/emailService");
      registry.register("emailStatus", { available: true } satisfies EmailServiceStatus);
      logger.info("[邮件服务] 配置检查完成：已启用");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "未知错误";
      registry.register("emailStatus", { available: false, error: errorMessage } satisfies EmailServiceStatus);
      logger.warn("[邮件服务] 配置检查失败：", errorMessage);
    }
  })();

  void (async () => {
    try {
      if (!startupConfig.email.outemail.enabled) {
        registry.register("outemailStatus", { available: false, error: "对外邮件服务未启用" } satisfies EmailServiceStatus);
        logger.warn("[对外邮件服务] 服务未启用");
        return;
      }
      if (!startupConfig.email.outemail.domain) {
        registry.register("outemailStatus", { available: false, error: "对外邮件服务未配置域名" } satisfies EmailServiceStatus);
        logger.warn("[对外邮件服务] 未配置域名");
        return;
      }
      const key = startupConfig.email.outemail.apiKey;
      if (!key || !/^re_\w{8,}/.test(key)) {
        registry.register("outemailStatus", { available: false, error: "未配置有效的对外邮件API密钥（re_ 开头）" } satisfies EmailServiceStatus);
        logger.warn("[对外邮件服务] 未配置有效API密钥");
        return;
      }
      registry.register("outemailStatus", { available: true } satisfies EmailServiceStatus);
      logger.info("[对外邮件服务] 配置检查完成：已启用");
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "未知错误";
      registry.register("outemailStatus", { available: false, error: errorMessage } satisfies EmailServiceStatus);
      logger.warn("[对外邮件服务] 配置检查失败：", errorMessage);
    }
  })();
};

export async function startServer(app: Express): Promise<void> {
  assertMongoUserStorageMode();
  configureEmailServices();
  await ensureDirectories();

  try {
    const diagnostics = await runStartupDiagnostics(compileTimeConfig);
    logger.info("[Config] 启动配置诊断完成", diagnostics);
  } catch (error) {
    logger.warn("[Config] 启动配置诊断失败，继续启动", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  await checkStartupFilePermissions();
  await initializeStorage();
  // Never log the generation code value — only whether shared/anonymous TTS gate is configured.
  logger.info("[Config] TTS generation code gate", {
    configured: Boolean(config.generationCodeConfigured),
  });
  UserStorage.initializeMongoListener();
  void import("../services/audit/auditLogService")
    .then(({ replayAuditFallbackFile }) => replayAuditFallbackFile())
    .then((result) => {
      if (result.replayed > 0 || result.remaining > 0) {
        logger.info("[启动] 审计兜底文件启动重放完成", result);
      }
    })
    .catch((error) => {
      logger.warn("[启动] 审计兜底文件重放失败，继续启动", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  startApiKeyBillingReconciliation();
  // P5-③：被顶替代次上的来源 IP 到期清理（幂等，Mongo 未就绪时自行跳过）。
  try {
    startMobileTokenIpRetention();
  } catch (error) {
    logger.warn("[启动] 被顶代替换令牌 IP 清理任务启动失败，继续启动", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  try {
    schedulerService.start();
    logger.info("[启动] 定时任务服务已启动");
  } catch (error) {
    logger.warn("[启动] 定时任务服务启动失败，继续启动", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // RC-22 / 裁决三：关键集合去掉物理 TTL 后，改由应用层清理；清理前必须校验
  // legal_holds，库不可用时整轮 fail-closed（不删任何一条）。
  try {
    startLegalHoldAwareCleanup();
    registerShutdownStep("legal-hold-cleanup", async () => {
      stopLegalHoldAwareCleanup();
    });
  } catch (error) {
    logger.warn("[启动] 法律保留感知清理任务启动失败，继续启动", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  // GeoGebra 异步任务（AI 生成/解读与导出打包）靠租约领取，单进程跑一个 runner 即可。
  // 启动失败不影响主服务：任务会留在 queued，重启后再被领取。
  try {
    startGeoGebraJobRunner();
    registerShutdownStep("geogebra-job-runner", () => {
      stopGeoGebraJobRunner();
      return Promise.resolve();
    });
  } catch (error) {
    logger.warn("[启动] GeoGebra 任务 runner 启动失败，继续启动", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const port = Number(config.port);
  const server = app.listen(port, "::", () => {
    wsService.init(server);

    logger.info(`服务器运行在 http://[::]:${port} (IPv4/IPv6 双栈)`);
    logger.info(`生成音频目录: ${path.join(__dirname, "../finish")}`);
  });

  // G1-22: 监听启动失败（端口占用等）走明确日志 + 退出，而不是未处理 error 事件崩溃。
  server.on("error", (error: NodeJS.ErrnoException) => {
    logger.error("[启动] HTTP 服务器监听失败", {
      error: error?.message || String(error),
      code: error?.code,
    });
    process.exit(1);
  });

  // G1-22: 接入 G5 的统一优雅关闭编排（installShutdownHandlers 幂等，ip.ts /
  // auditLogService.ts / tamperService.ts 已在模块加载期调用过）。注册 HTTP server
  // 与 WebSocket 的关闭步骤，SIGTERM/SIGINT 时先关连接再退出，8s 总宽限兜底。
  registerShutdownStep(
    "http-server-close",
    () =>
      new Promise<void>((resolve) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
        // 空闲 keep-alive 连接会让 server.close 等待，由 shutdown 模块的 8s 总宽限兜底强制退出。
      }),
  );
  registerShutdownStep("ws-service-close", () => {
    try {
      wsService.close();
    } catch (error) {
      logger.warn("[Shutdown] wsService.close 失败", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  installShutdownHandlers();
}
