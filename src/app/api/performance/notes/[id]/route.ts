import { NextRequest, NextResponse } from "next/server";
import { actorFromSession, deleteNote, PerfError, replyNote } from "@/app/lib/performance.server";

export const dynamic = "force-dynamic";

const fail = (error: unknown, what: string) => {
  if (error instanceof PerfError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  console.error(`${what} failed:`, error);
  return NextResponse.json({ success: false, error: `Failed to ${what.toLowerCase()}` }, { status: 500 });
};

// Reply under a feedback / parent-meeting note: the member (or parent on their account) and staff.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  try {
    const note = await replyNote(actor, params.id, body?.text);
    return NextResponse.json({ success: true, note });
  } catch (error) {
    return fail(error, "Save the reply");
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  try {
    await deleteNote(actor, params.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return fail(error, "Remove the note");
  }
}
