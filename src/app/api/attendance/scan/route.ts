import { NextResponse } from 'next/server';
import { connectToMongoose } from '@/app/server/mongodb';
import Attendance from '@/app/models/Attendance';
import User from '@/app/models/User';
import { firstName, isLiveSession, istTime, istToday, minutesBetween, sessionEndsAt } from '@/app/lib/attendance';
import { dayStats, invalidateAttendanceCache, memberStanding, sessionOut } from '@/app/lib/attendance.server';

export const dynamic = 'force-dynamic';

// The door QR opens /attendance?checkin=1, which posts here with the member's ChampID.
// First scan of the day checks in. Scanning again while checked in asks before checking out
// (`confirmLogout: true` does it); scanning after a completed session asks before a second
// check-in (`checkInAgain: true`). Attendance counts once per day either way.
export async function POST(request: Request) {
  try {
    await connectToMongoose();

    const { champId, qrData, mobile, confirmLogout, checkInAgain } = await request.json();

    // Check if this is the universal QR code scan
    if (qrData === 'SATHIYAN_SPORTS_ATTENDANCE') {
      return NextResponse.json({
        success: true,
        action: 'universal_scan',
        message: 'Please enter your ChampID to mark attendance',
        requiresChampId: true
      });
    }

    if (!champId) {
      return NextResponse.json(
        { success: false, message: 'ChampID is required' },
        { status: 400 }
      );
    }

    const upperChampId = String(champId).toUpperCase().trim();

    // Verify user exists
    const user = await (User.findOne as any)({ champId: upperChampId });
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Invalid ChampID. User not found.' },
        { status: 404 }
      );
    }

    // Verify mobile number if provided
    if (mobile && user.mobile && user.mobile !== String(mobile)) {
      return NextResponse.json(
        { success: false, message: 'Mobile number does not match our records.' },
        { status: 400 }
      );
    }

    const today = istToday();
    const name = firstName(user.name) || user.name;
    const info = new Map([[upperChampId, { champId: upperChampId, name: user.name, sport: user.preferredSport || '', champType: user.champType || '', subscribed: user.subscribed === 'yes', userId: String(user._id) }]]);
    // never the mobile number: a ChampID is easy to guess, and the answer goes to whoever sent it
    const person = { champId: upperChampId, name: user.name };

    // A check-in is live for two hours. An older open session (a morning scan with no
    // check-out) is closed at check-in + 2 h, and this scan counts as one after a completed
    // session: it asks before a second check-in instead of offering a check-out.
    let activeSession = await Attendance.findActiveSession(upperChampId, today);
    if (activeSession && !isLiveSession(activeSession)) {
      await activeSession.markLogout(true, sessionEndsAt(activeSession.loginTime));
      invalidateAttendanceCache();
      activeSession = null;
    }

    // An open session: ask before checking out
    if (activeSession) {
      const minutesIn = minutesBetween(activeSession.loginTime, new Date());
      if (!confirmLogout) {
        return NextResponse.json({
          success: true,
          action: 'already_in',
          message: `${name}, you checked in at ${istTime(activeSession.loginTime)} (${minutesIn} min ago). Check out now?`,
          data: { ...person, loginTime: activeSession.loginTime, minutesIn, sessionId: activeSession._id },
        });
      }
      await activeSession.markLogout(false);
      invalidateAttendanceCache();
      const [standing, stats] = await Promise.all([memberStanding(upperChampId), dayStats(today)]);
      return NextResponse.json({
        success: true,
        action: 'logout',
        message: `Bye ${name}! ${istTime(activeSession.loginTime)} – ${istTime(activeSession.logoutTime!)}. See you tomorrow.`,
        data: {
          ...person,
          loginTime: activeSession.loginTime,
          logoutTime: activeSession.logoutTime,
          duration: activeSession.duration,
          sessionId: activeSession._id,
        },
        standing,
        today: { checkedIn: stats.summary.checkedIn, onGround: stats.summary.onGround },
      });
    }

    // Already done for the day: ask before a second session (the day still counts once)
    const doneToday = await (Attendance.findOne as any)({ champId: upperChampId, date: today, status: 'completed' }).sort({ loginTime: -1 });
    if (doneToday && !checkInAgain) {
      const standing = await memberStanding(upperChampId);
      const last = sessionOut(doneToday, info);
      return NextResponse.json({
        success: true,
        action: 'already_done',
        message: `${name}, you're already marked present today (${istTime(last.loginTime)} – ${istTime(last.logoutTime!)}). Check in again?`,
        data: { ...person, loginTime: last.loginTime, logoutTime: last.logoutTime, duration: last.minutes, sessionId: last.id },
        standing,
      });
    }

    const newSession = new Attendance({
      champId: upperChampId,
      loginTime: new Date(),
      date: today,
      status: 'active'
    });
    await newSession.save();
    invalidateAttendanceCache();

    const [standing, stats] = await Promise.all([memberStanding(upperChampId), dayStats(today)]);
    const cheer = standing.streak >= 2 ? ` ${standing.streak} days in a row 🔥` : '';
    return NextResponse.json({
      success: true,
      action: 'login',
      message: doneToday ? `Welcome back ${name}! Checked in again.` : `Welcome ${name}! Attendance marked.${cheer}`,
      data: {
        ...person,
        loginTime: newSession.loginTime,
        sessionId: newSession._id,
        attendanceType: doneToday ? 'additional' : 'first',
      },
      standing,
      today: { checkedIn: stats.summary.checkedIn, onGround: stats.summary.onGround },
    });

  } catch (error: any) {
    console.error('Attendance scan error:', error);
    return NextResponse.json(
      {
        success: false,
        message: 'Failed to process attendance',
        error: error.message
      },
      { status: 500 }
    );
  }
}
