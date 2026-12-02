import { NextRequest, NextResponse } from "next/server";
import { actorFromSession, addLog, PerfError } from "@/app/lib/performance.server";

export const dynamic = "force-dynamic";

// Log a session or match. Staff entries are approved at once; a member's waits for a coach.
export async function POST(request: NextRequest, { params }: { params: { userId: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  try {
    const log = await addLog(actor, params.userId, body);
    return NextResponse.json({ success: true, log });
  } catch (error) {
    if (error instanceof PerfError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error("Add performance log failed:", error);
    return NextResponse.json({ success: false, error: "Failed to save the entry" }, { status: 500 });
  }
}
