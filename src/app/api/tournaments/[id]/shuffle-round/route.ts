import { NextRequest, NextResponse } from 'next/server';
import { canEditTournaments } from "@/app/lib/roles";
import { connectToMongoose } from '../../../../server/mongodb';
import Match from '../../../../models/Match';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../../../lib/authConfig';
import { sessionUser } from '@/app/lib/roles.server';
import Player from '../../../../models/Player';
import Tournament from '../../../../models/Tournament';
import { arrange, readClubs } from '../../../../lib/draw';
import { defaultClubRounds } from '../../../../lib/tournamentSports';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

const known = (name?: string | null) => Boolean(name) && name !== 'TBD';
const teamKey = (name?: string | null, partner?: string | null) => `${String(name || '').trim().toLowerCase()}|${String(partner || '').trim().toLowerCase()}`;

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    await connectToMongoose();
    const User = (await import('../../../../models/User')).default;
    const user = await sessionUser(session);
    if (!user || !canEditTournaments(user.role)) {
      return NextResponse.json({ success: false, error: 'Admin access required' }, { status: 403 });
    }

    const { round, category } = await request.json();
    if (!round) {
      return NextResponse.json({ success: false, error: 'Round is required' }, { status: 400 });
    }

    const tournamentId = params.id;
    const query: Record<string, any> = { tournamentId, round };
    if (category) query.category = category;
    const roundMatches = await (Match.find as any)(query).sort({ matchNumber: 1 });

    if (roundMatches.length === 0) {
      return NextResponse.json({ success: false, error: 'No matches found for this round' }, { status: 404 });
    }

    // Refuse to shuffle a round that has already started or finished — reseeding
    // live/completed results would corrupt scores and bracket advancement.
    const started = roundMatches.filter((m: any) => m.status === 'live' || m.status === 'completed');
    if (started.length > 0) {
      return NextResponse.json({
        success: false,
        error: `Cannot shuffle: ${started.length} match(es) in this round have already started or completed.`,
      }, { status: 409 });
    }

    // Collect known (non-TBD) team slots from both sides of every match in the round.
    // TBD slots are winner-advancement placeholders and are left untouched.
    type Slot = { name: string; partner: string; teamId: string };
    const slots: Slot[] = [];
    for (const m of roundMatches) {
      if (m.player1Name && m.player1Name !== 'TBD') {
        slots.push({ name: m.player1Name, partner: m.player1Partner || '', teamId: m.player1TeamId || '' });
      }
      if (m.player2Name && m.player2Name !== 'TBD') {
        slots.push({ name: m.player2Name, partner: m.player2Partner || '', teamId: m.player2TeamId || '' });
      }
    }

    if (slots.length < 2) {
      return NextResponse.json({ success: false, error: 'Not enough known teams in this round to shuffle' }, { status: 400 });
    }

    // A reshuffle is a fresh random draw of the round that keeps the tournament's promise about
    // clubs: no two of one club in the same match, and in an inter-club tournament not in the two
    // matches whose winners meet next either — as far as the numbers allow.
    const [tournament, players] = await Promise.all([
      (Tournament.findById as any)(tournamentId).select('competition').lean(),
      (Player.find as any)({ tournamentId }).select('name partnerName partner clubName').lean(),
    ]);
    const clubRounds = defaultClubRounds(tournament);
    const clubIds = readClubs(players.map((p: any) => p.clubName)).ids;
    const byTeam = new Map<string, string>();
    const byName = new Map<string, string>();
    players.forEach((p: any, i: number) => {
      byTeam.set(teamKey(p.name, p.partnerName || p.partner), clubIds[i]);
      if (!byName.has(teamKey(p.name))) byName.set(teamKey(p.name), clubIds[i]);
    });
    const clubOf = (name?: string | null, partner?: string | null) => byTeam.get(teamKey(name, partner)) ?? byName.get(teamKey(name)) ?? '';
    const clubs = slots.map((sl) => clubOf(sl.name, sl.partner));

    // Places in the round, in the order the slots were collected: which share a match, and which
    // sit in the two matches that feed one next match (or face a team already waiting there)
    const places: number[][] = []; // per match: its places
    let place = 0;
    for (const m of roundMatches) {
      const mine: number[] = [];
      if (known(m.player1Name)) mine.push(place++);
      if (known(m.player2Name)) mine.push(place++);
      places.push(mine);
    }
    const sameMatch: [number, number][] = places.filter((p) => p.length === 2).map((p) => [p[0], p[1]]);
    const nextRound: [number, number][] = [];
    const waiting: [number, string][] = []; // a place against the club of a team already in the next match
    if (clubRounds === 2) {
      const feeders = new Map<number, number[]>(); // next match number → indexes of the round's matches
      roundMatches.forEach((m: any, i: number) => {
        if (m.nextMatchNumber) feeders.set(m.nextMatchNumber, [...(feeders.get(m.nextMatchNumber) || []), i]);
      });
      const nextMatches = feeders.size
        ? await (Match.find as any)({ tournamentId, matchNumber: { $in: [...feeders.keys()] } }).lean()
        : [];
      for (const [number, list] of feeders) {
        if (list.length >= 2) {
          for (const a of places[list[0]]) for (const b of places[list[1]]) nextRound.push([a, b]);
          continue;
        }
        // the other side of the next match is not from this round: a team with a bye may be there
        const next = nextMatches.find((n: any) => n.matchNumber === number);
        const other = roundMatches[list[0]].nextMatchSlot === 'player1' ? 'player2' : 'player1';
        const club = next && known(next[`${other}Name`]) ? clubOf(next[`${other}Name`], next[`${other}Partner`]) : '';
        if (club) for (const a of places[list[0]]) waiting.push([a, club]);
      }
    }
    const same = (a: string, b: string) => (a && a === b ? 1 : 0);
    const cost = (order: number[]) => {
      const at = (p: number) => clubs[order[p]];
      const first = sameMatch.reduce((n, [a, b]) => n + same(at(a), at(b)), 0);
      if (clubRounds !== 2) return [first];
      return [first, nextRound.reduce((n, [a, b]) => n + same(at(a), at(b)), 0) + waiting.reduce((n, [a, club]) => n + same(at(a), club), 0)];
    };
    const drawn = arrange(slots.length, cost);
    const shuffled = drawn.order.map((i) => slots[i]);
    let cursor = 0;
    for (const m of roundMatches) {
      const hasP1 = known(m.player1Name);
      const hasP2 = known(m.player2Name);
      if (hasP1) {
        const s = shuffled[cursor++];
        m.player1Name = s.name;
        m.player1Partner = s.partner;
        m.player1TeamId = s.teamId;
      }
      if (hasP2) {
        const s = shuffled[cursor++];
        m.player2Name = s.name;
        m.player2Partner = s.partner;
        m.player2TeamId = s.teamId;
      }
      await m.save();
    }
    const clubNote = !clubs.some(Boolean)
      ? ''
      : drawn.cost[0]
        ? ` ${drawn.cost[0]} ${drawn.cost[0] === 1 ? 'match has' : 'matches have'} two of the same club (not enough other clubs).`
        : drawn.cost[1]
          ? ' No two of the same club meet in this round; some can still meet in the next.'
          : ' No two of the same club meet.';

    return NextResponse.json({
      success: true,
      message: `Reshuffled ${slots.length} teams across ${roundMatches.length} matches in ${category ? `${category} — ` : ''}${round}.${clubNote}`,
      sameClub: { round1: drawn.cost[0] || 0, round2: drawn.cost[1] || 0 },
    });
  } catch (error) {
    console.error('Shuffle round error:', error);
    return NextResponse.json({ success: false, error: 'Failed to shuffle round' }, { status: 500 });
  }
}
