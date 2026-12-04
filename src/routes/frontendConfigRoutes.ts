import { Router } from "express";
import { statusLimiter } from "../middleware/routeLimiters";
import { optionalAuthenticateToken } from "../middleware/optionalAuthenticateToken";
import { DiagnosticsController } from "../controllers/diagnosticsController";

const router = Router();

// 可选认证只为品牌判定服务（管理员看「数理天工」、其余看 Synapse），
// 端点本身仍对匿名开放；解析失败时照旧按匿名品牌返回。
router.get("/", statusLimiter, optionalAuthenticateToken, DiagnosticsController.getFrontendConfig);

export default router;
