import { NextRequest, NextResponse } from 'next/server';
import { connectToMongoose } from '../../../server/mongodb';
import Tournament from '../../../models/Tournament';
import Player from '../../../models/Player';
import { divisionFor, entryFee, sportRules, competitionOf } from '@/app/lib/tournamentSports';

export async function POST(request: NextRequest) {
  try {
    await connectToMongoose();

    const body = await request.json();
    const {
      tournamentId,
      name,
      phone,
      clubName,
      partnerName,
      captainName,
      sex,
      ageCategory,
      eventType,
      paymentChoice,
    } = body;

    if (!tournamentId || !name || !phone || !ageCategory) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      );
    }

    if (sex && !['Male', 'Female', 'Other'].includes(sex)) {
      return NextResponse.json(
        { success: false, error: 'Invalid sex value' },
        { status: 400 }
      );
    }

    const normalizedPhone = String(phone).replace(/\D/g, '');
    if (normalizedPhone.length < 10) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid phone number' },
        { status: 400 }
      );
    }

    const tournament = await (Tournament.findById as any)(tournamentId);
    if (!tournament) {
      return NextResponse.json(
        { success: false, error: 'Tournament not found' },
        { status: 404 }
      );
    }

    // The fee is the tournament's own. A tournament at 0 is free: no payment choice is asked
    // for and none is stored, and the registration owes nothing.
    const registrationFee = entryFee(tournament);
    const free = registrationFee === 0;
    if (!free && !['pay_now', 'pay_later'].includes(paymentChoice)) {
      return NextResponse.json(
        { success: false, error: 'Please choose how you will pay' },
        { status: 400 }
      );
    }

    // Events and age groups depend on the sport (teams for football/cricket, Kata/Kumite for karate...)
    const rules = sportRules(tournament.sport);
    const event = rules.team ? 'Team' : eventType;
    if (!rules.ageCategories.includes(ageCategory)) {
      return NextResponse.json({ success: false, error: 'Invalid age category' }, { status: 400 });
    }
    if (!rules.team && !rules.events.includes(event)) {
      return NextResponse.json({ success: false, error: 'Invalid event type' }, { status: 400 });
    }
    if (rules.partnerEvents.includes(event) && !String(partnerName || '').trim()) {
      return NextResponse.json({ success: false, error: "Please enter your partner's name" }, { status: 400 });
    }
    if (!rules.team && !sex) {
      return NextResponse.json({ success: false, error: 'Please choose male, female or other' }, { status: 400 });
    }
    if (rules.team && !String(captainName || '').trim()) {
      return NextResponse.json({ success: false, error: "Please enter the captain's name" }, { status: 400 });
    }
    // An inter-club tournament is drawn club against club, so the club must be known
    if (competitionOf(tournament) === 'interclub' && !String(clubName || '').trim()) {
      return NextResponse.json({ success: false, error: 'Please enter your club or academy name — this is an inter-club tournament' }, { status: 400 });
    }

    if (tournament.status !== 'upcoming') {
      return NextResponse.json(
        { success: false, error: 'Registration is closed for this tournament' },
        { status: 400 }
      );
    }

    if (tournament.registrationDeadline && new Date() > new Date(tournament.registrationDeadline)) {
      return NextResponse.json(
        { success: false, error: 'Registration deadline has passed' },
        { status: 400 }
      );
    }

    const maxParticipants = Number(tournament.maxParticipants || tournament.maxPlayers || 40);
    const currentPlayers = await (Player.countDocuments as any)({ tournamentId });
    if (currentPlayers >= maxParticipants) {
      return NextResponse.json(
        { success: false, error: 'Tournament is full' },
        { status: 400 }
      );
    }

    // Normalize to last 10 digits to handle +91 prefix variants
    const last10 = normalizedPhone.slice(-10);
    const existingRegistration = await (Player.findOne as any)({
      tournamentId,
      $or: [
        { mobile: { $in: [normalizedPhone, last10, `91${last10}`, `+91${last10}`] } },
        { phone: { $in: [normalizedPhone, last10, `91${last10}`, `+91${last10}`] } },
      ],
    });

    if (existingRegistration) {
      return NextResponse.json(
        { success: false, error: 'This phone number is already registered for this tournament' },
        { status: 400 }
      );
    }

    // For a paid tournament the payment proof is submitted separately via /api/payments and
    // confirmed by an admin.
    const player = new Player({
      tournamentId,
      name: String(name).trim(),
      phone: normalizedPhone,
      mobile: normalizedPhone,
      clubName: clubName ? String(clubName).trim() : undefined,
      partnerName: rules.partnerEvents.includes(event) && partnerName ? String(partnerName).trim() : undefined,
      teamName: rules.team ? String(name).trim() : undefined,
      captainName: rules.team ? String(captainName).trim() : undefined,
      category: divisionFor(tournament.sport, ageCategory, event),
      sex: rules.team ? undefined : sex,
      eventType: event,
      isRegisteredUser: false,
      registrationFee,
      paymentChoice: free ? undefined : paymentChoice,
      registrationSource: 'public',
      registeredAt: new Date(),
      paymentStatus: free ? 'completed' : 'pending',
    });

    await player.save();

    return NextResponse.json({
      success: true,
      message: 'Tournament registration successful',
      data: {
        registrationId: String(player._id),
        tournamentName: tournament.name,
        name: player.name,
        phone: player.mobile,
        sex,
        category: player.category,
        eventType: event,
        registrationFee,
        free,
        paymentChoice: free ? null : paymentChoice,
        paymentStatus: player.paymentStatus,
      },
    });
  } catch (error) {
    console.error('Public tournament registration error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to register for tournament' },
      { status: 500 }
    );
  }
}
