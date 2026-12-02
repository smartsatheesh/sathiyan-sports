import mongoose from "mongoose";

// One training session or match for one player: the numbers (minutes, km, squats, games,
// goals, tackles… see lib/performance.ts METRICS), the player's note and the coach's note and
// rating. Coaches' logs are approved on the spot; a member's (or parent's) log waits for a
// coach to approve it before it counts in the totals.
const performanceLogSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    champId: { type: String, default: "" },
    userName: { type: String, default: "" },
    sport: { type: String, default: "" },
    date: { type: String, required: true }, // YYYY-MM-DD (IST)
    month: { type: String, required: true, index: true }, // YYYY-MM
    kind: { type: String, enum: ["training", "match"], default: "training" },
    metrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    note: { type: String, trim: true, default: "", maxlength: 300 }, // the player's / parent's words
    coachNote: { type: String, trim: true, default: "", maxlength: 300 },
    rating: { type: Number, min: 1, max: 5 }, // coach's rating of the session
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", index: true },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    submittedByName: { type: String, default: "" },
    submittedRole: { type: String, enum: ["staff", "member"], default: "member" },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    approvedByName: { type: String, default: "" },
    approvedAt: { type: Date },
    rejectReason: { type: String, trim: true, default: "", maxlength: 200 },
  },
  { timestamps: true, minimize: false }
);

performanceLogSchema.index({ userId: 1, date: -1 });
performanceLogSchema.index({ status: 1, date: -1 });

const PerformanceLog = mongoose.models.PerformanceLog || mongoose.model("PerformanceLog", performanceLogSchema);

export default PerformanceLog;
