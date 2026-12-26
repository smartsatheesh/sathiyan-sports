// The draw behind tournament fixtures: which registered categories play together, and an order
// of the entries that keeps players of the same club apart in the first rounds. Pure — shared by
// the fixture generator, the round reshuffle, the admin "Generate fixtures" dialog and tests.

import { nextPowerOfTwo, seedOrder } from './bracket';

// ---------------- categories that play together ----------------

/** Registered categories that play one set of fixtures under `name` ("Under 11" = Under 10 + Under 11). */
export interface FixtureGroup {
  name: string;
  categories: string[];
}

export const NO_CATEGORY = 'Open';
/** The category a registration is filed under (an empty one counts as "Open", as it always has). */
export const categoryOf = (category?: string | null) => String(category || '').trim() || NO_CATEGORY;
/** A database condition for "the matches of these sets of fixtures": a match saved without a
 *  category belongs to the set called Open */
export const categoryQuery = (names: string[]) => ({ $in: names.includes(NO_CATEGORY) ? [...names, '', null] : [...names] });

const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

/**
 * Tidies groups coming from a request or the database: names and categories trimmed, a category
 * kept in the first group that lists it, and groups that change nothing (one category under its
 * own name) dropped — so "each category separately" is always the empty list.
 */
export function normalizeGroups(input: unknown): FixtureGroup[] {
  if (!Array.isArray(input)) return [];
  const taken = new Set<string>();
  const byName = new Map<string, string[]>();
  for (const g of input.slice(0, 100)) {
    const name = cleanName((g as any)?.name);
    const list = Array.isArray((g as any)?.categories) ? (g as any).categories : [];
    if (!name) continue;
    for (const raw of list.slice(0, 100)) {
      const category = cleanName(raw);
      if (!category || taken.has(category)) continue;
      taken.add(category);
      byName.set(name, [...(byName.get(name) || []), category]);
    }
  }
  return [...byName.entries()]
    .filter(([name, categories]) => !(categories.length === 1 && categories[0] === name))
    .map(([name, categories]) => ({ name, categories }));
}

/** The fixtures a registered category plays in: its group's name, or its own. */
export function groupNameFor(category: string | null | undefined, groups: FixtureGroup[]): string {
  const c = categoryOf(category);
  return groups.find((g) => g.categories.includes(c))?.name || c;
}

/** "Under 6" + "Under 7" → "Under 7", "Under 8" + "Under 9" → "Under 9" … (also "Kumite · Under 8"). */
export function pairedAgeName(category: string): string {
  const m = /^(.*?)(Under )(\d{1,2})$/.exec(category);
  if (!m) return category;
  const age = Number(m[3]);
  // the oldest fixed list ends at Under 21; "Under 23" and the adult groups stay as they are
  if (age > 21) return category;
  return `${m[1]}${m[2]}${age % 2 ? age : age + 1}`;
}

/** Groups that put two neighbouring ages together (6-7, 8-9, 10-11 …) for these registered categories. */
export function pairAges(categories: string[]): FixtureGroup[] {
  return normalizeGroups(
    Array.from(new Set(categories.map(pairedAgeName))).map((name) => ({ name, categories: categories.filter((c) => pairedAgeName(c) === name) }))
  );
}

/** What each fixture group holds, for a heading: "Under 10 + Under 11". Empty when it is one category under its own name. */
export function groupContents(name: string, groups: FixtureGroup[]): string {
  // "Under 11 · Boys" holds what "Under 11" holds
  const g = groups.find((x) => x.name === name) || groups.find((x) => x.name === fixtureBase(name));
  return g ? g.categories.join(' + ') : '';
}

// ---------------- boys and girls ----------------

// A set of fixtures is drawn for boys and girls together (as fixtures always were) unless the
// owner asks for them separately: then "Under 11" becomes "Under 11 · Boys" and "Under 11 ·
// Girls", from the Sex given at registration. Chosen per set of fixtures, so the small age groups
// can stay mixed while the big ones are split.

export type SexKey = 'boys' | 'girls' | 'others';
export const SEX_KEYS: SexKey[] = ['boys', 'girls', 'others'];

/** Male → boys, Female → girls; "Other" or nothing recorded → others (they get fixtures of their own when split). */
export function sexKeyOf(sex?: string | null): SexKey {
  const s = String(sex || '').trim().toLowerCase();
  if (s === 'male' || s === 'm' || s === 'boy' || s === 'boys') return 'boys';
  if (s === 'female' || s === 'f' || s === 'girl' || s === 'girls') return 'girls';
  return 'others';
}

// Open, adult and veteran fixtures are for men and women; every other name is read as an age group
const GROWN_UP = /adult|veteran|open|senior/i;
/** "Boys" / "Girls" ("Men" / "Women" for the open, adult and veteran fixtures), "Others". */
export function sexWord(key: SexKey, fixture: string): string {
  if (key === 'others') return 'Others';
  if (GROWN_UP.test(fixture)) return key === 'boys' ? 'Men' : 'Women';
  return key === 'boys' ? 'Boys' : 'Girls';
}

const SEX_SUFFIX = / · (Boys|Girls|Men|Women|Others)$/;
/** "Under 11 · Boys" → "Under 11": the set of fixtures before boys and girls were separated. */
export const fixtureBase = (name: string) => String(name || '').replace(SEX_SUFFIX, '');

/** Names of the fixtures to draw for boys and girls separately, tidied (from a request or the database). */
export function normalizeSeparate(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return Array.from(new Set(input.slice(0, 200).map(cleanName).filter(Boolean)));
}

/**
 * The fixtures a registration plays in: its category (or the group its category was put in),
 * and — where those fixtures are drawn separately — boys or girls.
 */
export function fixtureNameFor(entry: { category?: string | null; sex?: string | null }, groups: FixtureGroup[], separate: string[]): string {
  const base = groupNameFor(entry.category, groups);
  return separate.includes(base) ? `${base} · ${sexWord(sexKeyOf(entry.sex), base)}` : base;
}

// ---------------- clubs ----------------

/** How far a draw keeps entries of one club apart: 0 = clubs are not looked at (order of registration), 1 = first round, 2 = first and second round. */
// ---------------------------------------------------------------- drawing only some sets
//
// Once a tournament is under way the owner may want new fixtures for one set only — a group put
// together late, a set to draw again — while every other set keeps its matches and scores.
// "Draw only the sets I tick" works on names: each set of fixtures holds some registered
// categories (for boys, for girls, or for everyone), under the choices it was drawn with.

export interface FixturePlan {
  groups: FixtureGroup[];
  separate: string[];
}

const SUFFIX_SEX: Record<string, SexKey> = { Boys: 'boys', Men: 'boys', Girls: 'girls', Women: 'girls', Others: 'others' };

/** The registered categories a set of fixtures holds under a plan, and for whom (null = everyone) */
function coverOf(name: string, plan: FixturePlan, categories: string[]): { cats: string[]; sex: SexKey | null } {
  const groupNames = new Set(categories.map((c) => groupNameFor(c, plan.groups)));
  let base = name;
  let sex: SexKey | null = null;
  const stripped = fixtureBase(name);
  if (!groupNames.has(name) && stripped !== name && groupNames.has(stripped)) {
    base = stripped;
    sex = SUFFIX_SEX[name.slice(stripped.length + 3)] || null;
  }
  // a name the plan does not explain (matches added by hand) holds no registered category
  return { cats: categories.filter((c) => groupNameFor(c, plan.groups) === base), sex };
}

export interface PartialDraw {
  /** the sets that get new fixtures: the ones ticked, and any that cannot be left as they are */
  draw: string[];
  /** existing sets whose matches are deleted (they hold entries that are drawn again) */
  remove: string[];
  /** the choices to remember: the new ones for what was drawn, the old ones for what stayed */
  plan: FixturePlan;
}

/**
 * What a draw of only some sets does. An existing set that shares entries (or its name) with a
 * set being drawn has to go — nobody may be in two sets of fixtures — and then every entry of
 * that deleted set needs new fixtures, so the sets they now belong to are drawn as well. This is
 * repeated until nothing more is pulled in; everything else is left exactly as it is.
 */
export function partialDraw(input: {
  /** every registered category */
  categories: string[];
  /** the sets that have matches now */
  existing: string[];
  /** the sets the new choices give */
  planned: string[];
  oldPlan: FixturePlan;
  newPlan: FixturePlan;
  /** the sets the owner ticked */
  only: string[];
}): PartialDraw {
  const categories = Array.from(new Set(input.categories.map((c) => categoryOf(c))));
  const before = new Map(input.existing.map((e) => [e, coverOf(e, input.oldPlan, categories)] as const));
  const after = new Map(input.planned.map((n) => [n, coverOf(n, input.newPlan, categories)] as const));
  const overlap = (e: string, n: string) => {
    if (e === n) return true;
    const a = before.get(e)!;
    const b = after.get(n)!;
    return a.cats.some((c) => b.cats.includes(c)) && (a.sex === null || b.sex === null || a.sex === b.sex);
  };
  const draw = new Set(input.only.filter((n) => after.has(n)));
  const remove = new Set<string>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of input.existing) {
      if (!remove.has(e) && [...draw].some((n) => overlap(e, n))) {
        remove.add(e);
        changed = true;
      }
    }
    for (const n of input.planned) {
      if (!draw.has(n) && [...remove].some((e) => overlap(e, n))) {
        draw.add(n);
        changed = true;
      }
    }
  }
  // Categories that were drawn follow the new choices; the others keep the ones they were drawn with
  const redrawn = new Set([...draw].flatMap((n) => after.get(n)!.cats));
  const nameOf = (c: string) => groupNameFor(c, redrawn.has(c) ? input.newPlan.groups : input.oldPlan.groups);
  const byName = new Map<string, string[]>();
  categories.forEach((c) => byName.set(nameOf(c), [...(byName.get(nameOf(c)) || []), c]));
  const groups = normalizeGroups([...byName.entries()].filter(([name, cats]) => cats.length > 1 || cats[0] !== name).map(([name, cats]) => ({ name, categories: cats })));
  const separate = [...byName.entries()]
    .filter(([name, cats]) => (redrawn.has(cats[0]) ? input.newPlan.separate : input.oldPlan.separate).includes(name))
    .map(([name]) => name);
  return {
    draw: input.planned.filter((n) => draw.has(n)),
    remove: input.existing.filter((e) => remove.has(e)),
    plan: { groups, separate },
  };
}

export type ClubRounds = 0 | 1 | 2;
export const clubRoundsOf = (v: unknown, fallback: ClubRounds): ClubRounds => (v === 0 || v === 1 || v === 2 ? v : fallback);

// Typed where a club was asked for by someone who has none
const NO_CLUB = new Set(['', 'nil', 'nill', 'none', 'no', 'na', 'noclub', 'individual', 'self', 'nothing', 'notapplicable', 'null']);
// Words that do not tell two clubs apart: "Sathiyan Sports", "Sathiyan Multi Sport Club" and "Sathiyan" are one club
const FILLER = new Set(['club', 'academy', 'sports', 'sport', 'multi', 'multisport', 'multisports', 'the', 'team', 'and', 'of', 'badminton', 'shuttle', 'football', 'cricket', 'fc', 'cc', 'association', 'centre', 'center']);

/** A club name reduced to what identifies it ("Sathiyan Multi-Sport Club" → "sathiyan"); "" = no club. */
export function clubKey(club?: string | null): string {
  // letters, digits and anything outside ASCII (Tamil…) are kept; punctuation separates words
  const words = String(club || '').toLowerCase().replace(/[\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+/g, ' ').trim().split(' ').filter(Boolean);
  const whole = words.join('');
  if (NO_CLUB.has(whole)) return '';
  return words.filter((w) => !FILLER.has(w)).join('') || whole;
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/** Two spellings of one club: one starts with the other, or they differ by a letter or two. */
function sameClub(a: string, b: string): boolean {
  if (a === b) return true;
  const short = Math.min(a.length, b.length);
  if (short < 5) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  // typed on a phone: "Sathiyama" for "Sathiyan" is two slips
  const allowed = short >= 7 ? 2 : 1;
  return editDistance(a, b, allowed) <= allowed;
}

export interface ClubCount {
  /** The spelling most entries used */
  name: string;
  count: number;
  /** Other spellings read as the same club */
  alsoWritten: string[];
}

/**
 * Reads the club typed on each entry. `ids[i]` is the club of entry i ("" when none was given):
 * equal ids = the same club, spelling variants included. `clubs` lists them, largest first.
 */
export function readClubs(names: (string | null | undefined)[]): { ids: string[]; clubs: ClubCount[]; without: number } {
  const keys = names.map(clubKey);
  const distinct = Array.from(new Set(keys.filter(Boolean)));
  // union-find over the distinct keys
  const parent = new Map(distinct.map((k) => [k, k]));
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  for (let i = 0; i < distinct.length; i++) {
    for (let j = i + 1; j < distinct.length; j++) {
      if (sameClub(distinct[i], distinct[j])) parent.set(find(distinct[j]), find(distinct[i]));
    }
  }
  const ids = keys.map((k) => (k ? find(k) : ''));

  const spellings = new Map<string, Map<string, number>>();
  ids.forEach((id, i) => {
    if (!id) return;
    const raw = String(names[i] || '').replace(/\s+/g, ' ').trim();
    const m = spellings.get(id) || new Map<string, number>();
    m.set(raw, (m.get(raw) || 0) + 1);
    spellings.set(id, m);
  });
  const clubs = [...spellings.values()]
    .map((m) => {
      // the spelling most entries used; of equals, the one entered first (a Map keeps that order)
      const ranked = [...m.entries()].map((e, i) => ({ e, i })).sort((a, b) => b.e[1] - a.e[1] || a.i - b.i).map((x) => x.e);
      return { name: ranked[0][0], count: ranked.reduce((s, r) => s + r[1], 0), alsoWritten: ranked.slice(1).map((r) => r[0]) };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { ids, clubs, without: ids.filter((id) => !id).length };
}

// ---------------- same-club meetings in a draw ----------------

/** The entry (index into the drawn order) at each bracket position of a knockout for n entries; -1 = a bye. */
export function knockoutPositions(n: number): number[] {
  if (n < 2) return [];
  return seedOrder(nextPowerOfTwo(n)).map((seed) => (seed <= n ? seed - 1 : -1));
}

/**
 * Pairs of entries (indexes into the drawn order) that can meet in round 1, 2, 3 … of a knockout
 * of n entries. Round 1 = the two in one match; round 2 = one from each of the two matches whose
 * winners meet; a bye simply has nobody there.
 */
export function knockoutMeetings(n: number, rounds: number): [number, number][][] {
  const positions = knockoutPositions(n);
  const out: [number, number][][] = [];
  for (let r = 1; r <= rounds; r++) {
    const block = 2 ** r;
    const pairs: [number, number][] = [];
    if (block <= positions.length) {
      for (let start = 0; start < positions.length; start += block) {
        for (let a = start; a < start + block / 2; a++) {
          for (let b = start + block / 2; b < start + block; b++) {
            if (positions[a] >= 0 && positions[b] >= 0) pairs.push([positions[a], positions[b]]);
          }
        }
      }
    }
    out.push(pairs);
  }
  return out;
}

/**
 * Pairs that meet on matchday 1, 2, 3 … of a round robin of n entries drawn in this order — the
 * same circle method as `buildRoundRobin` (lib/league.ts), which a test holds it to.
 */
export function leagueMeetings(n: number, rounds: number): [number, number][][] {
  const size = n % 2 ? n + 1 : n; // an odd league has a rest place
  let rotation = Array.from({ length: size }, (_, i) => (i < n ? i : -1));
  const out: [number, number][][] = [];
  for (let r = 0; r < rounds; r++) {
    const pairs: [number, number][] = [];
    if (r < size - 1) {
      for (let i = 0; i < size / 2; i++) {
        const a = rotation[i];
        const b = rotation[size - 1 - i];
        if (a >= 0 && b >= 0) pairs.push([a, b]);
      }
    }
    out.push(pairs);
    rotation = [rotation[0], rotation[size - 1], ...rotation.slice(1, size - 1)];
  }
  return out;
}

/** How many of these pairs are two entries of one club, round by round. `clubs[i]` = club id of entry i, "" = none. */
export function clashCount(meetings: [number, number][][], clubs: string[]): number[] {
  return meetings.map((pairs) => pairs.reduce((s, [a, b]) => s + (clubs[a] && clubs[a] === clubs[b] ? 1 : 0), 0));
}

const compare = (a: number[], b: number[]) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  }
  return 0;
};

/**
 * A random arrangement of n things that makes `cost` as small as it can find — costs are compared
 * entry by entry, so the first number always matters more than the second. `order[i]` is the thing
 * put in place i. A fresh shuffle each time: random swaps are kept whenever they do not make it
 * worse, from a few different starts.
 */
export function arrange(n: number, cost: (order: number[]) => number[], rng: () => number = Math.random): { order: number[]; cost: number[] } {
  const shuffled = () => {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  if (n < 2) {
    const order = shuffled();
    return { order, cost: cost(order) };
  }
  // many short climbs from different shuffles: one long climb can stop on a draw that no single
  // swap improves although a better one exists
  const climb = Math.min(6000, 150 * n);
  const budget = Math.min(48000, 2400 * n);
  let best: { order: number[]; cost: number[] } | null = null;
  for (let used = 0; used < budget; ) {
    const order = shuffled();
    let c = cost(order);
    used++;
    for (let s = 0; s < climb && c.some(Boolean); s++, used++) {
      const i = Math.floor(rng() * n);
      let j = Math.floor(rng() * (n - 1));
      if (j >= i) j++;
      [order[i], order[j]] = [order[j], order[i]];
      const next = cost(order);
      if (compare(next, c) <= 0) c = next;
      else [order[i], order[j]] = [order[j], order[i]];
    }
    if (!best || compare(c, best.cost) < 0) best = { order: [...order], cost: c };
    if (!best.cost.some(Boolean)) break;
  }
  return best!;
}

export interface Draw<T> {
  /** The entries in drawn order: what `buildKnockoutBracket` / `buildRoundRobin` take */
  teams: T[];
  /** Same-club pairs that meet (league) or can meet (knockout) in round 1 and round 2 */
  sameClub: { round1: number; round2: number };
}

/**
 * Draws the entries of one fixture group. `clubRounds` 0 keeps the order they registered in, as
 * the fixtures always were; 1 mixes them at random with no two of one club in a first-round
 * match where the numbers allow it; 2 also keeps them out of each other's second round (and then,
 * where it costs nothing, the third).
 */
export function drawTeams<T>(
  teams: T[],
  clubs: string[],
  opts: { format: 'knockout' | 'league'; clubRounds: ClubRounds; rng?: () => number }
): Draw<T> {
  const n = teams.length;
  const meetings = opts.format === 'league' ? leagueMeetings(n, 3) : knockoutMeetings(n, 3);
  const depth = opts.clubRounds === 2 ? 3 : 1;
  const costOf = (order: number[]) => clashCount(meetings, order.map((i) => clubs[i]));
  const report = (order: number[]): Draw<T> => {
    const c = costOf(order);
    return { teams: order.map((i) => teams[i]), sameClub: { round1: c[0] || 0, round2: c[1] || 0 } };
  };
  const asRegistered = Array.from({ length: n }, (_, i) => i);
  if (opts.clubRounds === 0 || n < 2) return report(asRegistered);
  return report(arrange(n, (order) => costOf(order).slice(0, depth), opts.rng).order);
}
