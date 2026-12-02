import mongoose from "mongoose";

// Coach feedback and parent-meeting notes on a player's board. Written by staff; the member
// (or the parent on a kid's account) and staff can reply underneath.
const replySchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    authorName: { type: String, default: "" },
    authorRole: { type: String, enum: ["staff", "member"], default: "member" },
    text: { type: String, trim: true, required: true, maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: true }
);

const performanceNoteSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    kind: { type: String, enum: ["feedback", "parent_meet"], required: true },
    date: { type: String, required: true }, // YYYY-MM-DD the feedback is about / the meeting happened
    text: { type: String, trim: true, required: true, maxlength: 1500 },
    rating: { type: Number, min: 1, max: 5 }, // overall rating for the period, optional
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    authorName: { type: String, default: "" },
    replies: { type: [replySchema], default: [] },
  },
  { timestamps: true }
);

performanceNoteSchema.index({ userId: 1, date: -1 });

const PerformanceNote = mongoose.models.PerformanceNote || mongoose.model("PerformanceNote", performanceNoteSchema);

export default PerformanceNote;
