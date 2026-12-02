import { GoogleGenerativeAI, type Content, type ResponseSchema } from "@google/generative-ai";
import { AIUnavailableError } from "@/app/lib/aiErrors";
import { consumeAiCall } from "@/app/lib/aiBudget.server";

export { AIUnavailableError };

// One place to call Gemini. Uses the free-tier friendly Flash model by default (override with
// GEMINI_MODEL) and, when that model is overloaded or the call fails on the network, retries
// on the fallback models before giving up. Every attempt has its own timeout so the route
// answers with a proper JSON error well inside the Cloud Run request limit instead of the
// platform cutting the request off with a plain-text "upstream request timeout".
// Responses are forced to JSON matching `schema`.

// Model names come and go: Google retired gemini-2.5-flash for this project in Nov 2026, and the
// big Flash models (gemini-flash-latest, gemini-3.8-flash) hung or returned 503 for weeks on this
// key while Flash-Lite answered in seconds — so Lite goes first. Check what the key can use with
// GET /v1beta/models when changing this list.
const PRIMARY_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const FALLBACK_MODELS = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-flash-lite-latest", "gemini-flash-latest"];
const ATTEMPT_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 40_000;
const DEFAULT_DEADLINE_MS = 95_000; // routes run with maxDuration 120 and Cloud Run's 120 s timeout
const RETRY_PAUSE_MS = 800;
// Tests point this at a fake Gemini; unset in production
const BASE_URL = process.env.GEMINI_BASE_URL || undefined;

const BUSY_MESSAGE = "The AI coach is very busy right now. Please try again in a minute.";

/** Overloaded model, rate limit, network hiccup or timeout: worth another go on the next model. */
function isRetryable(err: any): boolean {
  const status = err?.status ?? err?.response?.status;
  // 404 = Google retired that model name for this project; the next one in the list may still work
  if ([404, 429, 500, 502, 503, 504].includes(Number(status))) return true;
  if (err?.name === "AbortError") return true; // the per-attempt timeout cut a hanging model off
  return /high demand|overloaded|unavailable|no longer available|not found|resource_exhausted|fetch failed|timeout|timed out|ECONNRESET|ETIMEDOUT|socket hang up|aborted/i.test(
    String(err?.message || err)
  );
}

function isCredentialError(err: any): boolean {
  const status = err?.status ?? err?.response?.status;
  return status === 401 || status === 403 || /API key not valid|PERMISSION_DENIED|API_KEY/i.test(String(err?.message));
}

export async function generateJson<T>(opts: {
  system: string;
  contents: Content[];
  schema: ResponseSchema;
  temperature?: number;
  maxOutputTokens?: number;
  /** Give up (with a friendly error) once this much time has passed, whatever model is in flight. */
  deadlineMs?: number;
  /** What this call is for (plan | chat | …), for the daily usage count. */
  kind?: string;
}): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AIUnavailableError("AI coach is not configured");

  const client = new GoogleGenerativeAI(key);
  const models = Array.from(new Set([PRIMARY_MODEL, ...FALLBACK_MODELS]));
  const deadline = Date.now() + (opts.deadlineMs ?? DEFAULT_DEADLINE_MS);

  let text: string | null = null;
  let lastError: any = null;
  for (let i = 0; i < models.length && text === null; i++) {
    const remaining = deadline - Date.now();
    if (remaining < 5_000) break;
    await consumeAiCall(opts.kind || "coach"); // every request to Google counts against the free-tier cap
    const model = client.getGenerativeModel(
      {
        model: models[i],
        systemInstruction: opts.system,
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: opts.schema,
          temperature: opts.temperature ?? 0.7,
          maxOutputTokens: opts.maxOutputTokens ?? 8192,
        },
      },
      { timeout: Math.min(ATTEMPT_TIMEOUT_MS, remaining), baseUrl: BASE_URL }
    );
    try {
      const result = await model.generateContent({ contents: opts.contents });
      text = result.response.text();
    } catch (err: any) {
      // Invalid/revoked key or a project without Gemini access: tell the admin, not "try again"
      if (isCredentialError(err)) {
        console.error("Gemini credentials rejected — set a valid GEMINI_API_KEY from aistudio.google.com");
        throw new AIUnavailableError("The AI coach isn't set up yet. Please let the academy know.");
      }
      if (!isRetryable(err)) throw err;
      lastError = err;
      console.warn(`Gemini ${models[i]} failed (${String(err?.message || err).slice(0, 300)}); trying the next model`);
      await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
    }
  }
  if (text === null) {
    console.error("Gemini unavailable on every model:", lastError?.message || lastError);
    throw new AIUnavailableError(BUSY_MESSAGE);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("The coach returned an unreadable answer. Please try again.");
  }
}
