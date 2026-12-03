import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/authConfig';
import { connectToMongoose } from '@/app/server/mongodb';
import User from '@/app/models/User';
import { memberStanding, todayFor } from '@/app/lib/attendance.server';

export const dynamic = 'force-dynamic';

// A signed-in member's own attendance: today's session and their place on the month board.
export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    await connectToMongoose();
    const me = await (User.findById as any)(session.user.id).select('champId name').lean();
    if (!me?.champId) return NextResponse.json({ success: true, champId: null, today: null, standing: null });
    const [today, standing] = await Promise.all([todayFor(me.champId), memberStanding(me.champId)]);
    return NextResponse.json({ success: true, champId: me.champId, today, standing });
  } catch (error) {
    console.error('Attendance me error:', error);
    return NextResponse.json({ success: false, error: 'Could not load your attendance' }, { status: 500 });
  }
}
