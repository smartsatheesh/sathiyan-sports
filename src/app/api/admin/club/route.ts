import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/lib/authConfig";
import { connectToMongoose } from "@/app/server/mongodb";
import Club from "@/app/models/Club";
import { ClubError, cleanClubInput, invalidatePublicClub } from "@/app/lib/clubs.server";
import { isClubAdmin } from "@/app/lib/clubs";
import { isClubStaff } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

export const dynamic = "force-dynamic";

// A club admin's own club: profile, UPI, WhatsApp and programme fees
async function ownClub() {
  const session = await getServerSession(authOptions);
  if (!isClubAdmin(session?.user?.role) || !session?.user?.club) return null;
  await connectToMongoose();
  return (Club.findOne as any)({ slug: session.user.club });
}

export async function GET() {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isClubStaff);
  if (!roleCheck.ok) return roleCheck.response!;
  const club = await ownClub();
  if (!club) return NextResponse.json({ success: false, error: "Only club admins have a club here" }, { status: 404 });
  return NextResponse.json({ success: true, club: { ...club.toObject(), logoUrl: club.hasLogo ? `/api/clubs/${club.slug}/logo?v=${new Date(club.updatedAt || 0).getTime()}` : null } });
}

export async function PUT(request: NextRequest) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isClubStaff);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    const club = await ownClub();
    if (!club) throw new ClubError("Club not found", 404);
    Object.assign(club, cleanClubInput(await request.json(), false));
    await club.save();
    invalidatePublicClub(club.slug);
    return NextResponse.json({ success: true, club });
  } catch (error) {
    if (error instanceof ClubError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error("Club settings update failed:", error);
    return NextResponse.json({ success: false, error: "Failed to save" }, { status: 500 });
  }
}
