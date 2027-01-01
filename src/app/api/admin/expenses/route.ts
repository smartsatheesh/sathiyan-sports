import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/authConfig';
import { connectToMongoose } from '@/app/server/mongodb';
import Expense from '@/app/models/Expense';
import { getMonthReport, getRangeReport, getYearReport, parseExpense, rangeError } from '@/app/lib/expenses.server';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

export const dynamic = 'force-dynamic';

// GET ?month=YYYY-MM → that month's entries + summary (money in, spent, net, reserve cash)
// GET ?year=YYYY   → twelve months of in / out / net / reserve for budgeting
// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD → the same report as a month for any dates (no reserve cash)
export async function GET(request: NextRequest) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  const month = request.nextUrl.searchParams.get('month') || '';
  const year = request.nextUrl.searchParams.get('year') || '';
  const from = request.nextUrl.searchParams.get('from') || '';
  const to = request.nextUrl.searchParams.get('to') || '';
  const range = Boolean(from || to);
  if (range) {
    const problem = rangeError(from, to);
    if (problem) return NextResponse.json({ success: false, error: problem }, { status: 400 });
  } else if (year && !/^20\d{2}$/.test(year)) {
    return NextResponse.json({ success: false, error: 'year must be YYYY' }, { status: 400 });
  } else if (!year && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ success: false, error: 'month must be YYYY-MM' }, { status: 400 });
  }
  try {
    await connectToMongoose();
    const report = range ? await getRangeReport(from, to) : year ? await getYearReport(Number(year)) : await getMonthReport(month);
    return NextResponse.json({ success: true, ...report });
  } catch (error) {
    console.error('Expense report failed:', error);
    return NextResponse.json({ success: false, error: 'Failed to load expenses' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  const session = await getServerSession(authOptions);
  if (session?.user?.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Admin access required' }, { status: 403 });
  }
  const [data, error] = await parseExpense(await request.json());
  if (error) return NextResponse.json({ success: false, error }, { status: 400 });

  await connectToMongoose();
  const expense = await (Expense.create as any)({ ...data, createdBy: session.user.id });
  return NextResponse.json({ success: true, expense });
}
