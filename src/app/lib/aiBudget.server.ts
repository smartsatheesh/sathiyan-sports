// Keeps the AI coach and chatbot inside the Gemini free tier. Every request to Google (each
// model attempt, retries included) counts against a per-day cap stored in MongoDB, so it holds
// across Cloud Run instances. Over the cap the member gets a friendly "try tomorrow" instead of
// a request that could cost money or trip Google's own limits. The cap is GEMINI_DAILY_LIMIT
// (default 400 calls per IST day); the free tier allows roughly 1,000 Flash-Lite calls a day.
import mongoose from "mongoose";
import { connectToMongoose } from "@/app/server/mongodb";
import { toISTDateString } from "@/app/lib/istDate";
import { AIUnavailableError } from "@/app/lib/aiErrors";

export const AI_DAILY_LIMIT = Number(process.env.GEMINI_DAILY_LIMIT) || 400;

const aiUsageSchema = new mongoose.Schema(
  {
    day: { type: String, required: true, unique: true }, // YYYY-MM-DD (IST)
    calls: { type: Number, default: 0 },
    byKind: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false }
);
const AiUsage = mongoose.models.AiUsage || mongoose.model("AiUsage", aiUsageSchema);

export const AI_LIMIT_MESSAGE = "The AI coach has used up today's free allowance. Please try again tomorrow, or talk to our coaches at the academy.";

/** Count one Gemini request of `kind` (coach | chat | chatbot); throws once today's cap is reached. */
export async function consumeAiCall(kind: string): Promise<{ used: number; limit: number }> {
  await connectToMongoose();
  const day = toISTDateString(new Date());
  const doc = await (AiUsage.findOneAndUpdate as any)(
    { day },
    { $inc: { calls: 1, [`byKind.${kind}`]: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  const used: number = doc?.calls || 0;
  if (used > AI_DAILY_LIMIT) {
    console.warn(`Gemini daily cap reached: ${used}/${AI_DAILY_LIMIT} calls today (${kind})`);
    throw new AIUnavailableError(AI_LIMIT_MESSAGE);
  }
  return { used, limit: AI_DAILY_LIMIT };
}

/** Today's usage, for the staff overview. */
export async function aiUsageToday(): Promise<{ day: string; used: number; limit: number; byKind: Record<string, number> }> {
  await connectToMongoose();
  const day = toISTDateString(new Date());
  const doc = await (AiUsage.findOne as any)({ day }).lean();
  return { day, used: doc?.calls || 0, limit: AI_DAILY_LIMIT, byKind: doc?.byKind || {} };
}
