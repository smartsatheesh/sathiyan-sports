import { NextResponse } from 'next/server';
import { requireRole } from '@/app/lib/roles.server';
import { isStaff } from '@/app/lib/roles';
import { isMonth } from '@/app/lib/attendance';
import { getMonthBoard } from '@/app/lib/attendance.server';

export const dynamic = 'force-dynamic';

// Staff: the month's attendance board — days, streaks, full attendance — with full names.
export async function GET(request: Request) {
  const auth = await requireRole(isStaff);
  if (!auth.ok) return auth.response;
  try {
    const month = new URL(request.url).searchParams.get('month');
    const board = await getMonthBoard(isMonth(month) ? month : undefined);
    return NextResponse.json({ success: true, board });
  } catch (error: any) {
    console.error('Attendance board error:', error);
    return NextResponse.json({ success: false, error: 'Could not load the attendance board' }, { status: 500 });
  }
}
