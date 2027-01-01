import { NextResponse } from 'next/server';
import { connectToMongoose } from '@/app/server/mongodb';
import Review from '@/app/models/Review';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

export const dynamic = 'force-dynamic';

export async function GET() {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  await connectToMongoose();
  const reviews = await (Review.find as any)({}).sort({ status: 1, updatedAt: -1 }).limit(200).lean();
  return NextResponse.json({ success: true, reviews });
}
