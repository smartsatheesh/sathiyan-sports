import { NextResponse } from 'next/server';
import { connectToMongoose } from '@/app/server/mongodb';
import Attendance from '@/app/models/Attendance';
import { isStaff } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

export async function POST(request: Request) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isStaff);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    await connectToMongoose();
    
    // Auto-logout expired sessions
    const expiredSessions = await Attendance.autoLogoutExpiredSessions();
    
    return NextResponse.json({
      success: true,
      message: `Auto-logged out ${expiredSessions.length} expired sessions`,
      data: {
        autoLoggedOut: expiredSessions.length,
        sessions: expiredSessions.map(session => ({
          champId: session.champId,
          loginTime: session.loginTime,
          logoutTime: session.logoutTime,
          duration: session.duration
        }))
      }
    });
    
  } catch (error: any) {
    console.error('Auto-logout error:', error);
    return NextResponse.json(
      { 
        success: false, 
        message: 'Failed to process auto-logout',
        error: error.message 
      },
      { status: 500 }
    );
  }
}