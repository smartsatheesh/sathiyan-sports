import { NextRequest, NextResponse } from 'next/server';
import { canEditTournaments, canScoreMatches } from '@/app/lib/roles';
import { connectToMongoose } from '../../../../../server/mongodb';
import Match from '../../../../../models/Match';
import Tournament from '../../../../../models/Tournament';
import { sportRules } from '../../../../../lib/tournamentSports';
import { cleanSets, fileLiveSet, setsWon, winnerSide } from '../../../../../lib/liveScore';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../../../../lib/authConfig';
import { seedKnockoutFromLeague } from '../../../../../lib/leagueSeeding.server';
import { sessionUser } from '@/app/lib/roles.server';
import { forgetLiveMatches } from '@/app/lib/tournamentPublic.server';
import { isOwner, isStaff } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

/** Fixture details only the owner may change; everything else on a match is the score sheet. */
const FIXTURE_FIELDS = ['round', 'matchNumber', 'player1Name', 'player2Name', 'player1Partner', 'player2Partner', 'courtNumber', 'scheduledTime'];

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string; matchId: string } }
) {
  try {
    await connectToMongoose();

    const match = await (Match.findById as any)(params.matchId)
      .populate('player1Id player2Id', 'name partner userId')
      .populate('winner', 'name partner');

    if (!match) {
      return NextResponse.json(
        { success: false, error: 'Match not found' },
        { status: 404 }
      );
    }

    if (match.tournamentId.toString() !== params.id) {
      return NextResponse.json(
        { success: false, error: 'Match does not belong to this tournament' },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      data: match
    });

  } catch (error) {
    console.error('Get match error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch match'
      },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string; matchId: string } }
) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isStaff);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    // ---------------------------------------------------------
    // 1. Check authentication
    // ---------------------------------------------------------
    const session = await getServerSession(authOptions);

    if (!session?.user) {
      return NextResponse.json(
        {
          success: false,
          error: 'Authentication required'
        },
        { status: 401 }
      );
    }

    // ---------------------------------------------------------
    // 2. Connect to database
    // ---------------------------------------------------------
    await connectToMongoose();

    // ---------------------------------------------------------
    // 3. Check staff access: a coach enters scores, the owner can also change the fixture
    // ---------------------------------------------------------
    const User = (await import('../../../../../models/User')).default;

    const user = await sessionUser(session);

    if (!user || !canScoreMatches(user.role)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Staff access required'
        },
        { status: 403 }
      );
    }
    const scoreOnly = !canEditTournaments(user.role);

    // ---------------------------------------------------------
    // 4. Find the match
    // ---------------------------------------------------------
    const match = await (Match.findById as any)(params.matchId);

    if (!match) {
      return NextResponse.json(
        {
          success: false,
          error: 'Match not found'
        },
        { status: 404 }
      );
    }

    // ---------------------------------------------------------
    // 5. Make sure match belongs to tournament
    // ---------------------------------------------------------
    if (match.tournamentId.toString() !== params.id) {
      return NextResponse.json(
        {
          success: false,
          error: 'Match does not belong to this tournament'
        },
        { status: 400 }
      );
    }

    // ---------------------------------------------------------
    // 6. Read request body
    // ---------------------------------------------------------
    const body = await request.json();
    const wasStatus = match.status;

    // A coach only records the game: who plays, when and where (and cancelling a match)
    // stay with the owner, so those fields are dropped from a coach's request.
    if (scoreOnly) {
      for (const field of FIXTURE_FIELDS) delete body[field];
      if (body.status === 'cancelled') delete body.status;
    }

    const {
      round,
      matchNumber,

      player1Name,
      player2Name,
      player1Partner,
      player2Partner,

      status,
      score,

      winner,
      winnerName,

      duration,
      notes,
      liveScore,

      courtNumber,
      scheduledTime
    } = body;

    // ---------------------------------------------------------
    // 7. UPDATE ROUND
    // ---------------------------------------------------------
    if (round !== undefined) {
      match.round = round;
    }

    // ---------------------------------------------------------
    // 8. UPDATE MATCH NUMBER
    // ---------------------------------------------------------
    if (matchNumber !== undefined) {
      match.matchNumber = matchNumber;
    }

    // ---------------------------------------------------------
    // 9. UPDATE PLAYER 1 NAME
    // ---------------------------------------------------------
    if (player1Name !== undefined) {
      match.player1Name = player1Name;
    }

    // ---------------------------------------------------------
    // 10. UPDATE PLAYER 2 NAME
    // ---------------------------------------------------------
    if (player2Name !== undefined) {
      match.player2Name = player2Name;
    }

    // ---------------------------------------------------------
    // 11. UPDATE PLAYER 1 PARTNER
    // ---------------------------------------------------------
    if (player1Partner !== undefined) {
      match.player1Partner = player1Partner;
    }

    // ---------------------------------------------------------
    // 12. UPDATE PLAYER 2 PARTNER
    // ---------------------------------------------------------
    if (player2Partner !== undefined) {
      match.player2Partner = player2Partner;
    }

    // ---------------------------------------------------------
    // 13. UPDATE STATUS
    // ---------------------------------------------------------
    if (status !== undefined) {
      match.status = status;
    }

    // ---------------------------------------------------------
    // 14. UPDATE SCORE
    // ---------------------------------------------------------
    if (score !== undefined) {
      match.score = {
        ...(match.score || {}),
        ...score
      };
    }

    // ---------------------------------------------------------
    // 15. UPDATE WINNER ID
    // ---------------------------------------------------------
    if (winner !== undefined) {
      match.winner = winner;
    }

    // ---------------------------------------------------------
    // 16. UPDATE WINNER NAME
    // ---------------------------------------------------------
    if (winnerName !== undefined) {
      match.winnerName = winnerName;
    }

    // ---------------------------------------------------------
    // 17. UPDATE DURATION
    // ---------------------------------------------------------
    if (duration !== undefined) {
      match.duration = duration;
    }

    // ---------------------------------------------------------
    // 18. UPDATE NOTES
    // ---------------------------------------------------------
    if (notes !== undefined) {
      match.notes = notes;
    }

    // ---------------------------------------------------------
    // 19. UPDATE LIVE SCORE
    // ---------------------------------------------------------
    if (liveScore !== undefined) {
      match.liveScore = {
        ...(match.liveScore || {}),
        ...liveScore
      };
    }

    // ---------------------------------------------------------
    // 20. UPDATE COURT NUMBER
    // ---------------------------------------------------------
    if (courtNumber !== undefined) {
      match.courtNumber = courtNumber;
    }

    // ---------------------------------------------------------
    // 21. UPDATE SCHEDULED TIME
    // ---------------------------------------------------------
    if (scheduledTime !== undefined) {
      match.scheduledTime = scheduledTime
        ? new Date(scheduledTime)
        : null;
    }

    // ---------------------------------------------------------
    // 22. Automatically mark completed when winner exists
    // ---------------------------------------------------------
    if (
      winnerName !== undefined &&
      winnerName !== null &&
      winnerName !== ''
    ) {
      match.status = 'completed';
    }

    // ---------------------------------------------------------
    // 22b. A FINISHED MATCH: its points become the set, and the score names the winner
    //
    // Scored point by point, a match has the finished sets in `score.sets` and the set being
    // played in `liveScore`. Nobody should type that last set again, and a final that is over
    // must have a winner, so for sports scored in sets:
    //  - a caller that only says "completed" (or names the winner) gets the live points filed
    //    as their set; a caller that sends the set list has decided what the sets are (the
    //    scoring sheet shows them before saving), so that list is left exactly as sent;
    //  - with no winner named, whoever won more sets is the winner.
    // ---------------------------------------------------------
    let derivedWinner = '';
    if (match.status === 'completed') {
      const tournament = await (Tournament.findById as any)(params.id).select('sport').lean();
      if (sportRules(tournament?.sport).scoring === 'sets') {
        if (wasStatus === 'live' && score?.sets === undefined) {
          const sets = fileLiveSet(cleanSets(match.score?.sets), match.liveScore);
          if (sets.length) match.score = { ...setsWon(sets), sets };
        }
        if (!match.winnerName) {
          const side = winnerSide(cleanSets(match.score?.sets));
          const name = side === 'player1' ? match.player1Name : side === 'player2' ? match.player2Name : '';
          if (name && name !== 'TBD') {
            match.winnerName = name;
            derivedWinner = name;
          }
        }
      }
      // the points of a set in play mean nothing once the match is over
      match.liveScore = undefined;
    }

    // ---------------------------------------------------------
    // 23. SAVE CURRENT MATCH FIRST
    // ---------------------------------------------------------
    await match.save();

    // the public page's copy of this tournament is a few seconds old at most: drop it now
    forgetLiveMatches(params.id);

    // ---------------------------------------------------------
    // 24. ADVANCE WINNER TO NEXT MATCH
    // ---------------------------------------------------------
    // the winner named in the request, or the one the score has just named
    const winnerNow: string =
      winnerName !== undefined && winnerName !== null && winnerName !== '' ? winnerName : derivedWinner;

    if (winnerNow && match.nextMatchNumber) {
      const nextMatch = await (Match.findOne as any)({
        tournamentId: match.tournamentId,
        matchNumber: match.nextMatchNumber
      });

      if (nextMatch) {
        const slot = match.nextMatchSlot;

        // -----------------------------------------------------
        // Determine winner partner
        //
        // IMPORTANT:
        // We use the UPDATED player names/partners from `match`
        // -----------------------------------------------------
        let winnerPartner = '';

        if (winnerNow === match.player1Name) {
          winnerPartner = match.player1Partner || '';
        } else if (winnerNow === match.player2Name) {
          winnerPartner = match.player2Partner || '';
        }

        // -----------------------------------------------------
        // Put winner into correct slot
        // -----------------------------------------------------
        if (slot === 'player1') {
          nextMatch.player1Name = winnerNow;
          nextMatch.player1Partner = winnerPartner;
        } else if (slot === 'player2') {
          nextMatch.player2Name = winnerNow;
          nextMatch.player2Partner = winnerPartner;
        }

        await nextMatch.save();

        console.log(
          `Bracket advanced: ${winnerNow} -> Match ${match.nextMatchNumber} (${slot})`
        );
      } else {
        console.warn(
          `Next match not found: ${match.nextMatchNumber}`
        );
      }
    }

    // ---------------------------------------------------------
    // 24b. LEAGUE RESULT: fill the semi-finals/final from the table when the league is done
    // ---------------------------------------------------------
    if (match.stage === 'league') {
      await seedKnockoutFromLeague(params.id, match.category);
    }

    // ---------------------------------------------------------
    // 25. GET UPDATED MATCH WITH POPULATED DATA
    // ---------------------------------------------------------
    const updatedMatch = await (Match.findById as any)(
      params.matchId
    )
      .populate(
        'player1Id player2Id',
        'name partner userId'
      )
      .populate(
        'winner',
        'name partner'
      );

    // ---------------------------------------------------------
    // 26. RETURN SUCCESS
    // ---------------------------------------------------------
    return NextResponse.json({
      success: true,
      data: updatedMatch,
      message: 'Match updated successfully'
    });

  } catch (error) {
    console.error('Update match error:', error);

    return NextResponse.json(
      {
        success: false,
        error: 'Failed to update match',
        details:
          error instanceof Error
            ? error.message
            : String(error)
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string; matchId: string } }
) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    const session = await getServerSession(authOptions);
    
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'Authentication required' },
        { status: 401 }
      );
    }

    await connectToMongoose();
    const User = (await import('../../../../../models/User')).default;
    const user = await sessionUser(session);
    
    if (!user || !canEditTournaments(user.role)) {
      return NextResponse.json(
        { success: false, error: 'Admin access required' },
        { status: 403 }
      );
    }

    const match = await (Match.findById as any)(params.matchId);

    if (!match) {
      return NextResponse.json(
        { success: false, error: 'Match not found' },
        { status: 404 }
      );
    }

    if (match.tournamentId.toString() !== params.id) {
      return NextResponse.json(
        { success: false, error: 'Match does not belong to this tournament' },
        { status: 400 }
      );
    }

    await (Match.findByIdAndDelete as any)(params.matchId);

    return NextResponse.json({
      success: true,
      message: 'Match deleted successfully'
    });

  } catch (error) {
    console.error('Delete match error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to delete match'
      },
      { status: 500 }
    );
  }
}