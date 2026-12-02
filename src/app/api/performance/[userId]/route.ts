import { NextRequest, NextResponse } from "next/server";
import { actorFromSession, getPlayerBoard, PerfError } from "@/app/lib/performance.server";

export const dynamic = "force-dynamic";

// One player's board for a period: totals, day-by-day rows, entries, attendance and feedback.
// The member sees their own; staff see anyone's. ?type=day|week|month|year&anchor=YYYY-MM-DD
export async function GET(request: NextRequest, { params }: { params: { userId: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  const p = request.nextUrl.searchParams;
  try {
    const board = await getPlayerBoard(actor, params.userId, p.get("type") || "week", p.get("anchor") || "");
    return NextResponse.json({ success: true, ...board });
  } catch (error) {
    if (error instanceof PerfError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error("Player board failed:", error);
    return NextResponse.json({ success: false, error: "Failed to load the board" }, { status: 500 });
  }
}
