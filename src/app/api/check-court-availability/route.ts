import { NextRequest, NextResponse } from "next/server";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";

// How many badminton members already train on each court at a time slot, so a new member
// (or the desk) can pick a court with room. This is guidance, never a block: the coach decides
// batches, so registration goes through whatever the numbers say. Only current members count
// (subscribed = yes) — people who left stay out of the numbers.
const COMFORTABLE_BATCH = 6; // members per court per slot before we call it busy
const COURTS = ["S1", "S2", "S3"];

// "5:00 AM - 6:00 AM" → "05:00 AM - 06:00 AM", the format stored on members
function normalizeTimeSlot(timeSlot: string): string {
  if (!timeSlot) return timeSlot;
  return timeSlot.replace(/\b(\d):/g, "0$1:");
}

export async function POST(request: NextRequest) {
  try {
    const { timeSlot, requestedCourt, sport = "Shuttle Badminton", excludeUserId } = await request.json().catch(() => ({}));
    if (!timeSlot) {
      return NextResponse.json(
        { success: false, message: "Time slot is required", canBook: false, availableCourts: [], suggestedCourts: [] },
        { status: 400 }
      );
    }
    await connectToMongoose();

    const query: any = {
      preferredSport: sport,
      preferredTimeSlot: normalizeTimeSlot(timeSlot),
      selectedCourt: { $in: COURTS },
      subscribed: { $in: ["yes", "Yes"] },
    };
    if (excludeUserId) query._id = { $ne: excludeUserId };

    const counts = await (User.aggregate as any)([{ $match: query }, { $group: { _id: "$selectedCourt", n: { $sum: 1 } } }]);
    const byCourt: Record<string, number> = Object.fromEntries(counts.map((c: any) => [c._id, c.n]));

    const availableCourts = COURTS.map((court) => {
      const currentBookings = byCourt[court] || 0;
      return {
        court,
        currentBookings,
        maxCapacity: COMFORTABLE_BATCH,
        available: currentBookings < COMFORTABLE_BATCH,
        availableSlots: Math.max(0, COMFORTABLE_BATCH - currentBookings),
      };
    });
    const withRoom = availableCourts.filter((c) => c.available);
    // Every court can be chosen; the ones with room come first
    const suggestedCourts = [...availableCourts].sort((a, b) => a.currentBookings - b.currentBookings).map((c) => c.court);
    const describe = (c: (typeof availableCourts)[number]) => `${c.court} (${c.currentBookings} member${c.currentBookings === 1 ? "" : "s"})`;

    let message: string;
    if (requestedCourt && COURTS.includes(requestedCourt)) {
      const c = availableCourts.find((x) => x.court === requestedCourt)!;
      message = c.available
        ? `Court ${c.court} has ${c.currentBookings} member${c.currentBookings === 1 ? "" : "s"} at ${timeSlot} — room for more.`
        : `Court ${c.court} already has ${c.currentBookings} members at ${timeSlot}.${withRoom.length ? ` Courts with room: ${withRoom.map(describe).join(", ")}.` : ""} You can still register; the coach will place you in a batch.`;
    } else if (withRoom.length) {
      message = `Courts with room at ${timeSlot}: ${withRoom.map(describe).join(", ")}.`;
    } else {
      message = `All three courts already have ${COMFORTABLE_BATCH} or more members at ${timeSlot}. You can still register — the coach will place you in a batch.`;
    }

    return NextResponse.json({ success: true, canBook: true, message, availableCourts, suggestedCourts });
  } catch (error) {
    console.error("Error checking court availability:", error);
    return NextResponse.json(
      { success: false, message: "Could not check the courts right now. You can still register.", canBook: true, availableCourts: [], suggestedCourts: [] },
      { status: 500 }
    );
  }
}
