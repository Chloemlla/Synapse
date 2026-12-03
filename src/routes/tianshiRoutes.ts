import express from "express";
import { authenticateToken } from "../middleware/authenticateToken";
import { optionalAuthenticateToken } from "../middleware/optionalAuthenticateToken";
import { requireFeatureConsent } from "../middleware/featureConsent";
import { tianshiAnswerLimiter, tianshiAskLimiter, tianshiLimiter } from "../middleware/routeLimiters";
import { tianshiController } from "../tianshi/http/tianshiController";

const router = express.Router();

/**
 * 「天时」中国时间文化测评。
 *
 * 匿名可玩是产品前提（3 分钟快测就能拿到误概念画像），所以组卷/判分/黄历/知识卡/
 * 年历/日历订阅全部免登录；只有**要花上游额度**的 AI 追问与**跨设备累计**的掌握度要求登录。
 * 登录是可选的：`optionalAuthenticateToken` 识别出用户后才回写掌握度，匿名照常可用。
 */

/**
 * @openapi
 * /tianshi/catalog:
 *   get:
 *     summary: 测评的领域与题量概览
 *     responses:
 *       200:
 *         description: 领域列表与题目总数
 */
router.get("/catalog", tianshiLimiter, tianshiController.getCatalog);

/**
 * @openapi
 * /tianshi/session:
 *   post:
 *     summary: 组卷：创建会话并返回题面与一次性凭证
 *     responses:
 *       201:
 *         description: 会话已创建（含 sessionId、token 与题面）
 */
router.post("/session", tianshiLimiter, optionalAuthenticateToken, tianshiController.createSession);

/**
 * @openapi
 * /tianshi/retest:
 *   post:
 *     summary: 变式复测：按原卷命中的误概念重新组卷（需要原会话凭证）
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sessionId:
 *                 type: string
 *               token:
 *                 type: string
 *     responses:
 *       201:
 *         description: 复测卷（targets 为本次针对的误概念，repeatItemIds 为无变式可用而重复的原题）
 *       409:
 *         description: 原卷还没有提交
 */
router.post("/retest", tianshiLimiter, optionalAuthenticateToken, tianshiController.createRetest);

/**
 * @openapi
 * /tianshi/session/{sessionId}:
 *   get:
 *     summary: 恢复会话（需要 x-tianshi-token）
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 同一份卷子的题面
 *       403:
 *         description: 会话凭证无效
 *       404:
 *         description: 会话不存在或已过期
 */
router.get("/session/:sessionId", tianshiLimiter, tianshiController.getSession);

/**
 * @openapi
 * /tianshi/answer:
 *   post:
 *     summary: 提交作答，返回判分、误概念诊断与补救优先级
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sessionId:
 *                 type: string
 *               token:
 *                 type: string
 *               answers:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     itemId:
 *                       type: string
 *                     optionId:
 *                       type: string
 *     responses:
 *       200:
 *         description: 诊断报告
 *       400:
 *         description: 作答格式不合法
 *       409:
 *         description: 这份卷子已经提交过
 */
router.post("/answer", tianshiAnswerLimiter, optionalAuthenticateToken, tianshiController.submitAnswers);

/**
 * @openapi
 * /tianshi/report/{sessionId}:
 *   get:
 *     summary: 读取已提交会话的诊断报告（需要 x-tianshi-token）
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 诊断报告
 *       409:
 *         description: 这份卷子还没有提交
 */
router.get("/report/:sessionId", tianshiLimiter, tianshiController.getReport);

/**
 * @openapi
 * /tianshi/stage:
 *   get:
 *     summary: 动画舞台数据：月相逐日、潮汐、节气环、时辰、历法、观象的全套内核参数
 *     parameters:
 *       - in: query
 *         name: date
 *         required: false
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 天象与六个知识域的动画数据
 *       400:
 *         description: 日期无法解析或超出 1900–2100
 */
router.get("/stage", tianshiLimiter, tianshiController.getStage);

/**
 * @openapi
 * /tianshi/almanac:
 *   get:
 *     summary: 查询某一天（默认今天）的月相、节气、农历与干支
 *     parameters:
 *       - in: query
 *         name: date
 *         required: false
 *         schema:
 *           type: string
 *           example: "2025-10-06"
 *     responses:
 *       200:
 *         description: 天象与农历信息
 *       400:
 *         description: 日期无法解析或超出 1900–2100
 */
router.get("/almanac", tianshiLimiter, tianshiController.getAlmanac);

/**
 * @openapi
 * /tianshi/cards:
 *   get:
 *     summary: 知识库目录（标题、一句话摘要与出处）
 *     responses:
 *       200:
 *         description: 全部知识卡的目录项
 */
router.get("/cards", tianshiLimiter, tianshiController.getCards);

/**
 * @openapi
 * /tianshi/terms:
 *   get:
 *     summary: 某一公历年的二十四节气与每次朔、望的时刻
 *     parameters:
 *       - in: query
 *         name: year
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1900
 *           maximum: 2100
 *     responses:
 *       200:
 *         description: 年历（节气按交节时刻升序，朔望按发生时刻升序）
 *       400:
 *         description: 年份超出 1900–2100
 */
router.get("/terms", tianshiLimiter, tianshiController.getYearCalendar);

/**
 * @openapi
 * /tianshi/calendar.ics:
 *   get:
 *     summary: 节气与朔望的 iCalendar 订阅源
 *     parameters:
 *       - in: query
 *         name: year
 *         required: false
 *         schema:
 *           type: integer
 *           minimum: 1900
 *           maximum: 2100
 *     responses:
 *       200:
 *         description: text/calendar 文本（可直接导入手机/电脑日历）
 *       400:
 *         description: 年份超出 1900–2100
 */
router.get("/calendar.ics", tianshiLimiter, tianshiController.getCalendarFeed);

/**
 * @openapi
 * /tianshi/cards/{cardId}:
 *   get:
 *     summary: 读取知识卡（仅正文，不含动画参数）
 *     parameters:
 *       - in: path
 *         name: cardId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 知识卡
 *       404:
 *         description: 知识卡不存在
 */
router.get("/cards/:cardId", tianshiLimiter, tianshiController.getCard);

/**
 * @openapi
 * /tianshi/remedy/{cardId}:
 *   get:
 *     summary: 补救包：知识卡 + 由天文历法内核现算的动画参数
 *     parameters:
 *       - in: path
 *         name: cardId
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: date
 *         required: false
 *         schema:
 *           type: string
 *       - in: query
 *         name: misconception
 *         required: false
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 知识卡与动画参数
 *       404:
 *         description: 知识卡不存在
 */
router.get("/remedy/:cardId", tianshiLimiter, tianshiController.getRemedy);

/**
 * @openapi
 * /tianshi/ask:
 *   post:
 *     summary: 针对某张知识卡追问（模型只讲解，事实由内核注入）
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               cardId:
 *                 type: string
 *               question:
 *                 type: string
 *               date:
 *                 type: string
 *               misconception:
 *                 type: string
 *     responses:
 *       200:
 *         description: 讲解内容
 *       401:
 *         description: 未登录
 *       403:
 *         description: 需要先同意对应条款
 *       503:
 *         description: 上游模型暂不可用
 */
router.post(
  "/ask",
  tianshiAskLimiter,
  authenticateToken,
  requireFeatureConsent("tianshi-ai"),
  tianshiController.ask,
);

/**
 * @openapi
 * /tianshi/explain:
 *   post:
 *     summary: 用自己的话解释这条知识卡（模型只判定理解程度，不做讲解）
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               cardId:
 *                 type: string
 *               text:
 *                 type: string
 *               date:
 *                 type: string
 *               misconception:
 *                 type: string
 *     responses:
 *       200:
 *         description: 判定结果与缺失环节
 *       401:
 *         description: 未登录
 *       403:
 *         description: 需要先同意对应条款
 *       503:
 *         description: 判定服务暂不可用
 */
router.post(
  "/explain",
  tianshiAskLimiter,
  authenticateToken,
  requireFeatureConsent("tianshi-ai"),
  tianshiController.explain,
);

/**
 * @openapi
 * /tianshi/mastery:
 *   get:
 *     summary: 当前账号累计命中的误概念
 *     responses:
 *       200:
 *         description: 误概念掌握度列表
 *       401:
 *         description: 未登录
 */
router.get("/mastery", tianshiLimiter, authenticateToken, tianshiController.getMastery);

export default router;
