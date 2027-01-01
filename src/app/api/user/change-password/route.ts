import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/app/lib/authConfig";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";
import bcrypt from "bcryptjs";
import { passwordError } from "@/app/lib/password";
import { forgetAccountState, newSessionKey } from "@/app/lib/accountState.server";

export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const asText = (value: unknown) => (typeof value === "string" ? value : "");
    const currentPassword = asText(body?.currentPassword);
    const newPassword = asText(body?.newPassword);

    // Validation
    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { message: "Current password and new password are required" },
        { status: 400 }
      );
    }

    // the one password rule of the app (lib/password.ts)
    const problem = passwordError(newPassword);
    if (problem) {
      return NextResponse.json({ message: problem }, { status: 400 });
    }

    await connectToMongoose();

    const user = await (User.findById as any)(session.user.id);

    if (!user) {
      return NextResponse.json({ message: "User not found" }, { status: 404 });
    }

    // Check if user uses credentials provider
    if (user.provider && user.provider !== 'credentials') {
      return NextResponse.json(
        { message: "Password change not available for social login accounts" },
        { status: 400 }
      );
    }

    // Verify current password
    if (!user.password) {
      return NextResponse.json(
        { message: "No password set for this account" },
        { status: 400 }
      );
    }

    const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password);
    
    if (!isCurrentPasswordValid) {
      return NextResponse.json(
        { message: "Current password is incorrect" },
        { status: 400 }
      );
    }

    // Hash new password
    const saltRounds = 12;
    const hashedNewPassword = await bcrypt.hash(newPassword, saltRounds);

    // Update password. The new session key signs out every other device that was signed in
    // with the old password; this device is handed the key and stays signed in (the page passes
    // it to the session with `update({ sessionKey })`).
    const sessionKey = newSessionKey();
    await (User.findByIdAndUpdate as any)(session.user.id, {
      password: hashedNewPassword,
      sessionKey,
    });
    forgetAccountState(session.user.id);

    return NextResponse.json({
      success: true,
      message: "Password changed successfully",
      sessionKey,
    });
  } catch (error) {
    console.error("Password change error:", error);
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500 }
    );
  }
}
