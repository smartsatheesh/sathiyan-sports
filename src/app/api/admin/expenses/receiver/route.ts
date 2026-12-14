import { NextRequest, NextResponse } from 'next/server';
import { connectToMongoose } from '@/app/server/mongodb';
import { isOwner } from '@/app/lib/roles';
import { requireRole } from '@/app/lib/roles.server';
import { setReceivers } from '@/app/lib/expenses.server';

// POST { items: [{ kind: 'fee' | 'booking', id }], receivedBy } — the owner names who received
// fee payments / paid bookings that have no receiver yet (the "Not recorded" line on the Money
// page). Only a missing name is filled in; a recorded one is changed on the fee board or in the
// booking editor.
export async function POST(request: NextRequest) {
  const auth = await requireRole(isOwner);
  if (!auth.ok) return auth.response;
  await connectToMongoose();
  const body = await request.json().catch(() => ({}));
  const [updated, error] = await setReceivers(body.items, body.receivedBy);
  if (error) return NextResponse.json({ success: false, error }, { status: 400 });
  return NextResponse.json({ success: true, updated });
}
