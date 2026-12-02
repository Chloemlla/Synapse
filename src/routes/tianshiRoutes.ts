import express from "express";
import { tianshiAnswerLimiter, tianshiLimiter } from "../middleware/routeLimiters";
import { tianshiController } from "../tianshi/http/tianshiController";

const router = express.Router();

/**
 * 「天时」中国时间文化测评：W1 全部端点都是无状态计算，不落库、不采集身份信息。
 * 匿名可玩是产品前提（3 分钟快测），限流按 IP + 匿名指纹双桶计。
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
 *     summary: 组卷（只下发题面，不下发答案与解析）
 *     responses:
 *       200:
 *         description: 题目列表
 */
router.post("/session", tianshiLimiter, tianshiController.getSession);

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
 */
router.post("/answer", tianshiAnswerLimiter, tianshiController.submitAnswers);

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
 * /tianshi/cards/{cardId}:
 *   get:
 *     summary: 读取知识卡（补救环节）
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

export default router;
