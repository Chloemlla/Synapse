import { mongoose } from "../services/infra/mongoService";

const ModlistSettingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "MODIFY_CODE" },
    code: { type: String, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "modlist_settings" },
);

export const ModlistSettingModel =
  mongoose.models.ModlistSetting || mongoose.model("ModlistSetting", ModlistSettingSchema);
