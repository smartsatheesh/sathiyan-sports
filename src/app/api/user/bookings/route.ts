import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/app/lib/authConfig";
import Booking from "@/app/models/Booking";
import { customerBookingFields, ownBookingsFilter } from "@/app/lib/bookingOwner.server";

// Force dynamic rendering for this route
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    // this account's own bookings (lib/bookingOwner.server.ts), with what a customer is shown
    const mine = await ownBookingsFilter(session.user.id);
    if (!mine) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    const bookings = await (Booking.find as any)(mine).select(customerBookingFields).sort({ createdAt: -1 }).lean();

    return NextResponse.json({
      success: true,
      bookings: bookings,
    });
  } catch (error) {
    console.error("Bookings fetch error:", error);
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500 }
    );
  }
}
