import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import mongoose from 'mongoose';
import { authOptions } from '@/app/lib/authConfig';
import { connectToMongoose } from '@/app/server/mongodb';
import Expense from '@/app/models/Expense';
import { parseExpense } from '@/app/lib/expenses.server';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

async function guard(id: string) {
  const session = await getServerSession(authOptions);
  if (session?.user?.role !== 'admin') {
    return { error: NextResponse.json({ success: false, error: 'Admin access required' }, { status: 403 }) };
  }
  if (!mongoose.isValidObjectId(id)) {
    return { error: NextResponse.json({ success: false, error: 'Invalid expense' }, { status: 400 }) };
  }
  await connectToMongoose();
  return { session };
}

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  const { error: denied, session } = await guard(params.id);
  if (denied) return denied;

  const existing = await (Expense.findById as any)(params.id).lean();
  if (!existing) return NextResponse.json({ success: false, error: 'Expense not found' }, { status: 404 });

  // Old entries may use a name or category since removed from Settings. Each is kept on its own:
  // changing the amount or the category must not be refused because of an old name, and the
  // other way round. A category only carries over while the entry stays money in / an expense.
  const body = await request.json();
  const sameType = (body.type === 'income' ? 'income' : 'expense') === (existing.type || 'expense');
  const [data, error] = await parseExpense(body, {
    paidBy: body.paidBy === existing.paidBy,
    category: sameType && body.category === existing.category,
  });
  if (error) return NextResponse.json({ success: false, error }, { status: 400 });

  const expense = await (Expense.findByIdAndUpdate as any)(
    params.id,
    { ...data, updatedBy: session!.user.id },
    { new: true }
  );
  return NextResponse.json({ success: true, expense });
}

export async function DELETE(_request: NextRequest, { params }: { params: { id: string } }) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  const { error: denied } = await guard(params.id);
  if (denied) return denied;
  const removed = await (Expense.findByIdAndDelete as any)(params.id);
  if (!removed) return NextResponse.json({ success: false, error: 'Expense not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
