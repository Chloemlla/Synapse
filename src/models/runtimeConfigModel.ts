import { mongoose } from "../services/infra/mongoService";

export const RUNTIME_CONFIG_KEYS = [
  "IPQS",
  "LINUXDO",
  "GOOGLE_AUTH",
  "DEEPLX",
  "NEXAI",
  "TTS",
  "TTS_PROVIDER",
  "EMAIL",
  "ADMIN_SECURITY",
  "SYNAPSE_ANDROID",
  "NEXAI_SIGNING",
  "CDICT_SIGNING",
  "CDICT_UPSTREAM",
  "CDICT_DONATION",
  "QQ_GUARD_SIGNING",
  "LUMEN",
  "PROXYCHECK",
  "REGISTRATION_INVITE",
  "FIRST_VISIT_VERIFICATION",
  "MOBILE_TOKEN_INTEGRITY",
  "MOBILE_TOKEN_ROTATION_RISK",
  "ACCOUNT_RISK",
  "SECURITY_SESSION",
  "REGION_POLICY",
  "TICKET_ATTACHMENTS",
  "BILIBILI_EXTENSION",
  "CAP_ACCOUNT_PROTECTION",
] as const;

export type RuntimeConfigKey = (typeof RUNTIME_CONFIG_KEYS)[number];

export interface RuntimeConfigSettingDoc {
  key: RuntimeConfigKey;
  value: Record<string, unknown>;
  updatedAt?: Date;
}

const RuntimeConfigSettingSchema = new mongoose.Schema<RuntimeConfigSettingDoc>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
      enum: RUNTIME_CONFIG_KEYS,
    },
    value: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    updatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { collection: "runtime_config_settings" },
);

export const RuntimeConfigModel =
  (mongoose.models.RuntimeConfigSetting as mongoose.Model<RuntimeConfigSettingDoc>) ||
  mongoose.model<RuntimeConfigSettingDoc>("RuntimeConfigSetting", RuntimeConfigSettingSchema);
