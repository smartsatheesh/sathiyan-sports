import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/authConfig';
import { connectToMongoose } from '@/app/server/mongodb';
import User from '@/app/models/User';
import AttendanceRecord from '@/app/models/AttendanceRecord';
import { slotsOverlap } from '@/app/lib/memberSlots';
import Attendance from '@/app/models/Attendance';
import { isLiveSession, sessionEndsAt } from '@/app/lib/attendance';
import { invalidateAttendanceCache } from '@/app/lib/attendance.server';
import { clubFilter, DEFAULT_CLUB } from '@/app/lib/clubs';
import { CLASS_SPORTS } from '@/app/lib/pricing';
import { isStaff } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

// Sports and classes always offered in the filter, even before anyone has signed up for them
const COACHED = ['Cricket', 'Football', 'Shuttle Badminton', ...CLASS_SPORTS];

export const dynamic = 'force-dynamic';

// GET - Fetch students for attendance marking
export async function GET(req: NextRequest) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isStaff);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'coach')) {
      return NextResponse.json(
        { error: 'Unauthorized. Coach or Admin access required.' },
        { status: 403 }
      );
    }

    await connectToMongoose();

    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date'); // YYYY-MM-DD
    const sport = searchParams.get('sport');
    const timeSlot = searchParams.get('timeSlot');
    const category = searchParams.get('category'); // kids | adult | veteran

    if (!date) {
      return NextResponse.json(
        { error: 'Date parameter is required' },
        { status: 400 }
      );
    }

    // Build query for students
    // Attendance is for Sathiyan's own members (partner clubs don't use it)
    const baseQuery: any = {
      subscribed: 'yes',
      paymentStatus: 'completed',
      ...clubFilter(DEFAULT_CLUB),
    };
    const query: any = { ...baseQuery };

    if (category) {
      query.champType = category;
    }

    if (sport) {
      query.preferredSport = sport;
    }

    // Fetch students matching criteria. A batch is everyone whose training time shares a
    // half-hour with it (times are sets of 30-minute slots, so the texts need not be equal).
    const students = (await (User.find as any)(query)
      .select('_id champId name email champType preferredSport preferredTimeSlot')
      .lean()).filter((s: any) => !timeSlot || s.preferredTimeSlot === timeSlot || slotsOverlap(s.preferredTimeSlot, timeSlot));

    // Register marks and door-QR check-ins for the day. Attendance is per day: a QR
    // check-in at any time makes the member present, whatever their usual batch.
    const [existingRecords, sessions] = await Promise.all([
      (AttendanceRecord.find as any)({ date }).lean(),
      (Attendance.find as any)({ date }).sort({ loginTime: 1 }).lean(),
    ]);

    const recordMap = new Map<string, any>();
    existingRecords.forEach((record: any) => recordMap.set(String(record.champId).toUpperCase(), record));
    // First check-in and last check-out of the day per member
    const checkIns = new Map<string, { loginTime: string; logoutTime: string | null; status: 'active' | 'completed'; sessions: number }>();
    for (const s of sessions) {
      const id = String(s.champId).toUpperCase();
      const prev = checkIns.get(id);
      // a check-in is "on the ground" for two hours; older open sessions ended at check-in + 2 h
      const live = isLiveSession(s);
      const out = s.logoutTime ? new Date(s.logoutTime).toISOString() : live ? null : sessionEndsAt(s.loginTime).toISOString();
      if (!prev) checkIns.set(id, { loginTime: new Date(s.loginTime).toISOString(), logoutTime: out, status: live ? 'active' : 'completed', sessions: 1 });
      else checkIns.set(id, { ...prev, logoutTime: live ? null : out, status: live || prev.status === 'active' ? 'active' : 'completed', sessions: prev.sessions + 1 });
    }

    const row = (student: any, member: boolean) => {
      const id = String(student.champId || '').toUpperCase();
      const record = recordMap.get(id);
      const checkIn = checkIns.get(id) || null;
      return {
        _id: student._id,
        champId: id,
        name: student.name,
        email: student.email || '',
        category: student.champType,
        sport: student.preferredSport || '',
        timeSlot: student.preferredTimeSlot || '',
        isPresent: Boolean(checkIn) || Boolean(record?.isPresent),
        source: checkIn ? 'qr' : record?.isPresent ? 'register' : null,
        checkIn,
        notes: record?.notes || '',
        member,
      };
    };
    const studentsWithAttendance = students.map((s: any) => row(s, true));

    // Members who scanned today but aren't on the current list (lapsed fee, other filters)
    const listed = new Set(studentsWithAttendance.map((s: any) => s.champId));
    const extraIds = Array.from(checkIns.keys()).filter((id) => !listed.has(id));
    if (extraIds.length > 0 && !sport && !timeSlot && !category) {
      const extras = await (User.find as any)({ champId: { $in: extraIds } })
        .select('_id champId name email champType preferredSport preferredTimeSlot')
        .lean();
      for (const u of extras) studentsWithAttendance.push(row(u, false));
    }
    studentsWithAttendance.sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));

    // Filter options come from all members, so picking one filter doesn't shrink the others
    const allStudents = await (User.find as any)(baseQuery).select('preferredSport preferredTimeSlot').lean();
    const sports = [...new Set([...COACHED, ...allStudents.map((s: any) => s.preferredSport).filter(Boolean)])];
    const timeSlots = [...new Set(allStudents.map((s: any) => s.preferredTimeSlot).filter(Boolean))].sort();

    return NextResponse.json({
      success: true,
      date,
      sport: sport || null,
      timeSlot: timeSlot || null,
      students: studentsWithAttendance,
      filters: {
        sports,
        timeSlots
      }
    });
  } catch (error) {
    console.error('Error fetching students:', error);
    return NextResponse.json(
      { error: 'Failed to fetch students' },
      { status: 500 }
    );
  }
}

// POST - Mark attendance for students
export async function POST(req: NextRequest) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isStaff);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'coach')) {
      return NextResponse.json(
        { error: 'Unauthorized. Coach or Admin access required.' },
        { status: 403 }
      );
    }

    await connectToMongoose();

    const body = await req.json();
    const { date, attendanceRecords } = body;

    if (!date || !Array.isArray(attendanceRecords)) {
      return NextResponse.json(
        { error: 'Date and attendance records are required' },
        { status: 400 }
      );
    }

    // Validate date format
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json(
        { error: 'Invalid date format. Use YYYY-MM-DD' },
        { status: 400 }
      );
    }

    const results = [];

    for (const record of attendanceRecords) {
      const { champId, studentName, studentEmail, sport, timeSlot, isPresent, notes } = record;

      if (!champId || !studentName) {
        continue;
      }

      // Upsert attendance record
      const updatedRecord = await (AttendanceRecord.findOneAndUpdate as any)(
        { date, champId: String(champId).toUpperCase() },
        {
          date,
          champId: String(champId).toUpperCase(),
          studentName,
          studentEmail: studentEmail || '',
          sport: sport || 'General',
          timeSlot: timeSlot || 'Day',
          isPresent: Boolean(isPresent),
          notes: String(notes || '').slice(0, 300),
          markedBy: {
            id: session.user.id,
            name: session.user.name || '',
            email: session.user.email || '',
            role: session.user.role
          },
          markedAt: new Date()
        },
        { upsert: true, new: true }
      );

      results.push(updatedRecord);
    }
    invalidateAttendanceCache();

    return NextResponse.json({
      success: true,
      message: `Marked attendance for ${results.length} students`,
      count: results.length
    });
  } catch (error) {
    console.error('Error marking attendance:', error);
    return NextResponse.json(
      { error: 'Failed to mark attendance' },
      { status: 500 }
    );
  }
}
