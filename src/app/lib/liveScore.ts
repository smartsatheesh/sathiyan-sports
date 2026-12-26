// Point-by-point scoring of a match that is being played (pure, shared by the scoring sheet, the
// match API and the public tournament page).
//
// A match keeps two things: `score.sets` — the sets that are finished, one row per set — and
// `liveScore` — the points of the set being played right now. When a set or the match ends, the
// live points are *filed* as that set, so nobody types the same score twice.

export interface SetScore {
  set: number;
  player1Score: number;
  player2Score: number;
}

export interface LiveScore {
  currentSet: number;
  player1CurrentScore: number;
  player2CurrentScore: number;
  server?: 'player1' | 'player2';
}

export type Side = 'player1' | 'player2';

/** The model stores up to five sets */
export const MAX_SETS = 5;

const num = (v: unknown) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** A set list as stored: whole numbers, no negative scores, in set order */
export function cleanSets(sets: unknown): SetScore[] {
  if (!Array.isArray(sets)) return [];
  return sets
    .map((s: any, i) => ({ set: num(s?.set) || i + 1, player1Score: num(s?.player1Score), player2Score: num(s?.player2Score) }))
    .sort((a, b) => a.set - b.set);
}

/** Sets won by each side */
export function setsWon(sets: SetScore[]): { player1Sets: number; player2Sets: number } {
  return {
    player1Sets: sets.filter((s) => s.player1Score > s.player2Score).length,
    player2Sets: sets.filter((s) => s.player2Score > s.player1Score).length,
  };
}

/** Points have been played in the live set */
export function hasLivePoints(live?: Partial<LiveScore> | null): boolean {
  return Boolean(live) && num(live!.player1CurrentScore) + num(live!.player2CurrentScore) > 0;
}

/** The number of the set being played: what the live score says, else the one after the sets filed */
export function currentSetOf(sets: SetScore[], live?: Partial<LiveScore> | null): number {
  const n = num(live?.currentSet);
  return n || sets.length + 1;
}

/**
 * The set list with the live points filed as their set. A set of that number that is already in
 * the list (typed by hand) is left alone, and nothing is filed when no point was played.
 */
export function fileLiveSet(sets: SetScore[], live: Partial<LiveScore> | null | undefined): SetScore[] {
  const list = cleanSets(sets);
  if (!hasLivePoints(live)) return list;
  const set = currentSetOf(list, live);
  if (list.some((s) => s.set === set)) return list;
  return [...list, { set, player1Score: num(live!.player1CurrentScore), player2Score: num(live!.player2CurrentScore) }].sort((a, b) => a.set - b.set);
}

/** Who has won more sets; null while it is level (or nothing was scored) */
export function winnerSide(sets: SetScore[]): Side | null {
  const { player1Sets, player2Sets } = setsWon(sets);
  if (player1Sets > player2Sets) return 'player1';
  if (player2Sets > player1Sets) return 'player2';
  return null;
}

/** "21-15, 18-21, 21-19" */
export function setsText(sets: SetScore[] | undefined | null, sep = ', '): string {
  return cleanSets(sets)
    .filter((s) => s.player1Score || s.player2Score)
    .map((s) => `${s.player1Score}-${s.player2Score}`)
    .join(sep);
}

// ----------------------------------------------------------------- winners of a tournament

export interface ResultMatch {
  round?: string;
  category?: string;
  status?: string;
  stage?: string;
  matchNumber?: number;
  player1Name?: string;
  player2Name?: string;
  player1Partner?: string;
  player2Partner?: string;
  winnerName?: string;
}

export interface CategoryWinner {
  category: string;
  winner: string;
  winnerPartner: string;
  runnerUp: string;
  runnerUpPartner: string;
}

/**
 * The winner of each set of fixtures: whoever won its Final (and the other finalist as runner-up).
 * A set of fixtures whose final is not finished, or was finished without a winner, has none yet.
 */
export function categoryWinners(matches: ResultMatch[]): CategoryWinner[] {
  const out: CategoryWinner[] = [];
  const seen = new Set<string>();
  [...matches]
    .sort((a, b) => (a.matchNumber || 0) - (b.matchNumber || 0))
    .forEach((m) => {
      if (m.round !== 'Final' || m.status !== 'completed' || !m.winnerName) return;
      const category = m.category || '';
      if (seen.has(category)) return;
      seen.add(category);
      const firstWon = m.winnerName === m.player1Name;
      out.push({
        category,
        winner: m.winnerName,
        winnerPartner: (firstWon ? m.player1Partner : m.player2Partner) || '',
        runnerUp: (firstWon ? m.player2Name : m.player1Name) || '',
        runnerUpPartner: (firstWon ? m.player2Partner : m.player1Partner) || '',
      });
    });
  return out.sort((a, b) => a.category.localeCompare(b.category));
}
