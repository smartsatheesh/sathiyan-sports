import { NextResponse } from 'next/server';
import { canEditTournaments, canManageTournaments } from "@/app/lib/roles";
import { MongoClient, ObjectId } from 'mongodb';
import { getServerSession } from 'next-auth';
import { authOptions } from '../../../lib/authConfig';
import { publicMatch } from '../../../lib/tournamentPublic';
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions);
  const isAdmin = canManageTournaments(session?.user?.role);

  let client;
  try {
    const MONGODB_URI = process.env.MONGODB_URI;
    if (!MONGODB_URI) {
      throw new Error('MONGODB_URI not found');
    }

    client = new MongoClient(MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 30000,
      socketTimeoutMS: 30000,
    });
    
    await client.connect();
    const db = client.db('SathiyanSports');
    
    // Get tournament
    const tournament = await db.collection('tournaments').findOne({ 
      _id: new ObjectId(params.id) 
    });
    
    if (!tournament) {
      return NextResponse.json(
        { success: false, error: 'Tournament not found' },
        { status: 404 }
      );
    }

    // Get players
    const players = await db.collection('players').find({ 
      tournamentId: tournament._id 
    }).toArray();
    
    // Get matches
    const matches = await db.collection('matches').find({ 
      tournamentId: tournament._id 
    }).toArray();

    console.log(`✅ Tournament: ${tournament.name}, Players: ${players.length}, Matches: ${matches.length}`);

    const result = {
      tournament: {
        _id: tournament._id.toString(),
        name: tournament.name,
        sport: tournament.sport,
        type: tournament.type,
        status: tournament.status,
        description: tournament.description,
        startDate: tournament.startDate,
        endDate: tournament.endDate,
        registrationFee: tournament.registrationFee,
        maxPlayers: tournament.maxPlayers,
        venue: tournament.venue,
        categories: tournament.categories,
        format: tournament.format || 'knockout',
        qualifiers: tournament.qualifiers || 4,
        legs: tournament.legs || 1,
        competition: tournament.competition === 'interclub' ? 'interclub' : 'open',
        fixtureGroups: tournament.fixtureGroups || [],
        rules: tournament.rules,
        prizes: tournament.prizes,
        createdAt: tournament.createdAt,
        updatedAt: tournament.updatedAt
      },
      // Contact and payment details are for admins only; the public page shows names
      players: players.map(player => ({
        _id: player._id.toString(),
        name: player.name,
        category: player.category,
        clubName: player.clubName || '',
        partner: player.partner,
        partnerName: player.partnerName || player.partner,
        registeredAt: player.registeredAt,
        tournamentId: player.tournamentId.toString(),
        ...(isAdmin && {
          phone: player.phone,
          registrationFee: player.registrationFee,
          paymentStatus: player.paymentStatus,
        }),
      })),
      matches: matches.map(publicMatch)
    };

    return NextResponse.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error('❌ Native tournament detail API error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to fetch tournament details',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  } finally {
    if (client) {
      await client.close();
    }
  }
}

export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
  // asks the database (the middleware only reads the role kept in the session cookie)
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  console.log(`🎯 Updating tournament ${params.id} with native MongoDB...`);
  
  let client;
  try {
    // Check authentication and admin role
    const session = await getServerSession(authOptions);
    if (!session || !canEditTournaments(session.user?.role)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const MONGODB_URI = process.env.MONGODB_URI;
    if (!MONGODB_URI) {
      throw new Error('MONGODB_URI not found');
    }

    const body = await request.json();
    
    client = new MongoClient(MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 30000,
      socketTimeoutMS: 30000,
    });
    
    await client.connect();
    const db = client.db('SathiyanSports');
    
    // Remove _id from update data to avoid conflicts
    const { _id, ...updateData } = body;
    updateData.updatedAt = new Date();

    // Update tournament
    const result = await db.collection('tournaments').updateOne(
      { _id: new ObjectId(params.id) },
      { $set: updateData }
    );

    if (result.matchedCount === 0) {
      return NextResponse.json(
        { success: false, error: 'Tournament not found' },
        { status: 404 }
      );
    }

    console.log(`✅ Tournament ${params.id} updated successfully`);

    return NextResponse.json({
      success: true,
      message: 'Tournament updated successfully'
    });

  } catch (error) {
    console.error('❌ Tournament update error:', error);
    return NextResponse.json(
      { 
        success: false, 
        error: 'Failed to update tournament',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      { status: 500 }
    );
  } finally {
    if (client) {
      await client.close();
    }
  }
}