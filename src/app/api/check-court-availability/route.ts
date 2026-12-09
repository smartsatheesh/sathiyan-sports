import { NextRequest, NextResponse } from "next/server";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";
import Subscription from "@/app/models/Subscription";
import { getISTDayStart, toISTDateString } from "@/app/lib/istDate";
import { clubFilter, DEFAULT_CLUB } from "@/app/lib/clubs";
import { halfHourLabel, slotIndexes, slotsText } from "@/app/lib/memberSlots";

// How many badminton members train on each court at a time slot *this month*, so a new member
// (or the desk) can pick a court with room. Only current members whose paid membership covers
// some of the current calendar month count — people who left, or who haven't renewed for this
// month, stay out of the numbers, and a renewal puts a member back in. A court takes up to
// COURT_CAPACITY members at any one time: training times are sets of 30-minute slots
// (lib/memberSlots.ts), so each half-hour asked about is counted on its own and a court's figure
// is its busiest half-hour. The registration page won't offer a full court and the desk is asked
// before assigning one. The API itself never blocks (the coach decides batches).
const COURT_CAPACITY = 9;
const COURTS = ["S1", "S2", "S3"];

/** [start, end) of the current IST calendar month and its label ("December 2026"). */
function currentMonth() {
  const today = toISTDateString(new Date());
  const [y, m] = today.split("-").map(Number);
  const start = getISTDayStart(`${today.slice(0, 7)}-01`);
  const end = getISTDayStart(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`);
  const label = start.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return { start, end, label };
}

export async function POST(request: NextRequest) {
  try {
    const { timeSlot: rawTimeSlot, requestedCourt, sport = "Shuttle Badminton", excludeUserId } = await request.json().catch(() => ({}));
    // the half-hours asked about: one of the old 1-hour options, or any set of 30-minute slots
    const wanted = slotIndexes(rawTimeSlot);
    if (!wanted.length) {
      return NextResponse.json(
        { success: false, message: "Time slot is required", canBook: false, availableCourts: [], suggestedCourts: [] },
        { status: 400 }
      );
    }
    const timeSlot = slotsText(rawTimeSlot);
    await connectToMongoose();
    const month = currentMonth();

    // Members with a paid period that overlaps the current month
    const activeIds = await (Subscription.distinct as any)("userId", {
      paymentStatus: "Paid",
      endDate: { $gte: month.start },
      startDate: { $lt: month.end },
    });
    const query: any = {
      ...clubFilter(DEFAULT_CLUB),
      preferredSport: sport,
      selectedCourt: { $in: COURTS },
      subscribed: { $in: ["yes", "Yes"] },
      _id: { $in: activeIds, ...(excludeUserId ? { $ne: excludeUserId } : {}) },
    };
    const members: { selectedCourt?: string; preferredTimeSlot?: string }[] = await (User.find as any)(query).select("selectedCourt preferredTimeSlot").lean();
    // members on each court in each half-hour asked about
    const counts: Record<string, Record<number, number>> = Object.fromEntries(COURTS.map((c) => [c, {}]));
    for (const m of members) {
      const training = new Set(slotIndexes(m.preferredTimeSlot));
      const row = counts[m.selectedCourt || ""];
      if (!row) continue;
      for (const i of wanted) if (training.has(i)) row[i] = (row[i] || 0) + 1;
    }

    const availableCourts = COURTS.map((court) => {
      // the busiest of the half-hours asked about decides whether there is room
      const busiest = wanted.reduce((best, i) => ((counts[court][i] || 0) > (counts[court][best] || 0) ? i : best), wanted[0]);
      const currentBookings = counts[court][busiest] || 0;
      return {
        court,
        currentBookings,
        busiestSlot: wanted.length > 1 && currentBookings > 0 ? slotsText(halfHourLabel(busiest)) : null,
        maxCapacity: COURT_CAPACITY,
        available: currentBookings < COURT_CAPACITY,
        full: currentBookings >= COURT_CAPACITY,
        availableSlots: Math.max(0, COURT_CAPACITY - currentBookings),
      };
    });
    const withRoom = availableCourts.filter((c) => c.available);
    // Every court is listed; the ones with the most room come first
    const suggestedCourts = [...availableCourts].sort((a, b) => a.currentBookings - b.currentBookings).map((c) => c.court);
    const describe = (c: (typeof availableCourts)[number]) => `${c.court} (${c.currentBookings} of ${COURT_CAPACITY})`;
    const allFull = "Please pick another time slot or WhatsApp us.";

    const requested = requestedCourt && COURTS.includes(requestedCourt) ? availableCourts.find((x) => x.court === requestedCourt) : undefined;
    let message: string;
    if (requested) {
      message = requested.full
        ? `Court ${requested.court} is full for ${month.label} at ${timeSlot} — ${requested.currentBookings} of ${COURT_CAPACITY} members.${withRoom.length ? ` Courts with room: ${withRoom.map(describe).join(", ")}.` : ` All three courts are full at this time. ${allFull}`}`
        : `Court ${requested.court} has ${requested.currentBookings} of ${COURT_CAPACITY} members for ${month.label} at ${timeSlot} — ${requested.availableSlots} place${requested.availableSlots === 1 ? "" : "s"} left.`;
    } else if (withRoom.length) {
      message = `Courts with room at ${timeSlot} for ${month.label}: ${withRoom.map(describe).join(", ")}.`;
    } else {
      message = `All three courts are full at ${timeSlot} for ${month.label} (${COURT_CAPACITY} members each). ${allFull}`;
    }

    return NextResponse.json({
      success: true,
      canBook: true,
      month: month.label,
      capacity: COURT_CAPACITY,
      requestedFull: Boolean(requested?.full),
      message,
      availableCourts,
      suggestedCourts,
    });
  } catch (error) {
    console.error("Error checking court availability:", error);
    return NextResponse.json(
      { success: false, message: "Could not check the courts right now. You can still register.", canBook: true, availableCourts: [], suggestedCourts: [] },
      { status: 500 }
    );
  }
}
