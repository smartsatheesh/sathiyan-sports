import { NextRequest, NextResponse } from "next/server";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "../../../../models/User";
import Booking from "../../../../models/Booking";
import Subscription from "../../../../models/Subscription";
import { getClubSettings } from "@/app/lib/clubs.server";
import { clubOf } from "@/app/lib/clubs";
import { calculateMembershipPrice } from "@/app/lib/pricing";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/lib/authConfig";
import { ASSIGNABLE_ROLES, isOwner } from "@/app/lib/roles";
import { dobError } from "@/app/lib/age";
import { normalizeSlots } from "@/app/lib/memberSlots";
import { getISTTodayStart } from "@/app/lib/istDate";
import { accountReceiver } from "@/app/lib/categories";
import { isDefaultClub } from "@/app/lib/clubs";
import { changeFeeAmount, recordedFeeOf, removeFeePeriod } from "@/app/lib/fees.server";
import { forgetAccountState } from "@/app/lib/accountState.server";
import { requireRole } from "@/app/lib/roles.server";

// Longest note the owner can keep on a member (Users → edit → Comments)
const COMMENTS_MAX = 1000;

// GET - Fetch a specific user
export async function GET(req: NextRequest, { params }: { params: { userId: string } }) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    await connectToMongoose();

    const { userId } = params;

    if (!userId) {
      return NextResponse.json(
        { message: "User ID is required", success: false },
        { status: 400 }
      );
    }

    const user = await (User.findById as any)(userId).select("-password -__v");

    if (!user) {
      return NextResponse.json(
        { message: "User not found", success: false },
        { status: 404 }
      );
    }

    // The payment recorded for this member that an edit may also change (the owner's to see)
    const viewer = await getServerSession(authOptions);
    const recordedFee = isOwner(viewer?.user?.role) ? await recordedFeeOf(userId) : null;

    return NextResponse.json({
      success: true,
      user,
      recordedFee,
    });
  } catch (error) {
    console.error("Error fetching user:", error);
    return NextResponse.json(
      { message: "Error fetching user", error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}

// PUT - Update a specific user
export async function PUT(req: NextRequest, { params }: { params: { userId: string } }) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    await connectToMongoose();

    const { userId } = params;
    // Fees follow the member's own club (partner clubs have their own programmes and prices)
    const owner = await (User.findById as any)(userId).select("club").lean();
    const siteSettings = await getClubSettings(clubOf(owner));
    const body = await req.json();
    // A fee this edit marks as paid was taken by whoever is saving (Sathiyan: their name on the Money list)
    const feeReceiver = async () => {
      const adminName = String((await getServerSession(authOptions))?.user?.name || "").trim();
      return isDefaultClub(clubOf(owner)) ? accountReceiver(adminName, siteSettings.expenses.people, siteSettings.expenses.defaultReceiver) : adminName;
    };

    if (!userId) {
      return NextResponse.json(
        { message: "User ID is required", success: false },
        { status: 400 }
      );
    }

    // Remove sensitive fields that shouldn't be updated via this endpoint
    // (`recordedFee` is the owner's choice for the member's recorded payment, handled below)
    const { password, _id, __v, recordedFee: feeChoice, ...updateData } = body;

    // Date of birth: a YYYY-MM-DD date, or empty to clear it (the age picks the category, lib/age.ts)
    // Training time is a set of 30-minute slots stored as ranges; keep older free text ("-") as it is
    if (typeof updateData.preferredTimeSlot === "string" && normalizeSlots(updateData.preferredTimeSlot)) {
      updateData.preferredTimeSlot = normalizeSlots(updateData.preferredTimeSlot);
    }

    // The owner's note on the member: trimmed, an empty box clears it
    if ("comments" in updateData) {
      const comments = String(updateData.comments ?? "").trim();
      if (comments.length > COMMENTS_MAX) {
        return NextResponse.json(
          { message: `Comments can be up to ${COMMENTS_MAX.toLocaleString("en-IN")} characters`, success: false },
          { status: 400 }
        );
      }
      updateData.comments = comments;
    }

    // Fixed or flexible timing; anything else (the form's "None") keeps what is stored
    if ("mode" in updateData && !["fixed", "flexible"].includes(updateData.mode)) {
      delete updateData.mode;
    }

    if ("dateOfBirth" in updateData) {
      const dob = String(updateData.dateOfBirth || "").trim();
      const dobProblem = dobError(dob);
      if (dobProblem) {
        return NextResponse.json({ message: dobProblem, success: false }, { status: 400 });
      }
      updateData.dateOfBirth = dob || null;
    }

    // Only the owner hands out roles, and only Sathiyan's own roles (club admins are made at /admin/clubs)
    if ("role" in updateData) {
      const session = await getServerSession(authOptions);
      if (!isOwner(session?.user?.role) || !ASSIGNABLE_ROLES.includes(updateData.role)) {
        delete updateData.role;
      }
    }

    // Validate required champId field
    if (!updateData.champId || updateData.champId.trim() === '') {
      return NextResponse.json(
        { message: "ChampID is required for all users", success: false },
        { status: 400 }
      );
    }

    // Get current user data to check for changes that require validation
    const currentUser = await (User.findById as any)(userId);
    if (!currentUser) {
      return NextResponse.json(
        { message: "User not found", success: false },
        { status: 404 }
      );
    }

    // The payment recorded for this member (recordedFeeOf: the latest paid period, while it runs
    // or was paid this month). Editing the member never touches it by itself — the owner says
    // what happens to it: nothing sent = leave it, "amount" = it becomes the Subscription Amount
    // of this save, "remove" = it was never paid and goes. Checked here, before anything is written.
    let feeAction: null | { id: string; action: "remove" | "amount"; amount: number; by: string } = null;
    if (feeChoice && typeof feeChoice === "object" && ["remove", "amount"].includes(feeChoice.action)) {
      const session = await getServerSession(authOptions);
      if (!isOwner(session?.user?.role)) {
        return NextResponse.json({ message: "Only the owner can change a recorded payment", success: false }, { status: 403 });
      }
      const recorded = await recordedFeeOf(userId);
      if (!recorded || recorded.id !== String(feeChoice.id || "")) {
        return NextResponse.json(
          { message: "The recorded payment has changed since this box was opened. Close it, open the member again and save once more.", success: false },
          { status: 409 }
        );
      }
      const amount = Number(updateData.subscriptionAmount);
      if (feeChoice.action === "amount" && (updateData.subscriptionAmount === "" || updateData.subscriptionAmount == null || !Number.isFinite(amount) || amount < 0)) {
        return NextResponse.json({ message: "Enter the Subscription Amount as a number, 0 or more", success: false }, { status: 400 });
      }
      feeAction = { id: recorded.id, action: feeChoice.action, amount, by: String(session?.user?.name || "").trim() };
    }

    // Is the sport, the plan or the court really being changed? The edit form sends every field,
    // with '' for one the member never had — and '' is never written (see the clean-up below), so
    // it is not a change. The court is only kept for badminton.
    const text = (value: any) => String(value ?? "").trim();
    const willChange = (field: string, whenMissing = "") => {
      const next = text(updateData[field]);
      return next !== "" && next !== (text(currentUser[field]) || whenMissing);
    };
    // Training times are compared as slots, so an older spelling of the same time is not a change
    const slotsOf = (value: any) => normalizeSlots(text(value)) || text(value);
    const criticalFieldsChanged =
      willChange("preferredSport") ||
      willChange("subscriptionType") ||
      (updateData.preferredSport === "Shuttle Badminton" && willChange("selectedCourt"));

    // A real change waits until the member's bookings still to be played are done or cancelled.
    // Bookings already played stay "confirmed" for good, so only today's and later ones count,
    // and a member is matched only by an email or phone they actually have.
    if (criticalFieldsChanged) {
      const sameCustomer: any[] = [];
      if (currentUser.email) sameCustomer.push({ customerEmail: currentUser.email });
      const phone = currentUser.phone || currentUser.mobile;
      if (phone) sameCustomer.push({ customerPhone: phone });
      const existingBookings = sameCustomer.length
        ? await (Booking.find as any)({
            $or: sameCustomer,
            bookingStatus: { $in: ['pending', 'confirmed'] },
            date: { $gte: getISTTodayStart() }
          })
        : [];

      if (existingBookings.length > 0) {
        return NextResponse.json({
          message: "This member has a booking still to be played, so the sport, plan or court can't be changed yet. Cancel or finish the booking first — other details can be saved.",
          success: false,
          existingBookings: existingBookings.length
        }, { status: 400 });
      }
    }

    // Clean up selectedCourt - remove if empty string or if sport is not Shuttle Badminton
    if (updateData.selectedCourt === '' || updateData.preferredSport !== 'Shuttle Badminton') {
      delete updateData.selectedCourt;
    }

    // Clean up paymentMethod - remove if empty string to avoid enum validation error
    if (updateData.paymentMethod === '') {
      delete updateData.paymentMethod;
    }

    // Enum fields the edit form sends as '' when the member never had them (old accounts):
    // keep whatever is stored instead of failing validation on the empty string
    for (const k of ['subscriptionType', 'preferredSport', 'gender', 'mode']) {
      if (updateData[k] === '') delete updateData[k];
    }

    // Clean up transactionId - remove if empty string
    if (updateData.transactionId === '') {
      delete updateData.transactionId;
    }

    // Check if payment status is changing to completed - set subscription dates
    const isPaymentCompleting = 
      updateData.paymentStatus === 'completed' && 
      currentUser.paymentStatus !== 'completed';

    // Check if user has completed payment but missing subscription dates
    const needsSubscriptionDates = 
      (updateData.paymentStatus === 'completed' || currentUser.paymentStatus === 'completed') &&
      currentUser.subscriptionType &&
      (!currentUser.nextDueDate || !currentUser.paymentCompletedDate);

    if ((isPaymentCompleting || needsSubscriptionDates) && currentUser.subscriptionType) {
      // Calculate subscription duration based on type for subscription end date
      const durationMap = {
        'monthly': 1,
        'quarterly': 3,
        'half yearly': 6,
        'yearly': 12
      };

      const duration = durationMap[currentUser.subscriptionType] || 1;
      
      // Set subscription start date to today (or keep existing if already set)
      const startDate = currentUser.subscriptionStartDate || new Date();
      
      // Calculate subscription end date based on billing cycle if available
      let subscriptionEndDate;
      if (currentUser.billingCycleLength && currentUser.subscriptionType === 'monthly') {
        subscriptionEndDate = new Date(startDate);
        subscriptionEndDate.setMonth(subscriptionEndDate.getMonth() + currentUser.billingCycleLength);
      } else {
        subscriptionEndDate = new Date(startDate);
        subscriptionEndDate.setMonth(subscriptionEndDate.getMonth() + duration);
      }
      
      // Calculate next due date based on subscription type - use LAST day of period
      const paymentDate = updateData.paymentCompletedDate || new Date();
      let nextDueDate: Date;
      
      const subscriptionType = currentUser.subscriptionType || updateData.subscriptionType;
      
      switch (subscriptionType) {
        case 'monthly':
          // Last day of current month
          nextDueDate = new Date(paymentDate.getFullYear(), paymentDate.getMonth() + 1, 0);
          break;
        case 'quarterly':
          // Last day of current quarter
          const currentQuarter = Math.floor(paymentDate.getMonth() / 3);
          const lastMonthOfQuarter = (currentQuarter + 1) * 3;
          nextDueDate = new Date(paymentDate.getFullYear(), lastMonthOfQuarter, 0);
          break;
        case 'half yearly':
          // Last day of current half-year
          const currentHalf = Math.floor(paymentDate.getMonth() / 6);
          const lastMonthOfHalf = (currentHalf + 1) * 6;
          nextDueDate = new Date(paymentDate.getFullYear(), lastMonthOfHalf, 0);
          break;
        case 'yearly':
          // Last day of current year (December 31)
          nextDueDate = new Date(paymentDate.getFullYear(), 11, 31);
          break;
        default:
          // Default to last day of current month if no subscription type
          nextDueDate = new Date(paymentDate.getFullYear(), paymentDate.getMonth() + 1, 0);
      }
      
      console.log(`📅 Calculated due date for ${subscriptionType} subscription: ${nextDueDate.toDateString()}`);
      
      // Only set dates if they're missing or if manually updating nextDueDate is not provided
      if (!currentUser.subscriptionStartDate) updateData.subscriptionStartDate = startDate;
      if (!currentUser.subscriptionEndDate) updateData.subscriptionEndDate = subscriptionEndDate;
      if (!currentUser.nextDueDate && !updateData.nextDueDate) updateData.nextDueDate = nextDueDate;
      if (!currentUser.paymentCompletedDate) updateData.paymentCompletedDate = new Date();
      if (!currentUser.hasActiveSubscription) updateData.hasActiveSubscription = true;
      
      // Assign court for badminton users upon payment completion
      if (currentUser.preferredSport === 'Shuttle Badminton' && !currentUser.selectedCourt && !updateData.selectedCourt) {
        updateData.selectedCourt = 'S1'; // Default court assignment
        console.log(`🏸 Assigned default court S1 to badminton player ${currentUser.name}`);
      }
      
      if (isPaymentCompleting) {
        console.log(`💳 Payment completed for ${currentUser.name}: Setting subscription end date to ${subscriptionEndDate.toDateString()}, next due date to ${nextDueDate.toDateString()}`);
      } else if (needsSubscriptionDates) {
        console.log(`📅 Setting missing subscription dates for ${currentUser.name}: subscription end date ${subscriptionEndDate.toDateString()}, next due date ${nextDueDate.toDateString()}`);
      }
    }

    // Check if payment status is changing to completed - populate registered slots
    const isPaymentStatusChanging = 
      (updateData.paymentStatus === 'completed' || updateData.paymentStatus === 'confirmed') && 
      (currentUser.paymentStatus !== 'completed' && currentUser.paymentStatus !== 'confirmed') &&
      currentUser.preferredTimeSlot;

    if (isPaymentStatusChanging) {
      // The training time (one or more ranges) and the member's court
      const timeSlot = normalizeSlots(currentUser.preferredTimeSlot);
      if (timeSlot) {
        const court = currentUser.selectedCourt;
        
        // Create registered slots for all weekdays
        const weekDays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
        updateData.registeredSlots = weekDays.map(day => ({
          timeSlot,
          dayOfWeek: day,
          court: currentUser.preferredSport === 'Shuttle Badminton' ? court : undefined,
          registeredAt: new Date()
        }));
      }
    }

    const user = await (User.findByIdAndUpdate as any)(
      userId,
      // the owner saving a member vouches for the mobile and email on record (lib/bookingOwner.server.ts)
      { ...updateData, contactChangedAt: null, updatedAt: new Date() },
      { new: true, runValidators: true }
    ).select("-password -__v");
    forgetAccountState(userId); // a changed role applies to their open sessions at once


    if (!user) {
      return NextResponse.json(
        { message: "User not found", success: false },
        { status: 404 }
      );
    }

    // Check if user subscription status is being set to 'Yes' or 'yes'
    const isBecomingSubscribed = 
      (updateData.subscribed === 'Yes' || updateData.subscribed === 'yes') && 
      (currentUser.subscribed !== 'Yes' && currentUser.subscribed !== 'yes');

    // Check if user subscription status is being changed from 'Yes' to 'No'
    const isBecomingUnsubscribed = 
      (updateData.subscribed === 'No' || updateData.subscribed === 'no') && 
      (currentUser.subscribed === 'Yes' || currentUser.subscribed === 'yes');

    // Check if payment status is being changed from 'completed' to something else
    const isPaymentBecomingIncomplete = 
      updateData.paymentStatus && 
      updateData.paymentStatus !== 'completed' && 
      currentUser.paymentStatus === 'completed';

    // Delete subscription entry when user is unsubscribed or payment becomes incomplete
    const shouldDeleteSubscription = isBecomingUnsubscribed || isPaymentBecomingIncomplete;

    if (shouldDeleteSubscription) {
      try {
        // Only an entry that was never paid goes. Recorded payments are the fee ledger: they are
        // corrected or removed on the fee board (edit / delete period), never by editing the member.
        const deletedSubscription = await (Subscription.findOneAndDelete as any)({ 
          userId: user._id,
          paymentStatus: { $ne: 'Paid' }
        });
        
        if (deletedSubscription) {
          if (isBecomingUnsubscribed) {
            console.log(`🗑️ SUBSCRIPTION DELETED: User ${user.name} unsubscribed - removed subscription entry ${deletedSubscription._id}`);
          } else if (isPaymentBecomingIncomplete) {
            console.log(`🗑️ SUBSCRIPTION DELETED: Payment status for ${user.name} changed from completed to ${updateData.paymentStatus} - removed subscription entry ${deletedSubscription._id}`);
          }
        } else {
          console.log(`ℹ️ No subscription entry found to delete for user ${user.name}`);
        }
      } catch (deleteError) {
        console.error(`⚠️ Failed to delete subscription entry for ${user.name}:`, deleteError);
      }
    }

    // Check if user already has subscribed=yes but no subscription entry exists
    const hasSubscribedButNoEntry = 
      (updateData.subscribed === 'Yes' || updateData.subscribed === 'yes' || 
       currentUser.subscribed === 'Yes' || currentUser.subscribed === 'yes') &&
      !(await (Subscription.findOne as any)({ userId: userId }));

    // Has something the fee depends on really changed? (The form sends every field; an empty
    // one, or "adult" for a member with no champion type, is what was there already.)
    const pricingFieldsChanged =
      willChange("champType", "adult") ||
      willChange("subscriptionType") ||
      willChange("gender") ||
      (text(updateData.preferredTimeSlot) !== "" && slotsOf(updateData.preferredTimeSlot) !== slotsOf(currentUser.preferredTimeSlot));

    // Check if subscription-related fields have changed (for existing subscriptions)
    const subscriptionFieldsChanged = 
      updateData.nextDueDate !== undefined ||
      updateData.subscriptionStartDate !== undefined ||
      updateData.subscriptionEndDate !== undefined ||
      updateData.paymentCompletedDate !== undefined;

    // Create subscription entry when: payment completing, missing dates, becoming subscribed, or fixing missing entries
    // IMPORTANT: Always create subscription when user is marked as subscribed
    const shouldCreateSubscription = 
      !shouldDeleteSubscription && // Don't create if we're deleting
      (((isPaymentCompleting || needsSubscriptionDates || isBecomingSubscribed || hasSubscribedButNoEntry) && 
       (currentUser.subscriptionType || updateData.subscriptionType)) || 
      (isBecomingSubscribed || hasSubscribedButNoEntry)); // Always create when becoming subscribed or fixing missing entries

    // Check if existing subscription needs amount update
    const shouldUpdateSubscriptionAmount = 
      !shouldDeleteSubscription && 
      !shouldCreateSubscription && 
      pricingFieldsChanged &&
      (currentUser.subscribed === 'Yes' || currentUser.subscribed === 'yes');

    // Check if existing subscription needs general update (dates, etc.)
    const shouldUpdateSubscription = 
      !shouldDeleteSubscription && 
      !shouldCreateSubscription && 
      (subscriptionFieldsChanged || pricingFieldsChanged) &&
      (currentUser.subscribed === 'Yes' || currentUser.subscribed === 'yes');

    console.log(`🔍 Subscription check for user ${currentUser.name}:`, {
      isBecomingSubscribed,
      isBecomingUnsubscribed,
      isPaymentBecomingIncomplete,
      hasSubscribedButNoEntry, 
      shouldCreateSubscription,
      shouldDeleteSubscription,
      shouldUpdateSubscriptionAmount,
      shouldUpdateSubscription,
      subscriptionFieldsChanged,
      pricingFieldsChanged,
      currentSubscribed: currentUser.subscribed,
      updateSubscribed: updateData.subscribed,
      currentPaymentStatus: currentUser.paymentStatus,
      updatePaymentStatus: updateData.paymentStatus
    });

    let subscriptionCreated = false;

    if (shouldCreateSubscription) {
      try {
        // Helper function to calculate subscription amount (defined here for use throughout)
        function calculateSubscriptionAmount(champType?: string, subscriptionType?: string, gender?: string, preferredTimeSlot?: string) {
          return calculateMembershipPrice(siteSettings, {
            champType: champType || 'adult',
            subscriptionType: subscriptionType || 'monthly',
            gender,
            preferredTimeSlot,
            // coaching fee depends on the member's programme / sport
            preferredSport: updateData.preferredSport || currentUser.preferredSport,
            coachingProgram: updateData.coachingProgram || currentUser.coachingProgram,
          });
        }

        // Check if subscription already exists for this user
        const existingSubscription = await (Subscription.findOne as any)({ 
          userId: user._id 
        });

        if (!existingSubscription) {
          // Use the updated subscription type if provided, or existing one, or default to 'monthly'
          const subscriptionType = updateData.subscriptionType || currentUser.subscriptionType || 'monthly';
          
          // If user is being marked as subscribed but has no subscription type, set default
          if (isBecomingSubscribed && !subscriptionType) {
            console.log(`⚠️ User ${user.name} marked as subscribed but no subscription type set. Using default 'monthly'.`);
          }
          
          const durationMap = {
            'monthly': 1,
            'quarterly': 3,
            'half yearly': 6,
            'yearly': 12
          };

          // Determine payment status based on user's current status
          let subscriptionPaymentStatus = 'Pending'; // Default to pending
          if (updateData.paymentStatus === 'completed' || currentUser.paymentStatus === 'completed') {
            subscriptionPaymentStatus = 'Paid';
          } else if (updateData.paymentStatus === 'failed' || currentUser.paymentStatus === 'failed') {
            subscriptionPaymentStatus = 'Failed';
          }

          // PRIORITIZE manually entered subscription amount from the form
          // Use updateData first (from form), then currentUser, then calculate
          const subscriptionAmount = updateData.subscriptionAmount !== undefined && updateData.subscriptionAmount !== null
                                   ? updateData.subscriptionAmount
                                   : (currentUser.subscriptionAmount || 
                                      calculateSubscriptionAmount(
                                        updateData.champType || currentUser.champType,
                                        subscriptionType,
                                        updateData.gender || currentUser.gender,
                                        updateData.preferredTimeSlot || currentUser.preferredTimeSlot
                                      ));

          console.log('💰 Subscription amount decision:', {
            fromForm: updateData.subscriptionAmount,
            fromCurrentUser: currentUser.subscriptionAmount,
            finalAmount: subscriptionAmount
          });

          // Calculate next due date based on current date and subscription type
          // PRIORITIZE the user's manual input if provided
          let dueDate = updateData.nextDueDate ? new Date(updateData.nextDueDate) : (currentUser.nextDueDate ? new Date(currentUser.nextDueDate) : null);
          if (!dueDate) {
            const startDate = updateData.subscriptionStartDate || currentUser.subscriptionStartDate || new Date(); // Use subscription start date or current date
            
            if (subscriptionPaymentStatus === 'Pending') {
              // For pending payments, set due date to immediate (needs payment)
              dueDate = startDate;
            } else {
              // For completed payments, calculate next due date - use LAST day of period
              switch (subscriptionType) {
                case 'monthly':
                  // Last day of current month
                  dueDate = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0);
                  break;
                case 'quarterly':
                  // Last day of current quarter
                  const currentQuarter = Math.floor(startDate.getMonth() / 3);
                  const lastMonthOfQuarter = (currentQuarter + 1) * 3;
                  dueDate = new Date(startDate.getFullYear(), lastMonthOfQuarter, 0);
                  break;
                case 'half yearly':
                  // Last day of current half-year
                  const currentHalf = Math.floor(startDate.getMonth() / 6);
                  const lastMonthOfHalf = (currentHalf + 1) * 6;
                  dueDate = new Date(startDate.getFullYear(), lastMonthOfHalf, 0);
                  break;
                case 'yearly':
                  // Last day of current year (December 31)
                  dueDate = new Date(startDate.getFullYear(), 11, 31);
                  break;
                default:
                  dueDate = new Date(startDate.getFullYear(), startDate.getMonth() + 1, 0);
              }
            }
          }
          
          console.log(`📅 Subscription due date: ${new Date(dueDate).toDateString()} ${updateData.nextDueDate ? '(manually set)' : '(auto-calculated)'}`);

          // Calculate overdue status
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const dueDateObj = new Date(dueDate);
          dueDateObj.setHours(0, 0, 0, 0);
          
          const diffTime = today.getTime() - dueDateObj.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          const gracePeriod = updateData.gracePeriodDays || currentUser.gracePeriodDays || 7;
          
          const isOverdue = diffDays > 0 && subscriptionPaymentStatus !== 'Paid';
          const isPastGrace = diffDays > gracePeriod && subscriptionPaymentStatus !== 'Paid';
          const daysPastDue = Math.max(diffDays, 0);

          // Normalize paymentMethod to match schema enum (capitalize first letter)
          const rawPaymentMethod = updateData.paymentMethod || currentUser.paymentMethod;
          const normalizedPaymentMethod = rawPaymentMethod 
            ? rawPaymentMethod.charAt(0).toUpperCase() + rawPaymentMethod.slice(1).toLowerCase()
            : undefined;

          const savedBy = await feeReceiver();
          const subscriptionData = {
            userId: user._id,
            champId: updateData.champId || user.champId,
            userName: updateData.name || user.name,
            userEmail: updateData.email || user.email || "not-provided",
            userMobile: updateData.mobile || user.mobile,
            subscriptionType: subscriptionType,
            amount: subscriptionAmount,
            mode: updateData.mode || currentUser.mode || 'fixed',
            duration: durationMap[subscriptionType] || 1,
            startDate: updateData.subscriptionStartDate || currentUser.subscriptionStartDate || new Date(),
            endDate: updateData.subscriptionEndDate || currentUser.subscriptionEndDate,
            nextDueDate: dueDate,
            lastPaymentDate: subscriptionPaymentStatus === 'Paid' ? 
              (updateData.paymentCompletedDate || currentUser.paymentCompletedDate || new Date()) : null,
            paymentStatus: subscriptionPaymentStatus,
            // a fee marked paid here was taken by whoever saved the member, never "Not recorded"
            ...(subscriptionPaymentStatus === 'Paid' && savedBy && { receivedBy: savedBy }),
            ...(normalizedPaymentMethod && { paymentMethod: normalizedPaymentMethod }),
            transactionId: updateData.transactionId || currentUser.transactionId,
            status: 'active',
            preferredSport: updateData.preferredSport || currentUser.preferredSport,
            preferredTimeSlot: updateData.preferredTimeSlot || currentUser.preferredTimeSlot,
            ...(updateData.selectedCourt || currentUser.selectedCourt ? { selectedCourt: updateData.selectedCourt || currentUser.selectedCourt } : {}),
            autoRenewal: false,
            // Required fields that were missing
            subscriptionPeriodId: `${updateData.champId || user.champId}_${Date.now()}`,
            isRenewal: false,
            renewalNumber: 1,
            createdBy: user._id,
            notificationsSent: {
              twoDaysBefore: false,
              onDueDate: false,
              twoDaysAfter: false
            }
          };

          const subscription = await (Subscription.create as any)(subscriptionData);
          subscriptionCreated = true;
          
          if (isBecomingSubscribed) {
            console.log(`🎉 NEW SUBSCRIPTION: User ${user.name} (${user.email}) marked as subscribed - created subscription record ${subscription._id}`);
            console.log(`📊 Subscription Details: Type=${subscriptionType}, Amount=₹${subscriptionAmount}, Payment=${subscriptionPaymentStatus}`);
          } else if (hasSubscribedButNoEntry) {
            console.log(`🔧 FIXED MISSING SUBSCRIPTION: User ${user.name} had subscribed=yes but no subscription entry - created ${subscription._id}`);
            console.log(`📊 Subscription Details: Type=${subscriptionType}, Amount=₹${subscriptionAmount}, Payment=${subscriptionPaymentStatus}`);
          } else {
            console.log(`✅ Subscription created for ${user.name}: ${subscription._id} with payment status: ${subscriptionPaymentStatus}`);
          }
        } else {
          console.log(`ℹ️ Subscription already exists for ${user.name}, updating with latest details...`);
          
          // Update existing subscription with latest user details and payment status
          const subscriptionType = updateData.subscriptionType || currentUser.subscriptionType;
          
          // A recorded payment keeps its status and amount whatever is edited on the member
          const recorded = existingSubscription.paymentStatus === 'Paid';

          // Determine payment status
          let subscriptionPaymentStatus = existingSubscription.paymentStatus || 'Pending';
          if (recorded) {
            // stays Paid
          } else if (updateData.paymentStatus === 'completed' || currentUser.paymentStatus === 'completed') {
            subscriptionPaymentStatus = 'Paid';
          } else if (updateData.paymentStatus === 'failed' || currentUser.paymentStatus === 'failed') {
            subscriptionPaymentStatus = 'Failed';
          } else if (updateData.paymentStatus === 'pending' || currentUser.paymentStatus === 'pending') {
            subscriptionPaymentStatus = 'Pending';
          }

          // Calculate overdue status
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const nextDueDate = updateData.nextDueDate || existingSubscription.nextDueDate;
          const dueDateObj = new Date(nextDueDate);
          dueDateObj.setHours(0, 0, 0, 0);
          
          const diffTime = today.getTime() - dueDateObj.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          const gracePeriod = updateData.gracePeriodDays || currentUser.gracePeriodDays || existingSubscription.gracePeriod || 7;
          
          const isOverdue = diffDays > 0 && subscriptionPaymentStatus !== 'Paid';
          const isPastGrace = diffDays > gracePeriod && subscriptionPaymentStatus !== 'Paid';
          const daysPastDue = Math.max(diffDays, 0);

          // Recalculate amount if pricing fields changed
          let updatedAmount = existingSubscription.amount;
          if (!recorded && (pricingFieldsChanged || shouldUpdateSubscriptionAmount)) {
            updatedAmount = calculateSubscriptionAmount(
              updateData.champType || currentUser.champType,
              subscriptionType,
              updateData.gender || currentUser.gender,
              updateData.preferredTimeSlot || currentUser.preferredTimeSlot
            );
            console.log(`💰 Recalculated subscription amount for ${user.name}: ₹${existingSubscription.amount} → ₹${updatedAmount}`);
          }

          // An unpaid entry that this edit marks as paid: record when and by whom, so the Money
          // page counts it and it is never "Not recorded"
          const becamePaid = !recorded && subscriptionPaymentStatus === 'Paid';
          const savedBy = becamePaid && !existingSubscription.receivedBy ? await feeReceiver() : "";
          const updateSubscriptionData = {
            champId: updateData.champId || user.champId,
            userName: updateData.name || user.name,
            userEmail: updateData.email || user.email || "not-provided",
            userMobile: updateData.mobile || user.mobile,
            subscriptionType: subscriptionType,
            amount: updatedAmount, // Include the recalculated amount
            paymentStatus: subscriptionPaymentStatus,
            ...(savedBy && { receivedBy: savedBy }),
            ...(becamePaid && !existingSubscription.lastPaymentDate && {
              lastPaymentDate: updateData.paymentCompletedDate || currentUser.paymentCompletedDate || new Date(),
            }),
            lastPaidDate: subscriptionPaymentStatus === 'Paid' ? 
              (updateData.paymentCompletedDate || currentUser.paymentCompletedDate || existingSubscription.lastPaidDate) : 
              existingSubscription.lastPaidDate,
            nextDueDate: updateData.nextDueDate || existingSubscription.nextDueDate,
            preferredSport: updateData.preferredSport || currentUser.preferredSport,
            preferredTimeSlot: updateData.preferredTimeSlot || currentUser.preferredTimeSlot,
            selectedCourt: updateData.selectedCourt || currentUser.selectedCourt,
            gracePeriod: gracePeriod,
            isOverdue: isOverdue,
            isPastGrace: isPastGrace,
            daysPastDue: daysPastDue,
            updatedAt: new Date()
          };

          await (Subscription.findByIdAndUpdate as any)(existingSubscription._id, updateSubscriptionData);
          console.log(`✅ Subscription updated for ${user.name} with payment status: ${subscriptionPaymentStatus}, overdue: ${isOverdue}`);
        }
      } catch (subscriptionError) {
        console.warn('⚠️ Failed to create subscription entry:', subscriptionError);
        // Don't fail the user update if subscription creation fails
      }
    }

    // Handle subscription amount updates for existing subscriptions when pricing fields change
    if (shouldUpdateSubscriptionAmount) {
      try {
        const existingSubscription = await (Subscription.findOne as any)({ 
          userId: user._id 
        });

        if (existingSubscription) {
          // Helper function to calculate subscription amount (function should be accessible here)
          function calculateSubscriptionAmount(champType?: string, subscriptionType?: string, gender?: string, preferredTimeSlot?: string) {
          return calculateMembershipPrice(siteSettings, {
            champType: champType || 'adult',
            subscriptionType: subscriptionType || 'monthly',
            gender,
            preferredTimeSlot,
            // coaching fee depends on the member's programme / sport
            preferredSport: updateData.preferredSport || currentUser.preferredSport,
            coachingProgram: updateData.coachingProgram || currentUser.coachingProgram,
          });
        }

          const newAmount = calculateSubscriptionAmount(
            updateData.champType || currentUser.champType,
            updateData.subscriptionType || currentUser.subscriptionType,
            updateData.gender || currentUser.gender,
            updateData.preferredTimeSlot || currentUser.preferredTimeSlot
          );

          // The amount of a recorded payment is what was paid — only an unpaid entry follows the new price
          const recorded = existingSubscription.paymentStatus === 'Paid';
          await (Subscription.findByIdAndUpdate as any)(existingSubscription._id, { 
            ...(recorded ? {} : { amount: newAmount }),
            subscriptionType: updateData.subscriptionType || currentUser.subscriptionType,
            preferredSport: updateData.preferredSport || currentUser.preferredSport,
            preferredTimeSlot: updateData.preferredTimeSlot || currentUser.preferredTimeSlot,
            selectedCourt: updateData.selectedCourt || currentUser.selectedCourt,
            updatedAt: new Date()
          });

          if (!recorded) console.log(`💰 SUBSCRIPTION AMOUNT UPDATED: ${user.name} subscription amount changed from ₹${existingSubscription.amount} to ₹${newAmount} due to pricing field changes`);
        }
      } catch (amountUpdateError) {
        console.error(`⚠️ Failed to update subscription amount for ${user.name}:`, amountUpdateError);
      }
    }

    // Handle subscription field updates (nextDueDate, dates, etc.) for existing subscriptions
    if (shouldUpdateSubscription) {
      try {
        const existingSubscription = await (Subscription.findOne as any)({ 
          userId: user._id 
        });

        if (existingSubscription) {
          console.log(`📝 Updating subscription fields for ${user.name}...`);
          
          // Prepare update object with only changed fields
          const subscriptionUpdate: any = {
            updatedAt: new Date()
          };

          // Update dates if provided
          if (updateData.nextDueDate !== undefined) {
            subscriptionUpdate.nextDueDate = updateData.nextDueDate;
            console.log(`  - nextDueDate: ${existingSubscription.nextDueDate} → ${updateData.nextDueDate}`);
          }
          
          if (updateData.subscriptionStartDate !== undefined) {
            subscriptionUpdate.startDate = updateData.subscriptionStartDate;
            console.log(`  - startDate: ${existingSubscription.startDate} → ${updateData.subscriptionStartDate}`);
          }
          
          if (updateData.subscriptionEndDate !== undefined) {
            subscriptionUpdate.endDate = updateData.subscriptionEndDate;
            console.log(`  - endDate: ${existingSubscription.endDate} → ${updateData.subscriptionEndDate}`);
          }

          if (updateData.paymentCompletedDate !== undefined) {
            subscriptionUpdate.lastPaidDate = updateData.paymentCompletedDate;
            console.log(`  - lastPaidDate: ${existingSubscription.lastPaidDate} → ${updateData.paymentCompletedDate}`);
          }

          // Update user details if changed
          if (updateData.name) subscriptionUpdate.userName = updateData.name;
          if (updateData.email) subscriptionUpdate.userEmail = updateData.email;
          if (updateData.mobile) subscriptionUpdate.userMobile = updateData.mobile;
          if (updateData.champId) subscriptionUpdate.champId = updateData.champId;
          if (updateData.preferredSport) subscriptionUpdate.preferredSport = updateData.preferredSport;
          if (updateData.preferredTimeSlot) subscriptionUpdate.preferredTimeSlot = updateData.preferredTimeSlot;
          if (updateData.selectedCourt) subscriptionUpdate.selectedCourt = updateData.selectedCourt;
          if (updateData.subscriptionType) subscriptionUpdate.subscriptionType = updateData.subscriptionType;

          // Recalculate overdue status if nextDueDate changed
          if (updateData.nextDueDate !== undefined) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const dueDateObj = new Date(updateData.nextDueDate);
            dueDateObj.setHours(0, 0, 0, 0);
            
            const diffTime = today.getTime() - dueDateObj.getTime();
            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            const gracePeriod = user.gracePeriodDays || existingSubscription.gracePeriod || 7;
            
            const paymentStatus = existingSubscription.paymentStatus || 'Pending';
            const isOverdue = diffDays > 0 && paymentStatus !== 'Paid';
            const isPastGrace = diffDays > gracePeriod && paymentStatus !== 'Paid';
            const daysPastDue = Math.max(diffDays, 0);

            subscriptionUpdate.isOverdue = isOverdue;
            subscriptionUpdate.isPastGrace = isPastGrace;
            subscriptionUpdate.daysPastDue = daysPastDue;
            subscriptionUpdate.gracePeriod = gracePeriod;
          }

          await (Subscription.findByIdAndUpdate as any)(existingSubscription._id, subscriptionUpdate);
          console.log(`✅ SUBSCRIPTION UPDATED: ${user.name} subscription ${existingSubscription._id} updated with new field values`);
        } else {
          console.log(`ℹ️ No subscription found for ${user.name} to update`);
        }
      } catch (subscriptionUpdateError) {
        console.error(`⚠️ Failed to update subscription fields for ${user.name}:`, subscriptionUpdateError);
      }
    }

    // What the owner chose for the recorded payment — done last, so nothing above can undo it
    let recordedFeeResult: "removed" | "changed" | undefined;
    if (feeAction?.action === "remove") {
      const removed = await removeFeePeriod(userId, feeAction.id, { paidOnly: true });
      if (removed) {
        recordedFeeResult = "removed";
        console.log(`🗑️ Recorded payment of ₹${removed.amount} removed for ${user.name} (${user.champId}) by ${feeAction.by || "the owner"}: not paid`);
      }
    } else if (feeAction?.action === "amount") {
      const changed = await changeFeeAmount({ userId, subscriptionId: feeAction.id, amount: feeAction.amount, adminName: feeAction.by });
      if (changed.before !== changed.amount) recordedFeeResult = "changed";
    }
    const saved = recordedFeeResult ? (await (User.findById as any)(userId).select("-password -__v")) || user : user;

    return NextResponse.json({
      success: true,
      message: "User updated successfully",
      user: saved,
      subscriptionCreated,
      recordedFee: recordedFeeResult,
    });
  } catch (error) {
    console.error("Error updating user:", error);
    return NextResponse.json(
      { message: "Error updating user", error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}

// DELETE - Delete a specific user and their associated bookings
export async function DELETE(req: NextRequest, { params }: { params: { userId: string } }) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    await connectToMongoose();

    const { userId } = params;

    if (!userId) {
      return NextResponse.json(
        { message: "User ID is required", success: false },
        { status: 400 }
      );
    }

    // First, check if user exists
    const user = await (User.findById as any)(userId);
    
    if (!user) {
      return NextResponse.json(
        { message: "User not found", success: false },
        { status: 404 }
      );
    }

    // Delete all bookings associated with this user
    // We'll match by email and phone to catch all bookings
    // (only real values: an empty email would match every walk-in booking)
    const theirs: any[] = [];
    if (String(user.email || "").trim()) theirs.push({ customerEmail: user.email });
    if (String(user.phone || user.mobile || "").trim()) theirs.push({ customerPhone: user.phone || user.mobile });
    const deletedBookings = theirs.length > 0 ? await (Booking.deleteMany as any)({ $or: theirs }) : { deletedCount: 0 };

    // Delete the user
    await (User.findByIdAndDelete as any)(userId);
    forgetAccountState(userId); // their sessions end with the account

    return NextResponse.json({
      success: true,
      message: `User deleted successfully. Also deleted ${deletedBookings.deletedCount} associated bookings.`,
    });
  } catch (error) {
    console.error("Error deleting user:", error);
    return NextResponse.json(
      { message: "Error deleting user", error: error instanceof Error ? error.message : "Unknown error", success: false },
      { status: 500 }
    );
  }
}