import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { connectToMongoose } from "@/app/server/mongodb";
import User, { generateNextChampId } from "@/app/models/User";
import Subscription from "@/app/models/Subscription";
import emailService from "@/app/lib/emailService";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/lib/authConfig";
import { clubExists, getClubDoc, getClubSettings } from "@/app/lib/clubs.server";
import { DEFAULT_CLUB, isClubAdmin, isDefaultClub } from "@/app/lib/clubs";
import { calculateMembershipPrice, programFor } from "@/app/lib/pricing";
import { dobError } from "@/app/lib/age";
import { normalizeSlots } from "@/app/lib/memberSlots";
import { accountReceiver } from "@/app/lib/categories";

// Utility function to normalize time slot formats
function normalizeTimeSlot(timeSlot: string): string {
  if (!timeSlot) return timeSlot;
  
  // Convert "5:00 AM - 6:00 AM" to "05:00 AM - 06:00 AM" format
  return timeSlot.replace(/\b(\d):/g, '0$1:');
}

export async function POST(req: Request) {
  try {
    await connectToMongoose();
    const body = await req.json();
    
    // Every field the form sends is text. The name is shown to the owner on many screens and
    // written into print pages: a short, plain one only.
    for (const field of ["name", "mobile", "email", "password", "confirmPassword", "gender", "champType", "subscribed", "preferredSport", "subscriptionType", "mode", "comments", "club", "selectedCourt", "preferredTimeSlot", "dateOfBirth"]) {
      if (body[field] !== undefined && body[field] !== null && typeof body[field] !== "string") {
        return NextResponse.json({ success: false, message: `${field} is not valid` }, { status: 400 });
      }
    }
    body.name = String(body.name || "").trim();
    if (body.name.length > 80 || /[<>]/.test(body.name)) {
      return NextResponse.json({ success: false, message: "Please enter the name in plain letters (80 at most)" }, { status: 400 });
    }
    body.mobile = String(body.mobile || "").trim();
    if (body.mobile.length > 20) {
      return NextResponse.json({ success: false, message: "Please enter a valid mobile number" }, { status: 400 });
    }
    body.comments = String(body.comments || "").slice(0, 1000);

    // Validate required fields
    // Partner clubs have no courts or slots, so their members pick a programme instead of a sport
    const club = String(body.club || DEFAULT_CLUB).toLowerCase();
    if (!(await clubExists(club))) {
      return NextResponse.json({ success: false, message: "Please choose a club" }, { status: 400 });
    }
    // Email is optional: members sign in with their mobile number and hear from the club on WhatsApp
    const requiredFields = [
      "name",
      "mobile",
      "gender", 
      "champType",
      "subscribed",
      ...(isDefaultClub(club) ? ["preferredSport"] : []),
      "subscriptionType",
      "mode"
    ];
    
    console.log('🔍 Validating required fields...');
    
    // Note: preferredTimeSlot and selectedCourt are now optional
    // Users can set these after payment completion
    
    for (const field of requiredFields) {
      if (!body[field]) {
        const errorMsg = `${field} is required`;
        console.error(`❌ Validation failed: ${errorMsg}`); // never the request itself: it holds the password
        return NextResponse.json(
          { success: false, message: errorMsg },
          { status: 400 }
        );
      }
    }
    
    console.log('✅ All required fields validated');

    const email = String(body.email || "").trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { success: false, message: "Please enter a valid email address, or leave it empty" },
        { status: 400 }
      );
    }

    // Training time: any number of 30-minute slots, stored as ranges ("05:00 PM - 06:30 PM")
    if (body.preferredTimeSlot) {
      const slots = normalizeSlots(String(body.preferredTimeSlot));
      if (!slots) return NextResponse.json({ success: false, message: "Choose your time slots again" }, { status: 400 });
      body.preferredTimeSlot = slots;
    }

    // The date of birth decides the category (kids / adult / veteran / ladies), so every new member has one
    const dobProblem = dobError(body.dateOfBirth, { required: true });
    if (dobProblem) {
      return NextResponse.json({ success: false, message: dobProblem }, { status: 400 });
    }

    // Password validation
    if (body.password !== body.confirmPassword) {
      console.error('❌ Passwords do not match');
      return NextResponse.json(
        { success: false, message: "Passwords do not match" },
        { status: 400 }
      );
    }

    if (typeof body.password !== "string" || body.password.length < 6) {
      console.error('❌ Password too short');
      return NextResponse.json(
        { success: false, message: "Password must be at least 6 characters long" },
        { status: 400 }
      );
    }
    
    console.log('✅ Password validation passed');

    // Note: Court availability checking removed since preferred slots are now optional
    // Users will select and book their slots after registration and payment

    // Only an admin (front-desk registration) may assign roles or mark a subscription as paid
    const session = await getServerSession(authOptions);
    // A club admin registering at their own desk counts as admin for their club (members only)
    const isOwner = session?.user?.role === "admin";
    const isAdmin = isOwner || (isClubAdmin(session?.user?.role) && session?.user?.club === club);
    const allowedRoles = ["customer", "coach", "admin"];
    const role = isOwner && allowedRoles.includes(body.role) ? body.role : "customer";
    // A member registered at the desk is recorded as paid, as it always was — unless the desk
    // says the fee has not been received yet (`feePaid: false`): then nothing is recorded as
    // money and the member is listed under Due on the fee board until the payment is entered.
    const markPaid = isAdmin && body.subscribed === "yes" && body.feePaid !== false;

    // Membership price comes from the club's own fees; admins may override at the desk
    const settings = await getClubSettings(club);
    const adminAmount = Number(body.subscriptionAmount);
    const subscriptionAmount = isAdmin && Number.isFinite(adminAmount) && adminAmount >= 0
      ? adminAmount
      // a visitor never names their own price: `monthlyFee` in the request is the desk's to send
      : calculateMembershipPrice(settings, isAdmin ? body : { ...body, monthlyFee: undefined });
    // Who took the money when the desk marks the fee paid (Sathiyan: a name on the Money list)
    const deskReceiver = !markPaid
      ? ""
      : isDefaultClub(club)
        ? accountReceiver(session?.user?.name, settings.expenses.people, settings.expenses.defaultReceiver)
        : String(session?.user?.name || "").trim();

    // Hash password
    const hashedPassword = await bcrypt.hash(body.password, 12);

    // Generate unique ChampID for new registration
    const clubDoc = isDefaultClub(club) ? null : await getClubDoc(club);
    const champId = await generateNextChampId(clubDoc?.champIdPrefix || "S");
    
    // Ensure ChampID was generated successfully
    if (!champId) {
      return NextResponse.json(
        { success: false, message: "Failed to generate ChampID. Please try again." },
        { status: 500 }
      );
    }

    // Create new user with authentication fields
    const userData = {
      champId,
      ...(!isDefaultClub(club) && { club }),
      name: body.name,
      email,
      mobile: body.mobile,
      password: hashedPassword,
      gender: body.gender,
      dateOfBirth: String(body.dateOfBirth).trim(),
      champType: body.champType,
      subscribed: body.subscribed,
      ...(body.preferredSport && { preferredSport: body.preferredSport }),
      coachingProgram: programFor(settings, body).key,
      // Set preferred slots as optional - empty by default, users can update after payment
      // Only set selectedCourt for badminton players
      ...(body.preferredSport === "Shuttle Badminton" && body.selectedCourt && { selectedCourt: body.selectedCourt }),
      preferredTimeSlot: body.preferredTimeSlot || "",
      subscriptionType: body.subscriptionType,
      mode: body.mode || "standard",
      subscriptionAmount,
      ...(isAdmin && body.subscriptionEndDate && { subscriptionEndDate: body.subscriptionEndDate }),
      status: "registered", // Set to registered status immediately
      paymentStatus: markPaid ? "completed" : "pending",
      role,
      provider: "credentials", // Indicates this is a custom registration
      isEmailVerified: false,
      isMobileVerified: false,
      // Keep legacy phone field for backward compatibility
      phone: body.mobile,
      // New fields
      comments: body.comments || "",
    };

    const user = await (User.create as any)(userData);

    console.log('👤 USER CREATED:', {
      id: user._id,
      champId: user.champId,
      name: user.name,
      email: user.email,
      subscribed: body.subscribed,
      subscriptionType: body.subscriptionType,
      subscriptionAmount
    });

    // Create subscription entry if user registers with subscribed: "yes"
    console.log('🔍 SUBSCRIPTION CHECK START');
    console.log('🔍 body.subscribed value:', body.subscribed);
    console.log('🔍 body.subscribed type:', typeof body.subscribed);
    console.log('🔍 Strict equality (=== "yes"):', body.subscribed === 'yes');
    console.log('🔍 Loose equality (== "yes"):', body.subscribed == 'yes');
    console.log('🔍 Case insensitive check:', body.subscribed?.toString().toLowerCase() === 'yes');
    
    const shouldCreateSubscription = body.subscribed?.toString().toLowerCase() === 'yes';
    console.log('🔍 FINAL DECISION - shouldCreateSubscription:', shouldCreateSubscription);
    
    if (shouldCreateSubscription) {
      console.log('✅ CREATING SUBSCRIPTION - Condition met!');
      console.log('📝 User Details:', {
        userId: user._id,
        name: user.name,
        email: user.email,
        mobile: user.mobile
      });
      
      try {
        // Calculate subscription dates
        const startDate = new Date();
        const durationMap: { [key: string]: number } = {
          'monthly': 1,
          'quarterly': 3,
          'half yearly': 6,
          'yearly': 12
        };

        const duration = durationMap[body.subscriptionType?.toLowerCase()] || 1;
        const endDate = new Date(startDate);
        endDate.setMonth(endDate.getMonth() + duration);
        
        console.log('📅 Subscription dates:', {
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
          duration: duration
        });

        // Calculate next due date
        let nextDueDate;
        switch (body.subscriptionType?.toLowerCase()) {
          case 'monthly':
            nextDueDate = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0);
            break;
          case 'quarterly':
            const currentQuarter = Math.floor(startDate.getMonth() / 3);
            const lastMonthOfQuarter = (currentQuarter + 1) * 3;
            nextDueDate = new Date(startDate.getFullYear(), lastMonthOfQuarter, 0);
            break;
          case 'half yearly':
            const currentHalf = Math.floor(startDate.getMonth() / 6);
            const lastMonthOfHalf = (currentHalf + 1) * 6;
            nextDueDate = new Date(startDate.getFullYear(), lastMonthOfHalf, 0);
            break;
          case 'yearly':
            nextDueDate = new Date(startDate.getFullYear(), 11, 31);
            break;
          default:
            nextDueDate = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0);
        }

        // Use same payment status logic as user record
        const paymentStatus = markPaid ? 'Paid' : 'Pending';

        // Generate unique subscription period ID for tracking renewals
        const subscriptionPeriodId = `${user.champId}-${Date.now()}`;

        const subscriptionData = {
          userId: user._id,
          ...(!isDefaultClub(club) && { club }),
          champId: user.champId,
          userName: user.name,
          userEmail: user.email || "not-provided",
          userMobile: user.mobile,
          subscriptionType: body.subscriptionType,
          amount: subscriptionAmount,
          mode: body.mode || 'fixed',
          duration: duration,
          startDate: startDate,
          endDate: endDate,
          nextDueDate: nextDueDate,
          lastPaymentDate: paymentStatus === 'Paid' ? startDate : null,
          // a fee marked paid at the desk was taken by whoever registered the member
          ...(paymentStatus === 'Paid' && deskReceiver && {
            receivedBy: deskReceiver,
            notes: `Paid at registration, recorded by ${session?.user?.name || deskReceiver}`,
          }),
          paymentStatus: paymentStatus,
          status: 'active',
          preferredSport: body.preferredSport,
          preferredTimeSlot: body.preferredTimeSlot || '',
          ...(body.selectedCourt && { selectedCourt: body.selectedCourt }), // Only include if not empty
          autoRenewal: false,
          subscriptionPeriodId: subscriptionPeriodId,
          isRenewal: false,
          renewalNumber: 1,
          createdBy: user._id,
          notificationsSent: {
            twoDaysBefore: false,
            onDueDate: false,
            twoDaysAfter: false
          }
        };
        
        console.log('📋 ATTEMPTING TO CREATE SUBSCRIPTION WITH DATA:', JSON.stringify(subscriptionData, null, 2));

        const subscription = await (Subscription.create as any)(subscriptionData);
        
        console.log('🎉🎉🎉 SUBSCRIPTION CREATED SUCCESSFULLY! 🎉🎉🎉');
        console.log('📊 Subscription ID:', subscription._id);
        console.log('📊 Full subscription object:', JSON.stringify(subscription.toObject(), null, 2));

      } catch (subscriptionError: any) {
        console.error('❌❌❌ SUBSCRIPTION CREATION FAILED ❌❌❌');
        console.error('❌ Error message:', subscriptionError.message);
        console.error('❌ Error name:', subscriptionError.name);
        console.error('❌ Error code:', subscriptionError.code);
        console.error('❌ Full error:', JSON.stringify(subscriptionError, null, 2));
        console.error('❌ Error stack:', subscriptionError.stack);
        // Don't fail registration if subscription creation fails
      }
    } else {
      console.log('⏭️ SKIPPING SUBSCRIPTION CREATION');
      console.log('⏭️ Reason: subscribed value is not "yes"');
      console.log('⏭️ Received value:', body.subscribed);
    }
    
    console.log('✅ User registration successful:', user.champId);

    // Send welcome email (async, don't wait for it) — only when the member gave an address
    if (user.email) emailService.sendWelcomeEmail(user.email, user.name).catch((error) => {
      console.warn('Failed to send welcome email:', error);
    });

    return NextResponse.json(
      {
        success: true,
        message: `Registration successful! Welcome to ${clubDoc?.name || "Sathiyan Sports"}.`,
        user: {
          id: user._id,
          champId: user.champId,
          name: user.name,
          email: user.email,
          mobile: user.mobile,
          role: user.role,
          preferredSport: user.preferredSport,
          subscriptionType: user.subscriptionType,
          subscriptionAmount: user.subscriptionAmount,
        },
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Registration error:", error);
    
    // Handle mongoose validation errors
    if (error.name === 'ValidationError') {
      const errorMessages = Object.values(error.errors).map((err: any) => err.message);
      return NextResponse.json(
        { success: false, message: errorMessages.join(', ') },
        { status: 400 }
      );
    }

    // Handle duplicate key error (should only be ChampID now)
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern)[0];
      if (field === 'champId') {
        return NextResponse.json(
          { success: false, message: "ChampID already exists. Please try registering again." },
          { status: 400 }
        );
      }
      return NextResponse.json(
        { success: false, message: `${field} already exists` },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { success: false, message: "Error during registration. Please try again." },
      { status: 500 }
    );
  }
}
