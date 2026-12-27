import mongoose from "mongoose";

const bookingSchema = new mongoose.Schema({
  sport: {
    type: String,
    required: [true, "Sport is required"],
    enum: ["Cricket", "Football", "Shuttle Badminton", "Cricket Nets", "Functions and Events", "Body Zorb"],
  },
  date: {
    type: Date,
    required: [true, "Date is required"],
  },
  timeSlots: [{
    type: String,
    required: true,
  }],
  // Cross-midnight booking support: slots on next day
  nextDayDate: {
    type: Date,
    required: false, // Only set if booking spans midnight
  },
  nextDayTimeSlots: [{
    type: String,
    required: false,
  }],
  // Court selection for Shuttle Badminton
  // Number of players, for courts priced per person (cricket nets)
  players: {
    type: Number,
    min: 1,
  },
  court: {
    type: String,
    enum: ["S1", "S2", "S3"], // Three shuttle courts
    required: false // Will be validated in application logic
  },
  // Several courts booked in one checkout share a group reference: one UPI payment, one
  // confirmation, one WhatsApp message. Each court is still its own booking for slot checks.
  groupRef: {
    type: String,
    index: true,
  },
  totalAmount: {
    type: Number,
    required: [true, "Total amount is required"],
  },
  pricePerSlot: {
    type: Number,
    required: false, // Made optional for simplified booking flow
  },
  isWeekend: {
    type: Boolean,
    required: false, // Made optional for simplified booking flow
  },
  // User reference for authenticated bookings
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: false, // Optional for guest bookings
  },
  customerName: {
    type: String,
    required: [true, "Customer name is required"],
  },
  // Optional: notifications go by WhatsApp, and walk-in customers rarely have one
  customerEmail: {
    type: String,
    default: "",
    trim: true,
  },
  customerPhone: {
    type: String,
    required: [true, "Customer phone is required"],
  },
  // Booking reference for customer communication
  bookingReference: {
    type: String,
    unique: true,
  },
  // Functions and Events specific fields
  eventType: {
    type: String,
    enum: ["Corporate Event", "Wedding", "Birthday Party", "Conference", "Other"],
  },
  totalHours: {
    type: Number,
  },
  specialRequirements: {
    type: String,
  },
  // Decoration asked for with a function (optional, like a ball with the turf). The amount is
  // part of `totalAmount`; 0 = asked for, price still to be agreed.
  decoration: {
    type: Boolean,
  },
  decorationAmount: {
    type: Number,
    min: 0,
  },
  // A discount the owner gave on this booking. `totalAmount` is what the customer pays — the
  // discount is already taken off it.
  discount: {
    type: Number,
    min: 0,
  },
  // Who took the money: a name from Settings → Money → people (as on a member fee)
  receivedBy: {
    type: String,
  },
  // The day the money came in (IST day start). Set when the booking is marked paid; the Money
  // page counts the booking on this day. Bookings paid before the field existed have none and
  // count on their play date.
  paidOn: {
    type: Date,
  },
  notes: {
    type: String,
  },
  paymentStatus: {
    type: String,
    default: "pending",
    // Keep legacy values for backward compatibility with existing admin flows.
    enum: ["pending", "pending_verification", "paid", "completed", "confirmed", "failed", "refunded", "cancelled", "expired"],
  },
  paymentMethod: {
    type: String,
    enum: ["upi", "gpay", "whatsapp", "netbanking", "card", "wallet", "cash"],
  },
  paymentId: {
    type: String,
  },
  upiTransactionId: {
    type: String,
  },
  paymentReference: {
    type: String,
  },
  bankDetails: {
    type: String,
  },
  walletDetails: {
    type: String,
  },
  upiApp: {
    type: String,
  },
  paymentExpiry: {
    type: Date,
  },
  bookingStatus: {
    type: String,
    default: "pending",
    enum: ["pending", "confirmed", "cancelled", "completed", "expired"],
  },
  cancellationReason: {
    type: String,
  },
  cancellationDate: {
    type: Date,
  },
  refundAmount: {
    type: Number,
  },
  refundStatus: {
    type: String,
    enum: ["none", "pending", "processed", "failed"],
    default: "none",
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

// Create compound index to prevent double booking
bookingSchema.index({ sport: 1, date: 1, timeSlots: 1 });

const Booking = mongoose.models.Booking || mongoose.model("Booking", bookingSchema);
export default Booking;
