import mongoose from 'mongoose';
import { connectToMongoose } from '../server/mongodb';
import Match from '../models/Match';
import { publicMatch } from './tournamentPublic';

// The public tournament page asks for the scores every few seconds while a match is being played.
// Everyone watching shares one database read: an answer is kept for LIVE_CACHE_MS per server
// instance, requests that arrive while it is being read wait for the same read, and a saved score
// drops the copy at once (`forgetLiveMatches`, called by the match route).
export const LIVE_CACHE_MS = 2000;

interface LiveAnswer {
  at: number;
  matches: ReturnType<typeof publicMatch>[];
}

const kept = new Map<string, LiveAnswer>();
const reading = new Map<string, Promise<LiveAnswer>>();

export function forgetLiveMatches(tournamentId: string) {
  kept.delete(String(tournamentId));
}

/** Every match of a tournament as the public sees it; null for an id that cannot be a tournament */
export async function liveMatches(tournamentId: string): Promise<LiveAnswer | null> {
  const id = String(tournamentId);
  if (!mongoose.isValidObjectId(id)) return null;
  const have = kept.get(id);
  if (have && Date.now() - have.at < LIVE_CACHE_MS) return have;
  const busy = reading.get(id);
  if (busy) return busy;
  const read = (async () => {
    await connectToMongoose();
    const matches = await (Match.find as any)({ tournamentId: id }).sort({ matchNumber: 1 }).lean();
    const answer: LiveAnswer = { at: Date.now(), matches: matches.map(publicMatch) };
    kept.set(id, answer);
    // a handful of tournaments at most are ever watched; never let the map grow without end
    if (kept.size > 100) kept.delete(kept.keys().next().value as string);
    return answer;
  })();
  reading.set(id, read);
  try {
    return await read;
  } finally {
    reading.delete(id);
  }
}
