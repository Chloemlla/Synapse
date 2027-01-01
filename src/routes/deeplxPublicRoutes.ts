import express from "express";
import { DeepLXController } from "../controllers/integrations/deeplxController";

const router = express.Router();

router.get("/config", DeepLXController.getConfig);
router.post("/translate", DeepLXController.publicTranslate);

export default router;
