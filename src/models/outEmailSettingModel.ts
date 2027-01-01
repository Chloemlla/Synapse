import { mongoose } from "../services/infra/mongoService";

const OutEmailSettingSchema = new mongoose.Schema(
  {
    domain: { type: String, default: "" },
    code: { type: String, default: "" },
    apiKey: { type: String, default: "" },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "outemail_settings" },
);

export const OutEmailSettingModel =
  mongoose.models.OutEmailSetting || mongoose.model("OutEmailSetting", OutEmailSettingSchema);
