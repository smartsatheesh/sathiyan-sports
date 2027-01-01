import { NextRequest, NextResponse } from "next/server";
import { connectToMongoose } from "@/app/server/mongodb";
import Contact from "../../models/Contact";
import { isOwner } from "@/app/lib/roles";
import { requireRole } from "@/app/lib/roles.server";

// POST - Create a new contact submission
export async function POST(req: NextRequest) {
  try {
    console.log("Contact API: Starting connection to database...");
    await connectToMongoose();
    console.log("Contact API: Database connected successfully");

    const body = await req.json();
    const { name, email, mobile, message } = body;

    // Validation
    if (!name || !email || !mobile || !message) {
      console.log("Contact API: Validation failed - missing fields");
      return NextResponse.json(
        { success: false, message: "All fields are required" },
        { status: 400 }
      );
    }

    // Create new contact
    const contact = new Contact({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      mobile: mobile.trim(),
      message: message.trim(),
    });

    const savedContact = await contact.save();
    console.log("Contact API: Contact saved successfully:", savedContact._id);

    return NextResponse.json(
      { 
        success: true, 
        message: "Thank you for your message! We'll get back to you soon.",
        contactId: contact._id
      },
      { status: 201 }
    );

  } catch (error) {
    console.error("Error creating contact:", error);
    
    if (error instanceof Error) {
      // Handle validation errors
      if (error.name === 'ValidationError') {
        return NextResponse.json(
          { success: false, message: "Please check your input and try again" },
          { status: 400 }
        );
      }
    }

    return NextResponse.json(
      { success: false, message: "Failed to submit your message. Please try again." },
      { status: 500 }
    );
  }
}

// GET - the messages themselves (names, emails, mobiles) are the owner's to read. This route
// once answered anyone; the admin screen reads them through /api/admin/contacts.
export async function GET(req: NextRequest) {
  const roleCheck = await requireRole(isOwner);
  if (!roleCheck.ok) return roleCheck.response!;
  try {
    await connectToMongoose();

    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get("page") || "1");
    const limit = Math.min(Math.max(parseInt(searchParams.get("limit") || "10") || 10, 1), 200);
    const status = searchParams.get("status");

    const query: any = {};
    if (status) query.status = status;

    const skip = (page - 1) * limit;

    const contacts = await (Contact.find as any)(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await (Contact.countDocuments as any)(query);

    return NextResponse.json({
      success: true,
      contacts,
      pagination: {
        current: page,
        pages: Math.ceil(total / limit),
        total,
      },
    });

  } catch (error) {
    console.error("Error fetching contacts:", error);
    return NextResponse.json(
      { success: false, message: "Failed to fetch contacts" },
      { status: 500 }
    );
  }
}
