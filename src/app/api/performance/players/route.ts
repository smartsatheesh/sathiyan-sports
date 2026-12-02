import { NextRequest, NextResponse } from "next/server";
import { isStaff } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";
import { getPlayersBoard, PerfError } from "@/app/lib/performance.server";

export const dynamic = "force-dynamic";

// Coach's overview: every member with their totals for the period. ?type=day|week|month|year&anchor=YYYY-MM-DD&q=
export async function GET(request: NextRequest) {
  const auth = await requireRole(isStaff);
  if (!auth.ok) return auth.response;
  const p = request.nextUrl.searchParams;
  try {
    const board = await getPlayersBoard(p.get("type") || "week", p.get("anchor") || "", p.get("q") || "");
    return NextResponse.json({ success: true, ...board });
  } catch (error) {
    if (error instanceof PerfError) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error("Players board failed:", error);
    return NextResponse.json({ success: false, error: "Failed to load the board" }, { status: 500 });
  }
}
