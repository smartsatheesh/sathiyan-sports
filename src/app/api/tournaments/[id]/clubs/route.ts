import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { connectToMongoose } from '../../../../server/mongodb';
import Player from '../../../../models/Player';
import { readClubs } from '../../../../lib/draw';

export const dynamic = 'force-dynamic';

// Public: the club names already entered for this tournament — names only — offered on the
// registration form so that the next player of a club picks the spelling the first one used
// (the draw keeps players of one club apart, and reads the club from this field).
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  try {
    if (!mongoose.isValidObjectId(params.id)) return NextResponse.json({ success: true, clubs: [] });
    await connectToMongoose();
    const players = await (Player.find as any)({ tournamentId: params.id }).select('clubName').lean();
    const clubs = readClubs(players.map((p: any) => p.clubName)).clubs.map((c) => c.name.slice(0, 60)).slice(0, 100);
    return NextResponse.json({ success: true, clubs });
  } catch (error) {
    console.error('Tournament clubs error:', error);
    return NextResponse.json({ success: true, clubs: [] });
  }
}
