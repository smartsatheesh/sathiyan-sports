import { NextRequest, NextResponse } from 'next/server';
import { canEditTournaments } from "@/app/lib/roles";
import { connectToMongoose } from '../../../../server/mongodb';
import Match from '../../../../models/Match';
import Player from '../../../../models/Player';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../../../lib/authConfig';
import { buildKnockoutBracket, BracketTeam } from '../../../../lib/bracket';
import { buildKnockoutAfterLeague, buildRoundRobin, qualifierCount } from '../../../../lib/league';
import Tournament from '../../../../models/Tournament';
import { defaultClubRounds, sportRules } from '../../../../lib/tournamentSports';
import { PartialDraw, categoryOf, categoryQuery, clubRoundsOf, drawTeams, fixtureNameFor, groupContents, groupNameFor, normalizeGroups, normalizeSeparate, partialDraw, readClubs } from '../../../../lib/draw';
import { forgetLiveMatches } from '@/app/lib/tournamentPublic.server';
import { sessionUser } from '@/app/lib/roles.server';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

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

    const tournamentId = params.id;
    const tournament = await (Tournament.findById as any)(tournamentId).lean();
    if (!tournament) {
      return NextResponse.json({ success: false, error: 'Tournament not found' }, { status: 404 });
    }
    // every sport offers knockout, league and league + knockout; unknown values fall back to knockout
    const format = sportRules(tournament.sport).formats.includes(tournament.format) ? tournament.format : 'knockout';

    // Fetch registered players sorted by registration date (earliest = seed 1)
    const players = await (Player.find as any)({ tournamentId })
      .sort({ registeredAt: 1, createdAt: 1 })
      .lean();

    if (players.length < 2) {
      return NextResponse.json({ success: false, error: 'At least 2 registered players/teams are required' }, { status: 400 });
    }

    const body = await request.json().catch(() => ({}));
    const force = (body as any).force === true;
    const existingCount = await (Match.countDocuments as any)({ tournamentId });
    if (existingCount > 0 && !force) {
      return NextResponse.json({
        success: false,
        error: `${existingCount} matches already exist. Send { "force": true } to regenerate.`,
      }, { status: 409 });
    }
    // Which registered categories play together. The dialog always says ("groups": [] = each
    // category by itself); a request that does not say keeps what this tournament last used.
    const groups = normalizeGroups('groups' in (body as any) ? (body as any).groups : tournament.fixtureGroups);
    // How far one club's players are kept apart: the dialog's choice, else by tournament type
    // (inter-club: first and second round, open: first round). 0 = the order of registration.
    const clubRounds = clubRoundsOf((body as any).clubRounds, defaultClubRounds(tournament));
    const league = format === 'league' || format === 'league_knockout';
    // Spelling variants of one club are read as one club, across the whole tournament
    const clubIds: string[] = readClubs(players.map((p: any) => p.clubName)).ids;
    // Which of those fixtures are drawn for boys and girls separately ("Under 11 · Boys" and
    // "Under 11 · Girls", from the Sex given at registration); the others stay mixed, as fixtures
    // always were. Teams have no boys/girls recorded, so a team sport is never split.
    const rules = sportRules(tournament.sport);
    const fixtureNames = new Set<string>(players.map((p: any) => groupNameFor(p.category, groups)));
    const separate = rules.team
      ? []
      : normalizeSeparate('separate' in (body as any) ? (body as any).separate : tournament.fixtureSeparate).filter((name) => fixtureNames.has(name));
    const groupOf = (p: any) => fixtureNameFor(p, groups, separate);

    // Each fixture group — one registered category, or the categories put together — becomes its
    // own independently-sized bracket or league (Group A, Group B, ...), dynamic to however many
    // teams actually registered.
    const groupNames: string[] = Array.from(new Set(players.map(groupOf))) as string[];
    groupNames.sort((a, b) => a.localeCompare(b));

    // "Only the sets I tick" (`only`: names of sets of fixtures): those sets are drawn and every
    // other set keeps its matches and scores. `partialDraw` adds what cannot be left alone — an
    // existing set that shares entries with a set being drawn is deleted, and its other entries'
    // sets are drawn too. Without `only` everything is replaced, as it always was.
    const only = normalizeSeparate((body as any).only);
    let partial: PartialDraw | null = null;
    let existingSets: string[] = [];
    let firstMatchNumber = 1;
    if (only.length) {
      const existingMatches: any[] = await (Match.find as any)({ tournamentId }).select('category matchNumber').lean();
      existingSets = Array.from(new Set(existingMatches.map((m) => categoryOf(m.category))));
      partial = partialDraw({
        categories: players.map((p: any) => categoryOf(p.category)),
        existing: existingSets,
        planned: groupNames,
        oldPlan: { groups: normalizeGroups(tournament.fixtureGroups), separate: normalizeSeparate(tournament.fixtureSeparate) },
        newPlan: { groups, separate },
        only,
      });
      if (!partial.draw.length) {
        return NextResponse.json({ success: false, error: 'None of the chosen sets of fixtures has registrations to draw' }, { status: 400 });
      }
      // new matches are numbered after the ones that stay (a match finds its next match by number)
      const removed = new Set(partial.remove);
      firstMatchNumber = existingMatches.filter((m) => !removed.has(categoryOf(m.category))).reduce((n, m) => Math.max(n, Number(m.matchNumber) || 0), 0) + 1;
    }

    const allDocs: any[] = [];
    const summary: Array<{
      group: string; category: string; contents: string; teams: number; matches: number; rounds: string[];
      clubs: number; sameClub: { round1: number; round2: number };
    }> = [];
    let matchCursor = firstMatchNumber;

    for (let g = 0; g < groupNames.length; g++) {
      const category = groupNames[g];
      if (partial && !partial.draw.includes(category)) continue;
      const groupLetter = String.fromCharCode(65 + g); // A, B, C, D...
      const contents = groupContents(category, groups);
      const members = players
        .map((p: any, i: number) => ({ p, club: clubIds[i] }))
        .filter(({ p }: any) => groupOf(p) === category);

      // IDs follow the order of registration (A1 registered first), whatever the draw
      const entered: (BracketTeam & { club: string })[] = members.map(({ p, club }: any, idx: number) => ({
        name: p.name,
        partner: p.partnerName || p.partner || '',
        teamId: `${groupLetter}${idx + 1}`,
        club,
      }));
      const clubCount = new Set(entered.map((t) => t.club).filter(Boolean)).size;

      if (entered.length < 2) {
        summary.push({ group: groupLetter, category, contents, teams: entered.length, matches: 0, rounds: [], clubs: clubCount, sameClub: { round1: 0, round2: 0 } });
        continue;
      }

      const drawn = drawTeams(entered, entered.map((t) => t.club), { format: league ? 'league' : 'knockout', clubRounds });
      const teams: BracketTeam[] = drawn.teams.map(({ name, partner, teamId }) => ({ name, partner, teamId }));

      // League formats: everyone plays everyone; league_knockout then adds semi-final/final
      // slots that fill from the league table when the last league match is done.
      let matches: any[];
      if (league) {
        const leagueFixtures = buildRoundRobin(teams, matchCursor, tournament.legs === 2 ? 2 : 1);
        matches = leagueFixtures.matches.map((m) => ({ ...m, nextMatchNumber: null, nextMatchSlot: null }));
        matchCursor = leagueFixtures.nextMatchNumber;
        if (format === 'league_knockout' && teams.length >= 3) {
          const ko = buildKnockoutAfterLeague(qualifierCount(tournament.qualifiers, teams.length), matchCursor);
          matches = matches.concat(ko.matches);
          matchCursor = ko.nextMatchNumber;
        }
      } else {
        const ko = buildKnockoutBracket(teams, matchCursor);
        matches = ko.matches;
        matchCursor = ko.nextMatchNumber;
      }

      for (const m of matches) {
        allDocs.push({
          tournamentId,
          category, // the fixture group this match belongs to (dynamic, based on registrations)
          round: m.round,
          matchNumber: m.matchNumber,
          player1Name: m.player1Name,
          player1Partner: m.player1Partner,
          player1TeamId: m.player1TeamId,
          player2Name: m.player2Name,
          player2Partner: m.player2Partner,
          player2TeamId: m.player2TeamId,
          status: 'scheduled',
          score: { player1Sets: 0, player2Sets: 0, sets: [] },
          nextMatchNumber: m.nextMatchNumber,
          nextMatchSlot: m.nextMatchSlot,
          stage: m.stage || 'knockout',
          player1Seed: m.player1Seed ?? null,
          player2Seed: m.player2Seed ?? null,
        });
      }

      summary.push({
        group: groupLetter,
        category,
        contents,
        teams: teams.length,
        matches: matches.length,
        rounds: Array.from(new Set(matches.map((m: any) => m.round as string))),
        clubs: clubCount,
        sameClub: drawn.sameClub,
      });
    }

    if (allDocs.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'No group has enough teams (min 2) to generate a bracket',
      }, { status: 400 });
    }

    // The old fixtures go only now, when the new ones are ready: a draw that cannot be made
    // (no group with two entries) leaves them as they were
    if (partial) {
      if (partial.remove.length) await (Match.deleteMany as any)({ tournamentId, category: categoryQuery(partial.remove) });
    } else if (existingCount > 0) {
      await (Match.deleteMany as any)({ tournamentId });
    }
    await (Match.insertMany as any)(allDocs);
    forgetLiveMatches(String(tournamentId));
    // Remember the grouping for the next draw and for the group headings (a targeted update:
    // nothing else on the tournament is touched)
    // After a draw of some sets only, the sets that stayed keep the choices they were drawn with.
    const kept = partial ? partial.plan : { groups, separate };
    const keep: Record<string, any> = { $set: {}, $unset: {} };
    if (kept.groups.length) keep.$set.fixtureGroups = kept.groups; else keep.$unset.fixtureGroups = 1;
    if (kept.separate.length) keep.$set.fixtureSeparate = kept.separate; else keep.$unset.fixtureSeparate = 1;
    for (const op of ['$set', '$unset']) if (!Object.keys(keep[op]).length) delete keep[op];
    await (Tournament.updateOne as any)({ _id: tournament._id }, keep);

    const drawnGroups = summary.filter((s) => s.matches > 0);
    const stayed = partial ? existingSets.filter((e) => !partial!.remove.includes(e)) : [];
    const round1 = drawnGroups.reduce((n, s) => n + s.sameClub.round1, 0);
    const round2 = drawnGroups.reduce((n, s) => n + s.sameClub.round2, 0);
    const firstRound = league ? 'matchday 1' : 'the first round';
    const secondRound = league ? 'matchday 2' : 'the second round';
    const meet = (n: number, where: string) => `${n} same-club ${n === 1 ? 'match' : 'matches'} left in ${where}`;
    const clubNote = !drawnGroups.some((s) => s.clubs > 0)
      ? ''
      : clubRounds === 0
        ? ' Drawn in the order of registration; clubs were not looked at.'
        : clubRounds === 1
          ? round1 ? ` ${meet(round1, firstRound)} (not enough other clubs).` : ` No two of the same club meet in ${firstRound}.`
          : round1 || round2
            ? ` ${[round1 ? meet(round1, firstRound) : '', round2 ? `${round2} possible same-club ${round2 === 1 ? 'meeting' : 'meetings'} left in ${secondRound}` : ''].filter(Boolean).join(', ')} (not enough other clubs).`
            : ` No two of the same club meet in ${firstRound} or ${secondRound}.`;

    return NextResponse.json({
      success: true,
      message: `Generated ${allDocs.length} matches across ${drawnGroups.length} group(s).${stayed.length ? ` The other ${stayed.length} group${stayed.length === 1 ? ' was' : 's were'} left as ${stayed.length === 1 ? 'it is' : 'they are'}.` : ''}${clubNote}`,
      matchesCreated: allDocs.length,
      groups: summary,
      fixtureGroups: kept.groups,
      fixtureSeparate: kept.separate,
      // a draw of some sets only: what was drawn, what was deleted for it, what stayed
      ...(partial && { partial: { drawn: partial.draw, removed: partial.remove, stayed } }),
      clubRounds,
      sameClub: { round1, round2 },
    });
  } catch (error) {
    console.error('Generate fixtures error:', error);
    return NextResponse.json({ success: false, error: 'Failed to generate fixtures' }, { status: 500 });
  }
}

