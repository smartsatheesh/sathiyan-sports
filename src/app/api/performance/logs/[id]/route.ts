import { NextRequest, NextResponse } from "next/server";
import { actorFromSession, deleteLog, PerfError, updateLog } from "@/app/lib/performance.server";

export const dynamic = "force-dynamic";

const fail = (error: unknown, what: string) => {
  if (error instanceof PerfError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  console.error(`${what} failed:`, error);
  return NextResponse.json({ success: false, error: `Failed to ${what.toLowerCase()}` }, { status: 500 });
};

// Staff: approve / reject / correct an entry. Member: edit their own entry while it is pending.
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  try {
    const log = await updateLog(actor, params.id, body);
    return NextResponse.json({ success: true, log });
  } catch (error) {
    return fail(error, "Update the entry");
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const actor = await actorFromSession();
  if (!actor) return NextResponse.json({ success: false, error: "Please log in" }, { status: 401 });
  try {
    await deleteLog(actor, params.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return fail(error, "Remove the entry");
  }
}
