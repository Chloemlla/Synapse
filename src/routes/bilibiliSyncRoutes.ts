import express from "express";
import { batchSearchRecords, bindUid, getSearchChanges, getSettings, getUid, putSettings, unbindUid } from "../controllers/bilibili/bilibiliSyncController";
import { listAccounts, pruneAccounts, removeAccount, upsertAccount } from "../controllers/bilibili/bilibiliAccountController";
import { authenticateToken } from "../middleware/authenticateToken";
import { oauthTokenAuth } from "../middleware/oauthTokenAuth";
import { bilibiliSyncLimiter } from "../middleware/routeLimiters";

const router = express.Router();

router.use(bilibiliSyncLimiter, oauthTokenAuth("bilibili:sync", { optional: true }), authenticateToken);

router.get("/uid", getUid);
router.post("/uid", bindUid);
router.delete("/uid", unbindUid);
router.get("/settings", getSettings);
router.put("/settings", putSettings);
router.post("/search-records/batch", batchSearchRecords);
router.get("/search-records/changes", getSearchChanges);
router.get("/accounts", listAccounts);
router.post("/accounts/upsert", upsertAccount);
router.delete("/accounts/:uid", removeAccount);
router.post("/accounts/prune", pruneAccounts);

export default router;
