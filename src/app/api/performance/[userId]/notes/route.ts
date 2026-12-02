import { NextRequest, NextResponse } from "next/server";
import { actorFromSession, addNote, PerfError } from "@/app/lib/performance.server";

export const dynamic = "force-dynamic";

// Coach feedback or a parent-meeting note on a player's board (staff only).
export async function POST(request: NextRequest, { params }: { params: { userId: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  try {
    const note = await addNote(actor, params.userId, body);
    return NextResponse.json({ success: true, note });
  } catch (error) {
    if (error instanceof PerfError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error("Add performance note failed:", error);
    return NextResponse.json({ success: false, error: "Failed to save the note" }, { status: 500 });
  }
}
