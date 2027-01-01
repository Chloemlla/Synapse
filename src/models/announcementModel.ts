import { mongoose } from "../services/infra/mongoService";

const AnnouncementSchema = new mongoose.Schema(
  {
    content: { type: String, required: true },
    format: { type: String, enum: ["markdown", "html"], default: "markdown" },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: "announcements" },
);

export const AnnouncementModel =
  mongoose.models.Announcement || mongoose.model("Announcement", AnnouncementSchema);
