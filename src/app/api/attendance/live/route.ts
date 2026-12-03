import { NextResponse } from 'next/server';
import { publicLive } from '@/app/lib/attendance.server';

export const dynamic = 'force-dynamic';

// Public: today's check-in count, who is on the ground (first name + initial) and this
// month's attendance champs for the home page. Cached a minute; never a mobile or ChampID.
export async function GET() {
  try {
    const live = await publicLive();
    return NextResponse.json(
      { success: true, live },
      { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=120' } }
    );
  } catch (error) {
    console.error('Attendance live error:', error);
    return NextResponse.json({ success: false, live: null }, { status: 500 });
  }
}
