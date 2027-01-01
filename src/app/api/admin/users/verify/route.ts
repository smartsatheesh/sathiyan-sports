import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/app/lib/authConfig";
import { connectToMongoose } from "@/app/server/mongodb";
import User from '@/app/models/User';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

// Force dynamic rendering for this route
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    await connectToMongoose();

    // Check if user is admin or coach
    const session = await getServerSession(authOptions);
    if (!session || (session.user?.role !== 'admin' && session.user?.role !== 'coach')) {
      return NextResponse.json({ 
        success: false, 
        message: 'Unauthorized. Admin or Coach access required.' 
      }, { status: 401 });
    }

    const { userId, action } = await request.json();

    if (!userId || !action) {
      return NextResponse.json({ 
        success: false, 
        message: 'User ID and action are required' 
      }, { status: 400 });
    }

    // Validate action
    if (!['verify', 'reject', 'suspend'].includes(action)) {
      return NextResponse.json({ 
        success: false, 
        message: 'Invalid action. Must be verify, reject, or suspend' 
      }, { status: 400 });
    }

    // Update user verification status
    const updateData: any = {
      updatedAt: new Date()
    };
    
    if (action === 'verify') {
      updateData.isActive = true;
      updateData.verifiedAt = new Date();
      updateData.verifiedBy = session.user.id;
    } else if (action === 'reject' || action === 'suspend') {
      updateData.isActive = false;
    }
    
    const updatedUser = await (User.findByIdAndUpdate as any)(
      userId,
      updateData,
      { new: true }
    ).select('-password');

    if (!updatedUser) {
      return NextResponse.json({ 
        success: false, 
        message: 'User not found' 
      }, { status: 404 });
    }

    return NextResponse.json({ 
      success: true, 
      message: `User ${action}ed successfully`,
      user: updatedUser
    });

  } catch (error) {
    console.error('Error updating user status:', error);
    return NextResponse.json({ 
      success: false, 
      message: 'Internal server error' 
    }, { status: 500 });
  }
}
