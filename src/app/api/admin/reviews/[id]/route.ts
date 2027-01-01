import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { connectToMongoose } from '@/app/server/mongodb';
import Review from '@/app/models/Review';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

// PATCH { status: 'approved' | 'hidden' } — only approved reviews show on the homepage
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  if (!mongoose.isValidObjectId(params.id)) return NextResponse.json({ success: false, error: 'Invalid review' }, { status: 400 });
  const { status } = await request.json();
  if (!['approved', 'hidden'].includes(status)) return NextResponse.json({ success: false, error: 'Invalid status' }, { status: 400 });
  await connectToMongoose();
  const updated = await (Review.findByIdAndUpdate as any)(params.id, { status }, { new: true });
  if (!updated) return NextResponse.json({ success: false, error: 'Review not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
