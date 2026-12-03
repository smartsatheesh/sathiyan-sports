import { NextResponse } from 'next/server';
import { isYmd, istToday } from '@/app/lib/attendance';
import { dayStats } from '@/app/lib/attendance.server';

export const dynamic = 'force-dynamic';

// Staff: one day's live picture — who is on the ground, every session with the member's
// name, the week's head count and the busy hours. Reading never closes anyone's session;
// the midnight cron and the "Auto logout" button do that.
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const param = url.searchParams.get('date');
    const date = isYmd(param) ? param : istToday();
    const data = await dayStats(date);
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    console.error('Get attendance stats error:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Failed to fetch attendance statistics',
        error: error.message
      },
      { status: 500 }
    );
  }
}
