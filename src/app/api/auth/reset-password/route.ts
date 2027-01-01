import { NextRequest, NextResponse } from "next/server";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";
import { hashResetToken } from "@/app/lib/resetToken.server";
import bcrypt from "bcryptjs";
import { passwordError } from "@/app/lib/password";
import { forgetAccountState, newSessionKey } from "@/app/lib/accountState.server";

export async function POST(request: NextRequest) {
  try {
    const { token, password, resetToken, newPassword } = await request.json();
    
    // Support both parameter names for compatibility. Both are plain text, whatever is sent.
    const asText = (value: unknown) => (typeof value === "string" ? value : "");
    const finalToken = asText(resetToken) || asText(token);
    const finalPassword = asText(newPassword) || asText(password);

    if (!finalToken || !finalPassword) {
      return NextResponse.json(
        { success: false, message: "Token and password are required" },
        { status: 400 }
      );
    }

    // The same rule as registration and "change password" (lib/password.ts), which is also what
    // the reset page says and checks before sending
    const problem = passwordError(finalPassword);
    if (problem) {
      return NextResponse.json({ success: false, message: problem }, { status: 400 });
    }

    await connectToMongoose();

    const user = await (User.findOne as any)({
      resetPasswordToken: hashResetToken(finalToken),
      resetPasswordExpires: { $gt: new Date() }, // Check if token hasn't expired
    });

    if (!user) {
      return NextResponse.json(
        // `code` tells the page this is about the link, not about the password typed
        { success: false, code: "invalid_link", message: "This reset link is invalid or has expired. Please request a new one." },
        { status: 400 }
      );
    }

    // Hash the new password
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(finalPassword, saltRounds);

    // Update password and clear reset token fields
    await (User.findByIdAndUpdate as any)(user._id, {
      // a new session key: whoever was signed in with the old password is signed out
      $set: { password: hashedPassword, sessionKey: newSessionKey(), updatedAt: new Date() },
      $unset: { resetPasswordToken: 1, resetPasswordExpires: 1, resetRequestedAt: 1 },
    });
    forgetAccountState(user._id);

    console.log(`✅ Password reset successful for account ${user.champId || user._id}`);

    return NextResponse.json({
      success: true,
      message: "Password has been reset successfully. You can now login with your new password.",
    });
  } catch (error) {
    console.error("Password reset error:", error);
    return NextResponse.json(
      { success: false, message: "Internal server error. Please try again." },
      { status: 500 }
    );
  }
}
