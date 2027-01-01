import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/app/lib/authConfig";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    await connectToMongoose();

    const user = await (User.findById as any)(session.user.id).select(
      "-password -__v"
    );

    if (!user) {
      return NextResponse.json({ message: "User not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        champId: user.champId || null,
        champType: user.champType,
        dateOfBirth: user.dateOfBirth || null,
        role: user.role,
        provider: user.provider || 'credentials',
        emailVerified: user.emailVerified || false,
        mobileVerified: user.mobileVerified || false,
        createdAt: user.createdAt,
        preferredSport: user.preferredSport,
        subscriptionType: user.subscriptionType,
        selectedCourt: user.selectedCourt,
        status: user.status,
        paymentStatus: user.paymentStatus,
      },
    });
  } catch (error) {
    console.error("Profile fetch error:", error);
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    
    if (!session?.user?.id) {
      return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    // each is a short piece of text, whatever is sent
    const asText = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const name = asText(body.name);
    const mobile = asText(body.mobile);
    // Email is optional (members sign in with their mobile number)
    const email = asText(body.email).toLowerCase();

    // Validation
    if (!name || !mobile) {
      return NextResponse.json(
        { message: "Name and mobile are required" },
        { status: 400 }
      );
    }
    if (name.length > 80 || /[<>]/.test(name)) {
      return NextResponse.json({ message: "Please enter the name in plain letters (80 at most)" }, { status: 400 });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (email && !emailRegex.test(email)) {
      return NextResponse.json(
        { message: "Invalid email format" },
        { status: 400 }
      );
    }

    // Validate mobile format (10 digits)
    const mobileRegex = /^\d{10}$/;
    if (!mobileRegex.test(mobile)) {
      return NextResponse.json(
        { message: "Mobile number must be 10 digits" },
        { status: 400 }
      );
    }

    await connectToMongoose();

    // Check if email or mobile already exists (excluding current user)
    const existingUser = await (User.findOne as any)({
      $and: [
        { _id: { $ne: session.user.id } },
        {
          $or: [
            ...(email ? [{ email: email }] : []), // an empty email is nobody's
            { mobile: mobile }
          ]
        }
      ]
    });

    if (existingUser) {
      if (email && existingUser.email === email) {
        return NextResponse.json(
          { message: "Email already exists" },
          { status: 400 }
        );
      }
      if (existingUser.mobile === mobile) {
        return NextResponse.json(
          { message: "Mobile number already exists" },
          { status: 400 }
        );
      }
    }

    // A mobile or email the member changes here is their own word for it. Bookings are matched
    // to them by phone / email again once the owner saves the member (lib/bookingOwner.server.ts).
    const current = await (User.findById as any)(session.user.id).select("mobile email").lean();
    const contactChanged = !!current && (String(current.mobile || "") !== mobile || String(current.email || "").toLowerCase() !== email);

    const updatedUser = await (User.findByIdAndUpdate as any)(
      session.user.id,
      {
        name,
        email,
        mobile,
        ...(contactChanged && { contactChangedAt: new Date() }),
        // Reset verification flags if email/mobile changed
        ...(existingUser?.email !== email && { emailVerified: false }),
        ...(existingUser?.mobile !== mobile && { mobileVerified: false }),
      },
      { new: true }
    ).select("-password -__v");

    if (!updatedUser) {
      return NextResponse.json({ message: "User not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: "Profile updated successfully",
      user: {
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        mobile: updatedUser.mobile,
        role: updatedUser.role,
        provider: updatedUser.provider || 'credentials',
        emailVerified: updatedUser.emailVerified || false,
        mobileVerified: updatedUser.mobileVerified || false,
        createdAt: updatedUser.createdAt,
      },
    });
  } catch (error) {
    console.error("Profile update error:", error);
    return NextResponse.json(
      { message: "Internal server error" },
      { status: 500 }
    );
  }
}
