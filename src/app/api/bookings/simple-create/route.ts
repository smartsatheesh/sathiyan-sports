import { NextRequest, NextResponse } from 'next/server';
import { connectToMongoose } from '@/app/server/mongodb';
import Booking from '@/app/models/Booking';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/app/lib/authConfig';
import { addDaysFromISTDayStart, getISTDayStart, getISTTodayStart, toISTDateString } from '@/app/lib/istDate';
import { endedSlot, isHalfHourSlot } from '@/app/lib/bookingSlots';
import { isStaff } from '@/app/lib/roles';
import { findBlockingConflicts } from '@/app/lib/bookingConflicts';
import { getSiteSettings } from '@/app/lib/settings.server';
import { bookingPeople, bookingRuleError, calculateBookingPrice, DECORATION_KEY, EVENTS_SPORT, extraFor, getCourt } from '@/app/lib/pricing';
import { rememberCustomer } from '@/app/lib/customers.server';
import { bookingDiscount, spreadAmount } from '@/app/lib/bookingPayment';

function parseTimeSlots(timeSlot?: string, timeSlots?: string[]): string[] {
  if (Array.isArray(timeSlots) && timeSlots.length > 0) {
    return [...new Set(timeSlots.map((slot) => slot.trim()).filter(Boolean))];
  }

  if (!timeSlot) return [];
  return [...new Set(timeSlot.split(',').map((slot) => slot.trim()).filter(Boolean))];
}

function splitCrossMidnightSlots(slots: string[]): {
  spansMidnight: boolean;
  sameDaySlots: string[];
  nextDaySlots: string[];
} {
  const earlyMorningSlots: string[] = [];
  const regularSlots: string[] = [];

  slots.forEach((slot) => {
    const [start] = slot.split(' - ');
    const [hourText] = (start || '').split(':');
    const hour = Number(hourText);

    if (!Number.isNaN(hour) && hour >= 0 && hour < 5) {
      earlyMorningSlots.push(slot);
    } else {
      regularSlots.push(slot);
    }
  });

  const spansMidnight = regularSlots.length > 0 && earlyMorningSlots.length > 0;

  if (!spansMidnight) {
    return {
      spansMidnight: false,
      sameDaySlots: slots,
      nextDaySlots: [],
    };
  }

  return {
    spansMidnight: true,
    sameDaySlots: regularSlots,
    nextDaySlots: earlyMorningSlots,
  };
}

const BADMINTON_COURTS = ['S1', 'S2', 'S3'];
const TIME_PASSED = 'That time has already passed. Please choose a later time.';
// Every sport is booked in half-hour slots ("18:00 - 18:30"). Anything else — a page left open
// from before functions moved to start + length — would be priced and blocked wrongly.
const STALE_PAGE = 'Please refresh the page and choose the time again.';
const badSlot = (slots: string[]) => slots.some((slot) => typeof slot !== 'string' || !isHalfHourSlot(slot));
// A play date is a calendar day, "2027-01-09". A full timestamp would be priced as one day
// (its first ten characters) and stored as another (the India day it falls on).
const badDate = (value: unknown) => typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value);
const BAD_DATE = 'Please choose the date again.';
// the customer's name and number are short pieces of text: they are shown to the owner and the
// name can appear on the home page's "Booking champs" board
const badCustomer = (c: any) => [c?.name, c?.phone, c?.email ?? ''].some((v) => typeof v !== 'string' || v.length > 120 || /[<>]/.test(v));
const BAD_CUSTOMER = 'Please check the name, phone number and email';
const EVENT_TYPES: string[] = (Booking as any).schema.path('eventType').enumValues;
const newReference = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 6).toUpperCase()}`;

interface GroupLine {
  court: string;
  slots: string[]; // picked on the selected day's grid
  nextSlots: string[]; // picked on the next-day overlap grid (00:00–05:00 of the following day)
}

/**
 * Several badminton courts in one checkout (S1 6–7, S2 7–8 …): one Booking per court sharing a
 * `groupRef`, priced per court on the server, every court conflict-checked before anything is
 * saved, paid and confirmed together (lib/payments.server.ts follows the group).
 */
async function createGroupBooking(opts: {
  sport: string;
  date: string;
  rawLines: any[];
  customerInfo: any;
  isAdmin: boolean;
  requestedPrice: unknown;
  /** a discount the owner gives on the whole group; shared between the courts */
  discount?: unknown;
  paymentReference?: string;
  /** the signed-in customer's own account (never a staff account booking for someone) */
  bookedBy?: string;
}) {
  const { sport, date, customerInfo, isAdmin } = opts;
  if (badDate(date)) return NextResponse.json({ success: false, message: BAD_DATE }, { status: 400 });
  if (sport !== 'Shuttle Badminton') {
    return NextResponse.json({ success: false, message: 'Only badminton courts can be booked together' }, { status: 400 });
  }
  if (!date || !customerInfo?.name || !customerInfo?.phone) {
    return NextResponse.json({ success: false, message: 'Missing required booking information' }, { status: 400 });
  }
  if (badCustomer(customerInfo)) return NextResponse.json({ success: false, message: BAD_CUSTOMER }, { status: 400 });

  const lines: GroupLine[] = [];
  for (const raw of opts.rawLines) {
    const court = String(raw?.court || '');
    if (!BADMINTON_COURTS.includes(court)) {
      return NextResponse.json({ success: false, message: 'Choose a court (S1, S2 or S3) for each line' }, { status: 400 });
    }
    if (lines.some((l) => l.court === court)) {
      return NextResponse.json({ success: false, message: `Court ${court} is listed twice` }, { status: 400 });
    }
    const slots = parseTimeSlots(undefined, raw?.timeSlots);
    const nextSlots = parseTimeSlots(undefined, raw?.nextDayTimeSlots);
    if (badSlot([...slots, ...nextSlots])) {
      return NextResponse.json({ success: false, message: STALE_PAGE }, { status: 400 });
    }
    if (slots.length + nextSlots.length > 0) lines.push({ court, slots, nextSlots });
  }
  if (lines.length === 0) {
    return NextResponse.json({ success: false, message: 'No valid time slots selected' }, { status: 400 });
  }

  const settings = await getSiteSettings();
  const courtPrice = getCourt(settings, sport);
  if (!courtPrice || !courtPrice.active) {
    return NextResponse.json({ success: false, message: 'This sport is not available for booking' }, { status: 400 });
  }

  const bookingDate = getISTDayStart(date);
  const nextDate = addDaysFromISTDayStart(bookingDate, 1);
  // Courts picked only after midnight on the booking day are bookings for the next date
  const firstDate = lines.some((l) => l.slots.length > 0) ? bookingDate : nextDate;
  if (!isAdmin && firstDate < getISTTodayStart()) {
    return NextResponse.json({ success: false, message: 'Past-date booking is allowed only for admins' }, { status: 403 });
  }
  // Customers can't book a slot that has already ended (India time); the owner may back-fill
  if (!isAdmin) {
    const day = String(date).slice(0, 10);
    const nextDay = toISTDateString(nextDate);
    for (const line of lines) {
      const split = splitCrossMidnightSlots(line.slots);
      const ended = line.nextSlots.length > 0
        ? endedSlot(day, line.slots) || endedSlot(nextDay, line.nextSlots)
        : split.spansMidnight
          ? endedSlot(day, split.sameDaySlots) || endedSlot(nextDay, split.nextDaySlots)
          : endedSlot(day, line.slots);
      if (ended) return NextResponse.json({ success: false, message: `Court ${line.court}: ${TIME_PASSED}` }, { status: 400 });
    }
  }

  // Price each court from the owner's settings; customers must follow the booking rules
  const prices: number[] = [];
  for (const line of lines) {
    const priceInput = { sport, date: String(date).slice(0, 10), slots: [...line.slots, ...line.nextSlots] };
    const ruleError = isAdmin ? null : bookingRuleError(settings, priceInput);
    if (ruleError) return NextResponse.json({ success: false, message: `Court ${line.court}: ${ruleError}` }, { status: 400 });
    prices.push(calculateBookingPrice(settings, priceInput)!.total);
  }
  // An admin may override the group total (negotiated rate); it is spread across the courts
  const computedTotal = prices.reduce((a, b) => a + b, 0);
  const adminTotal = Number(opts.requestedPrice);
  if (isAdmin && Number.isFinite(adminTotal) && adminTotal >= 0 && adminTotal !== computedTotal) {
    let allocated = 0;
    prices.forEach((p, i) => {
      const share = i === prices.length - 1 ? adminTotal - allocated : Math.round((computedTotal ? p / computedTotal : 1 / prices.length) * adminTotal);
      prices[i] = share;
      allocated += share;
    });
  }
  // A discount is the owner's to give. It comes off the group's amount and each court keeps its share.
  const discounts = isAdmin
    ? spreadAmount(bookingDiscount(opts.discount, prices.reduce((a, b) => a + b, 0)), prices)
    : prices.map(() => 0);

  // Work out each court's dates the same way a single booking does, then check every court
  // before saving anything, so a clash on one court leaves nothing half booked
  const docs: any[] = [];
  for (const [i, line] of lines.entries()) {
    let primaryDate = bookingDate;
    let primarySlots = line.slots;
    let secondaryDate: Date | undefined;
    let secondarySlots: string[] | undefined;
    if (line.nextSlots.length > 0 && line.slots.length > 0) {
      secondaryDate = nextDate;
      secondarySlots = line.nextSlots;
    } else if (line.nextSlots.length > 0) {
      primaryDate = nextDate;
      primarySlots = line.nextSlots;
    } else {
      const split = splitCrossMidnightSlots(line.slots);
      if (split.spansMidnight) {
        primaryDate = nextDate;
        primarySlots = split.nextDaySlots;
        secondaryDate = bookingDate;
        secondarySlots = split.sameDaySlots;
      }
    }

    const conflicts = [
      ...(await findBlockingConflicts(sport, primaryDate, primarySlots, line.court)),
      ...(secondaryDate && secondarySlots ? await findBlockingConflicts(sport, secondaryDate, secondarySlots, line.court) : []),
    ];
    if (conflicts.length > 0) {
      return NextResponse.json(
        { success: false, message: `Court ${line.court}: a selected slot is already blocked by a confirmed booking` },
        { status: 409 }
      );
    }

    docs.push({
      sport,
      date: primaryDate,
      timeSlots: primarySlots,
      nextDayDate: secondaryDate,
      nextDayTimeSlots: secondarySlots,
      court: line.court,
      customerName: customerInfo.name,
      customerEmail: customerInfo.email,
      customerPhone: customerInfo.phone,
      ...(opts.bookedBy && { userId: opts.bookedBy }),
      totalAmount: prices[i] - discounts[i],
      ...(discounts[i] > 0 && { discount: discounts[i] }),
      paymentStatus: 'pending',
      paymentReference: opts.paymentReference || '',
      bookingStatus: isAdmin ? 'confirmed' : 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  const groupRef = newReference('BG');
  const created: any[] = [];
  for (const doc of docs) {
    created.push(await (Booking.create as any)({ ...doc, bookingReference: newReference('BK'), groupRef }));
  }
  await rememberCustomer(customerInfo);

  const bookings = created.map((b) => ({
    id: b._id,
    bookingReference: b.bookingReference,
    sport: b.sport,
    court: b.court,
    date: b.date,
    nextDayDate: b.nextDayDate,
    timeSlots: b.timeSlots,
    nextDayTimeSlots: b.nextDayTimeSlots,
    totalAmount: b.totalAmount,
    discount: b.discount,
    bookingStatus: b.bookingStatus,
    paymentStatus: b.paymentStatus,
  }));
  return NextResponse.json({
    success: true,
    message: isAdmin
      ? `✅ ${bookings.length} court${bookings.length > 1 ? 's' : ''} confirmed and blocked immediately.`
      : '✅ Booking created as pending. Courts will be blocked after admin approval.',
    group: {
      ref: groupRef,
      totalAmount: prices.reduce((a, b) => a + b, 0) - discounts.reduce((a, b) => a + b, 0),
      discount: discounts.reduce((a, b) => a + b, 0),
      // one UPI payment covers the whole group; the server adds up the courts
      paymentBookingId: created[0]._id,
    },
    bookings,
    booking: bookings[0],
  });
}

export async function POST(request: NextRequest) {
  try {
    await connectToMongoose();
    const session = await getServerSession(authOptions);
    const isAdmin = session?.user?.role === 'admin';
    // A customer's own booking carries their account, which is what "My bookings" goes by. The
    // desk books for other people, so a staff account is never recorded as the customer.
    const bookedBy = session?.user?.id && !isStaff(session.user.role) ? String(session.user.id) : undefined;

    const body = await request.json();
    if (Array.isArray(body.lines)) {
      return await createGroupBooking({
        sport: body.sport,
        date: body.date,
        rawLines: body.lines,
        customerInfo: body.customerInfo,
        isAdmin,
        requestedPrice: body.totalPrice,
        discount: body.discount,
        paymentReference: body.paymentReference,
        bookedBy,
      });
    }
    const { 
      sport,
      date,
      timeSlot,
      timeSlots,
      nextDayDate: requestedNextDayDate,
      nextDayTimeSlots,
      court,
      customerInfo,
      totalPrice: requestedPrice,
      extras,
      people,
      paymentReference
    } = body;

    // Validate court selection for Shuttle Badminton
    if (sport === "Shuttle Badminton" && !court) {
      return NextResponse.json(
        { success: false, message: 'Court selection is required for Shuttle Badminton' },
        { status: 400 }
      );
    }

    // Validate required fields
    if (!sport || !date || (!timeSlot && (!Array.isArray(timeSlots) || timeSlots.length === 0)) || !customerInfo?.name || !customerInfo?.phone) {
      return NextResponse.json(
        { success: false, message: 'Missing required booking information' },
        { status: 400 }
      );
    }
    if (badDate(date) || (requestedNextDayDate !== undefined && requestedNextDayDate !== null && requestedNextDayDate !== '' && badDate(requestedNextDayDate))) {
      return NextResponse.json({ success: false, message: BAD_DATE }, { status: 400 });
    }
    if (badCustomer(customerInfo)) return NextResponse.json({ success: false, message: BAD_CUSTOMER }, { status: 400 });

    const parsedSlots = parseTimeSlots(timeSlot, timeSlots);
    const parsedNextDaySlots = parseTimeSlots(undefined, nextDayTimeSlots);
    const hasExplicitNextDayPayload = Boolean(requestedNextDayDate) && parsedNextDaySlots.length > 0;
    if (parsedSlots.length === 0) {
      return NextResponse.json(
        { success: false, message: 'No valid time slots selected' },
        { status: 400 }
      );
    }
    if (badSlot([...parsedSlots, ...parsedNextDaySlots])) {
      return NextResponse.json({ success: false, message: STALE_PAGE }, { status: 400 });
    }

    // Price is always calculated on the server from the owner's settings;
    // only an admin may override it (e.g. a negotiated rate).
    const settings = await getSiteSettings();
    const courtPrice = getCourt(settings, sport);
    if (!courtPrice || !courtPrice.active) {
      return NextResponse.json(
        { success: false, message: 'This sport is not available for booking' },
        { status: 400 }
      );
    }
    const priceInput = {
      sport,
      date: String(date).slice(0, 10),
      slots: [...parsedSlots, ...(hasExplicitNextDayPayload ? parsedNextDaySlots : [])],
      extras,
      people: courtPrice.perPerson ? Number(people) : undefined,
    };
    // Customers must follow the booking rules (weekday turf blocks, minimum players); admins may override
    const ruleError = isAdmin ? null : bookingRuleError(settings, priceInput);
    if (ruleError) {
      return NextResponse.json({ success: false, message: ruleError }, { status: 400 });
    }
    const price = calculateBookingPrice(settings, priceInput);
    const players = courtPrice.perPerson ? bookingPeople(courtPrice, people) : undefined;

    // Decoration with a function: optional, at the price in Settings (0 = to be agreed). The owner
    // may type the amount agreed with the customer.
    const decorationWanted = Boolean(extraFor(settings, DECORATION_KEY, sport)) && Number(extras?.[DECORATION_KEY]) > 0;
    const agreedDecoration = Number(body.decorationAmount);
    const decorationAmount = !decorationWanted
      ? 0
      : isAdmin && body.decorationAmount !== undefined && body.decorationAmount !== null && body.decorationAmount !== '' && Number.isFinite(agreedDecoration) && agreedDecoration >= 0
        ? Math.round(agreedDecoration)
        : price!.decoration;
    const computedTotal = price!.total - price!.decoration + decorationAmount;

    const adminPrice = Number(requestedPrice);
    const fullPrice = isAdmin && Number.isFinite(adminPrice) && adminPrice >= 0 ? adminPrice : computedTotal;
    // A discount is the owner's to give (a customer can never name one). It comes off the amount,
    // and the booking keeps it so the message, the booking list and the editor can show it.
    const discount = isAdmin ? bookingDiscount(body.discount, fullPrice) : 0;
    const totalPrice = fullPrice - discount;

    // What the function is, as asked on the booking form
    const eventFields = sport === EVENTS_SPORT
      ? {
          eventType: EVENT_TYPES.includes(customerInfo.eventType) ? customerInfo.eventType : undefined,
          specialRequirements: String(customerInfo.specialRequirements || '').trim().slice(0, 1000) || undefined,
          totalHours: price!.hours,
          ...(decorationWanted && { decoration: true, decorationAmount }),
        }
      : {};

    const bookingDate = getISTDayStart(date);
    const todayStart = getISTTodayStart();

    // Only admins can create bookings for past dates
    if (!isAdmin && bookingDate < todayStart) {
      return NextResponse.json(
        { success: false, message: 'Past-date booking is allowed only for admins' },
        { status: 403 }
      );
    }

    const { spansMidnight, sameDaySlots, nextDaySlots } = splitCrossMidnightSlots(parsedSlots);

    // Customers can't book a slot that has already ended (India time); the owner may back-fill
    if (!isAdmin) {
      const day = String(date).slice(0, 10);
      const nextDay = toISTDateString(addDaysFromISTDayStart(bookingDate, 1));
      const ended = hasExplicitNextDayPayload
        ? endedSlot(day, parsedSlots) || endedSlot(String(requestedNextDayDate).slice(0, 10), parsedNextDaySlots)
        : spansMidnight
          ? endedSlot(day, sameDaySlots) || endedSlot(nextDay, nextDaySlots)
          : endedSlot(day, parsedSlots);
      if (ended) {
        return NextResponse.json({ success: false, message: TIME_PASSED }, { status: 400 });
      }
    }

    if (hasExplicitNextDayPayload) {
      const explicitPrimaryDate = getISTDayStart(date);
      const explicitSecondaryDate = getISTDayStart(requestedNextDayDate as string);

      const sameDayConflicts = await findBlockingConflicts(sport, explicitPrimaryDate, parsedSlots, court);
      if (sameDayConflicts.length > 0) {
        return NextResponse.json(
          {
            success: false,
            message: 'Selected slot is already blocked by a confirmed booking',
          },
          { status: 409 }
        );
      }

      const explicitNextDayConflicts = await findBlockingConflicts(sport, explicitSecondaryDate, parsedNextDaySlots, court);
      if (explicitNextDayConflicts.length > 0) {
        return NextResponse.json(
          {
            success: false,
            message: 'Next-day slot is already blocked by a confirmed booking',
          },
          { status: 409 }
        );
      }

      const bookingReference = `BK_${Date.now()}_${Math.random().toString(36).substr(2, 6).toUpperCase()}`;
      const finalBookingStatus = isAdmin ? 'confirmed' : 'pending';

      const bookingData = {
        bookingReference,
        sport,
        date: explicitPrimaryDate,
        timeSlots: parsedSlots,
        nextDayDate: explicitSecondaryDate,
        nextDayTimeSlots: parsedNextDaySlots,
        court: court || undefined,
        players,
        ...eventFields,
        customerName: customerInfo.name,
        customerEmail: customerInfo.email,
        customerPhone: customerInfo.phone,
        ...(bookedBy && { userId: bookedBy }),
        totalAmount: totalPrice,
        ...(discount > 0 && { discount }),
        paymentStatus: 'pending',
        paymentReference: paymentReference || '',
        bookingStatus: finalBookingStatus,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const booking = await (Booking.create as any)(bookingData);
    // keep the customer book current so the desk can prefill them next time
    await rememberCustomer(customerInfo);

      return NextResponse.json({
        success: true,
        message: isAdmin
          ? '✅ Admin booking confirmed and blocked immediately.'
          : '✅ Booking created as pending. Slot will be blocked after admin approval.',
        booking: {
          id: booking._id,
          bookingReference: booking.bookingReference,
          sport: booking.sport,
          date: booking.date,
          nextDayDate: booking.nextDayDate,
          timeSlots: booking.timeSlots,
          nextDayTimeSlots: booking.nextDayTimeSlots,
          totalAmount: booking.totalAmount,
          discount: booking.discount,
          decoration: booking.decoration,
          decorationAmount: booking.decorationAmount,
          bookingStatus: booking.bookingStatus,
          paymentStatus: booking.paymentStatus
        }
      });
    }

    const sameDayConflicts = await findBlockingConflicts(sport, bookingDate, sameDaySlots, court);
    if (sameDayConflicts.length > 0) {
      return NextResponse.json(
        {
          success: false,
          message: 'Selected slot is already blocked by a confirmed booking',
        },
        { status: 409 }
      );
    }

    let derivedNextDayDate: Date | undefined;
    if (spansMidnight && nextDaySlots.length > 0) {
      derivedNextDayDate = addDaysFromISTDayStart(bookingDate, 1);

      const nextDayConflicts = await findBlockingConflicts(sport, derivedNextDayDate, nextDaySlots, court);
      if (nextDayConflicts.length > 0) {
        return NextResponse.json(
          {
            success: false,
            message: 'Next-day slot is already blocked by a confirmed booking',
          },
          { status: 409 }
        );
      }
    }

    // Generate booking reference
    const bookingReference = `BK_${Date.now()}_${Math.random().toString(36).substr(2, 6).toUpperCase()}`;

    const finalBookingStatus = isAdmin ? 'confirmed' : 'pending';

    const primaryDate = spansMidnight && derivedNextDayDate ? derivedNextDayDate : bookingDate;
    const primarySlots = spansMidnight ? nextDaySlots : sameDaySlots;
    const secondaryDate = spansMidnight ? bookingDate : undefined;
    const secondarySlots = spansMidnight ? sameDaySlots : undefined;

    // Blocking is based only on bookingStatus.
    const bookingData = {
      bookingReference,
      sport,
      date: primaryDate,
      timeSlots: primarySlots,
      nextDayDate: secondaryDate,
      nextDayTimeSlots: secondarySlots,
      court: court || undefined, // Include court for Shuttle Badminton
      players,
      ...eventFields,
      customerName: customerInfo.name,
      customerEmail: customerInfo.email,
      customerPhone: customerInfo.phone,
      ...(bookedBy && { userId: bookedBy }),
      totalAmount: totalPrice,
      ...(discount > 0 && { discount }),
      paymentStatus: 'pending', // Payment can be collected later after customer plays
      paymentReference: paymentReference || '',
      bookingStatus: finalBookingStatus,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const booking = await (Booking.create as any)(bookingData);
    // keep the customer book current so the desk can prefill them next time
    await rememberCustomer(customerInfo);


    return NextResponse.json({
      success: true,
      message: isAdmin
        ? '✅ Admin booking confirmed and blocked immediately.'
        : '✅ Booking created as pending. Slot will be blocked after admin approval.',
      booking: {
        id: booking._id,
        bookingReference: booking.bookingReference,
        sport: booking.sport,
        date: booking.date,
        nextDayDate: booking.nextDayDate,
        timeSlots: booking.timeSlots, // Use timeSlots (plural) from the model
        nextDayTimeSlots: booking.nextDayTimeSlots,
        totalAmount: booking.totalAmount,
        discount: booking.discount,
        decoration: booking.decoration,
        decorationAmount: booking.decorationAmount,
        bookingStatus: booking.bookingStatus, // Use bookingStatus from the model
        paymentStatus: booking.paymentStatus
      }
    });

  } catch (error: any) {
    console.error('Booking creation error:', error);
    
    return NextResponse.json(
      { 
        success: false, 
        message: 'Failed to create booking',
        error: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error'
      },
      { status: 500 }
    );
  }
}
