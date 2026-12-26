import { NextRequest, NextResponse } from 'next/server';
import { liveMatches } from '@/app/lib/tournamentPublic.server';

export const dynamic = 'force-dynamic';

// Public: the matches of one tournament as they stand right now — status, sets, the points of the
// set in play and winners. The tournament page asks for this every few seconds while a match is
// live; the answer is shared between everyone watching (see lib/tournamentPublic.server.ts).
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const answer = await liveMatches(params.id);
    if (!answer) return NextResponse.json({ success: false, error: 'Tournament not found' }, { status: 404 });
    return NextResponse.json({ success: true, at: answer.at, matches: answer.matches }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Live matches error:', error);
    return NextResponse.json({ success: false, error: 'Could not load the scores' }, { status: 500 });
  }
}
