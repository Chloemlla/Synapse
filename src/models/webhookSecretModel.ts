import { mongoose } from "../services/infra/mongoService";

const WebhookSecretSchema = new mongoose.Schema(
  {
    provider: { type: String, default: "resend" },
    key: { type: String, default: "DEFAULT" },
    secret: { type: String, required: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "webhook_settings" },
);

export const WebhookSecretModel =
  mongoose.models.WebhookSecret || mongoose.model("WebhookSecret", WebhookSecretSchema);
