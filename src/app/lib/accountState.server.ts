import crypto from "crypto";
import mongoose from "mongoose";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";

// What a signed-in session is checked against. The session cookie is a signed token that lasts
// 30 days and carries the role it was given at sign-in; by itself it would keep working after
// the account was removed, demoted, or had its password changed because someone else got in.
// So every time a session is read on the server (authConfig's `jwt` callback) the account is
// looked up here: the role comes from the database, and a session whose key no longer matches
// the account's `sessionKey` — a new one is written whenever the password changes — is ended.

export interface AccountState {
  role: string;
  /** "" for an account whose password was never changed since this check existed */
  sessionKey: string;
}

const KEEP_MS = 30_000;
const cache = new Map<string, { at: number; state: AccountState | null }>();

/**
 * The account's role and session key from the database, kept for 30 seconds per server
 * instance. null = there is no such account (any more). Throws when the database cannot be
 * reached — callers must not treat that as "no account".
 */
export async function accountState(userId: string): Promise<AccountState | null> {
  const id = String(userId || "");
  if (!mongoose.isValidObjectId(id)) return null;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.state;
  await connectToMongoose();
  const user = await (User.findById as any)(id).select("role sessionKey").lean();
  const state = user ? { role: String(user.role || "customer"), sessionKey: String(user.sessionKey || "") } : null;
  if (cache.size > 5000) cache.clear();
  cache.set(id, { at: Date.now(), state });
  return state;
}

/** Call after changing an account's role, password or existence, so the change applies at once here. */
export function forgetAccountState(userId: unknown) {
  cache.delete(String(userId || ""));
}

/** A new session key: written with a new password, it ends every session signed in with the old one. */
export const newSessionKey = () => crypto.randomBytes(16).toString("hex");
export const isSessionKey = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
