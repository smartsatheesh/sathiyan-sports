"use client";
import React, { useState, useMemo, useEffect, useRef } from "react";
import { SITE_HOST } from "@/app/lib/site";
import { isStaff } from "@/app/lib/roles";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import {
  Autocomplete,
  Container,
  Paper,
  Typography,
  Grid,
  Card,
  CardContent,
  Button,
  Box,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
  CircularProgress,
  FormControl,
  Select,
  MenuItem,
  InputLabel,
  FormControlLabel,
  Switch,
  Checkbox,
} from "@mui/material";
import { DatePicker } from "@mui/x-date-pickers";
import { LocalizationProvider } from "@mui/x-date-pickers";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import { enGB } from 'date-fns/locale';
import { format, setHours, setMinutes, addMinutes } from "date-fns";
import {
  Payment,
  CheckCircle,
  ContentCopy,
} from "@mui/icons-material";
import UpiPaymentDialog from "../components/UpiPaymentDialog";
import { useSiteSettings } from "../hooks/useSiteSettings";
import { bookingDiscount } from "../lib/bookingPayment";
import { bookingRuleError, calculateBookingPrice, courtPriceLabel, DECORATION_KEY, extraFor, getCourt, type BlockedHours } from "../lib/pricing";
import { buildTimeline, currentBookingDay, durationRule, durationText, expandRun, isNextDay, pastSlotCount, runOf } from "../lib/bookingSlots";
import SlotPicker from "../components/booking/SlotPicker";

// Custom weekend function that includes Friday, Saturday, and Sunday
type SportName = "Cricket" | "Football" | "Shuttle Badminton" | "Cricket Nets" | "Functions and Events" | "Body Zorb";

// Sports data with proper typing to match selectedSport state
const sports: Array<{
  id: number;
  name: SportName;
  icon: string;
  color: string;
  description: string;
  features: string[];
}> = [
  {
    id: 1,
    name: "Cricket",
    icon: "🏏",
    color: "#4caf50",
    description: "Professional cricket ground with all facilities",
    features: ["Full-size pitch", "Changing rooms"]
  },
  {
    id: 2,
    name: "Football",
    icon: "⚽",
    color: "#2196f3",
    description: "FIFA standard football turf",
    features: ["Professional turf", "Floodlights"]
  },
  {
    id: 3,
    name: "Shuttle Badminton",
    icon: "🏸",
    color: "#ff9800",
    description: "Indoor badminton courts with wooden flooring",
    features: ["3 courts available", "Professional nets", "Rackets available"]
  },
  {
    id: 6,
    name: "Cricket Nets",
    icon: "🏏",
    color: "#00897b",
    description: "Batting and bowling practice in the nets",
    features: ["Practice nets", "Priced per person"]
  },
  {
    id: 4,
    name: "Functions and Events",
    icon: "🎉",
    color: "#9c27b0",
    description: "Premium venue for corporate events, birthday parties, and celebrations",
    features: [
      "Spacious hall for 500+ guests",
      "Audio/Visual equipment",
      "Catering facilities",
      "Parking space",
      "Event coordination support"
    ]
  },
  {
    id: 5,
    name: "Body Zorb",
    icon: "⚪",
    color: "#FF6B6B",
    description: "Thrilling inflatable bubble football experience",
    features: [
      "Waterproof bubble suits",
      "Safety equipment included",
      "Professional supervision",
      "🎉 Launching Offer: 1 hour FREE on weekdays!"
    ]
  },
];

// India time now, whatever the phone's clock is set to
const istNow = () => {
  const d = new Date(Date.now() + 330 * 60000);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
};

// The owner's "all slots" grid (every 30 minutes of the chosen date). Customers pick with the
// start + length picker instead (components/booking/SlotPicker.tsx), functions included.
// `blocked` are the hours kept for coaching and members (Settings); the owner is not held to
// them, nor to past times.
const generateTimeSlots = (
  selectedDate: Date | null = null,
  blocked: BlockedHours[] = [],
  allowPastBooking = false
) => {
  const now = istNow();
  const currentHour = now.hour;
  const currentMinute = now.minute;
  const isToday = selectedDate &&
    selectedDate.getDate() === now.day &&
    selectedDate.getMonth() === now.month &&
    selectedDate.getFullYear() === now.year;

  const slots = [];
  const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

  // 30-minute slots in time order: 00:00 to 23:30 of the chosen date
  for (let hour = 0; hour <= 23; hour++) {
    for (let minute = 0; minute < 60; minute += 30) {
      const startDate = setHours(setMinutes(new Date(), minute), hour);
      const startTime = format(startDate, "HH:mm");
      const endTime = format(addMinutes(startDate, 30), "HH:mm");
      const timeString = `${startTime} - ${endTime}`;

      // A slot of today is past once it has ended
      let available = true;
      let isPast = false;
      if (isToday && !allowPastBooking) {
        isPast = !(hour > currentHour || (hour === currentHour && (minute + 30) > currentMinute));
        available = !isPast;
      }

      // Hours kept for coaching and members
      const mins = hour * 60 + minute;
      if (!allowPastBooking && blocked.some((r) => mins >= minutesOf(r.start) && mins < minutesOf(r.end))) {
        available = false;
      }

      slots.push({
        time: timeString,
        available, // Will be further updated based on API response
        isPast, // Track if slot is in the past
      });
    }
  }
  return slots;
};

// Check if selected time slots span across midnight
const checkCrossMidnightBooking = (slots: string[]) => {
  if (slots.length === 0) return { spansMidnight: false, beforeMidnight: [], afterMidnight: [] };
  
  const beforeMidnight: string[] = [];
  const afterMidnight: string[] = [];
  
  slots.forEach(slot => {
    const [startTime] = slot.split(' - ');
    const [hours] = startTime.split(':').map(Number);
    
    // Early morning slots (00:00 - 04:59) are considered next-day slots.
    if (hours >= 0 && hours < 5) {
      afterMidnight.push(slot);
    } else {
      // Everything else (5 AM - 12:00 AM) is on the same day
      beforeMidnight.push(slot);
    }
  });
  
  const spansMidnight = beforeMidnight.length > 0 && afterMidnight.length > 0;
  
  return { spansMidnight, beforeMidnight, afterMidnight };
};

const isNextDayEarlySlot = (slot: string) => {
  const [startTime] = slot.split(' - ');
  const [hours] = startTime.split(':').map(Number);
  return hours >= 0 && hours < 5;
};

const resolveBookingDateForSelection = (baseDate: Date, slots: string[]) => {
  const hasSameDaySlots = slots.some((slot) => !isNextDayEarlySlot(slot));
  const hasNextDaySlots = slots.some((slot) => isNextDayEarlySlot(slot));

  // If user selected only next-day early slots, shift booking anchor date to latest day.
  if (!hasSameDaySlots && hasNextDaySlots) {
    const shifted = new Date(baseDate);
    shifted.setDate(shifted.getDate() + 1);
    return shifted;
  }

  // For mixed selections (e.g., 22:00-02:00), keep base date and use cross-midnight split.
  return baseDate;
};

// "14:30" -> "2:30 PM"
const to12Hour = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
};

// Collapses 30-minute slots into continuous ranges for the WhatsApp message:
// ["00:00 - 00:30", "00:30 - 01:00", "01:00 - 01:30"] -> "12:00 AM - 1:30 AM"
const slotRangeText = (slots: string[]) => {
  const parsed = slots
    .map((s) => s.split(' - ').map((t) => t.trim()))
    .filter((p) => p.length === 2)
    .sort((a, b) => a[0].localeCompare(b[0]));
  const ranges: Array<[string, string]> = [];
  for (const [start, end] of parsed) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === start) last[1] = end;
    else ranges.push([start, end]);
  }
  return ranges.map(([s, e]) => `${to12Hour(s)} - ${to12Hour(e)}`).join(', ');
};

// One line for the message: "10:00 PM - 1:00 AM (next day)" when a run goes past midnight
const runText = (same: string[], next: string[]) => {
  const before = slotRangeText(same);
  const after = slotRangeText(next);
  if (!next.length) return before;
  if (!same.length) return after;
  const joined = !before.includes(',') && !after.includes(',') && before.endsWith('- 12:00 AM') && after.startsWith('12:00 AM - ');
  return joined ? `${before.split(' - ')[0]} - ${after.split(' - ')[1]} (next day)` : `${before}, ${after} (next day)`;
};

interface BookingMessageDetails {
  customerName: string;
  customerPhone: string; // the booked number: the WhatsApp message opens a chat with it
  reference: string;
  slotText: string;
  dateText: string;
  timeText: string;
  /** what the customer pays: a discount is already taken off */
  amount: number;
  /** the discount given on this booking, when there is one */
  discount?: number;
  /** one line per court when several courts were booked together, e.g. "S1: 6:00 PM - 7:00 PM" */
  courtTimes?: string[];
  /** decoration with a function: its part of the amount (0 = asked for, price not agreed yet) */
  decoration?: number;
}

// Advance received is keyed in by the admin; the balance is worked out here. A discount given on
// the booking is shown with the amount it was taken from.
const composeBookingMessage = (d: BookingMessageDetails, advance: number) => {
  const paid = Math.min(Math.max(0, Math.round(advance || 0)), d.amount);
  const discount = Math.max(0, Math.round(d.discount || 0));
  const amountLines = discount > 0
    ? `• Amount: *₹${d.amount + discount}*\n• Discount: *₹${discount}*\n• To pay: *₹${d.amount}*`
    : `• Amount: *₹${d.amount}*`;
  const paymentLines =
    paid > 0
      ? `${amountLines}\n• Advance received: *₹${paid}*\n• Balance to pay: *₹${d.amount - paid}*`
      : amountLines;
  const timeLines = d.courtTimes?.length
    ? `• Courts:\n${d.courtTimes.map((t) => `   - *${t}*`).join('\n')}`
    : `• Time: *${d.timeText}*`;
  const decorationLine = d.decoration === undefined
    ? ''
    : d.decoration > 0
      ? `• Decoration: *₹${d.decoration}* (included in the amount)\n`
      : `• Decoration: *requested, price to be confirmed*\n`;
  return `Dear ${d.customerName || 'Customer'},\n\nYour booking request has been received.\n\n*Booking Details*\n\n• Booking ID: *${d.reference}*\n• Venue: *Sathiyan Multisport Sport Club*\n• Slot: *${d.slotText}*\n• Date: *${d.dateText}*\n${timeLines}\n\n${decorationLine}${paymentLines}\n\nThank you for booking with us!\n\n${SITE_HOST}\n\nBest regards,\nSathiyan Multisport Sport Club`;
};

interface CustomerSuggestion {
  mobile: string;
  name: string;
  email: string;
  bookingCount: number;
  favouriteSport: string;
}

const BADMINTON_COURTS = ['S1', 'S2', 'S3'];
type CourtPick = { same: string[]; next: string[] };

export default function BookSlot() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const isAdminUser = session?.user?.role === 'admin';
  // Staff at the desk get a returning customer's details filled in from the customer book
  const isStaffUser = isStaff(session?.user?.role);

  // All useState hooks must be at the top level
  const [selectedSport, setSelectedSport] = useState<SportName | "">("");
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTimeSlots, setSelectedTimeSlots] = useState<string[]>([]);
  const [selectedNextDayTimeSlots, setSelectedNextDayTimeSlots] = useState<string[]>([]);
  const [selectedCourt, setSelectedCourt] = useState<string>(""); // Court selection for Shuttle Badminton
  // Badminton: slots picked on the courts that are not currently shown, so S1 + S2 + S3 can go in one booking
  const [courtSlots, setCourtSlots] = useState<Record<string, CourtPick>>({});
  const [timeSlots, setTimeSlots] = useState<Array<{time: string; available: boolean; isPast?: boolean}>>(generateTimeSlots(null, [], false));
  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [overlapBookedSlots, setOverlapBookedSlots] = useState<string[]>([]);
  const [registeredSlots, setRegisteredSlots] = useState<string[]>([]);
  const [currentUser, setCurrentUser] = useState<any>(null); // User data for subscription checking
  const [loading, setLoading] = useState(false);
  const [bookingDialogOpen, setBookingDialogOpen] = useState(false);
  const [customerInfo, setCustomerInfo] = useState({
    name: "",
    email: "",
    phone: "",
    eventType: "Corporate Event",
    specialRequirements: ""
  });
  const [alert, setAlert] = useState<{ type: 'success' | 'error' | 'info', message: string } | null>(null);
  
  // Enhanced Payment dialog states - HDFC Bank Style
  const [whatsAppShare, setWhatsAppShare] = useState<{
    open: boolean;
    details: BookingMessageDetails | null;
  }>({
    open: false,
    details: null,
  });
  // Advance (₹) received at the desk; admins key it in and the message shows the balance
  const [advanceAmount, setAdvanceAmount] = useState<string>('');
  const advanceValue = Math.max(0, parseInt(advanceAmount, 10) || 0);
  // Discount (₹) the owner gives on this booking: taken off the total, kept on the booking and
  // shown in the message
  const [discountAmount, setDiscountAmount] = useState<string>('');
  const whatsAppMessage = useMemo(
    () => (whatsAppShare.details ? composeBookingMessage(whatsAppShare.details, advanceValue) : ''),
    [whatsAppShare.details, advanceValue]
  );
  // Open the chat with the booked number (Indian mobiles get the 91 prefix); fall back to the picker
  const whatsAppTarget = useMemo(() => {
    const digits = (whatsAppShare.details?.customerPhone || '').replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    if (digits.length === 12 && digits.startsWith('91')) return digits;
    return '';
  }, [whatsAppShare.details?.customerPhone]);
  const whatsAppUrl = `https://wa.me/${whatsAppTarget}?text=${encodeURIComponent(whatsAppMessage)}`;
  const closeWhatsAppShare = () => {
    setWhatsAppShare((prev) => ({ ...prev, open: false }));
    setAdvanceAmount(''); // next booking starts with no advance
  };

  // Ref for date-time selection area to enable auto-scroll
  const dateTimeSelectionRef = useRef<HTMLDivElement>(null);
  const [isScrollHighlighted, setIsScrollHighlighted] = useState(false);
  const [isScrollingToDate, setIsScrollingToDate] = useState(false);

  // Function to handle sport selection and auto-scroll to date selection
  const handleSportSelection = (sportName: SportName) => {
    setSelectedSport(sportName);
  };

  // Scroll to date panel after React commits the new sport to DOM
  const prevScrolledSport = useRef('');
  useEffect(() => {
    if (!selectedSport || selectedSport === prevScrolledSport.current) return;
    prevScrolledSport.current = selectedSport;
    setIsScrollingToDate(true);
    setIsScrollHighlighted(true);

    // Double-rAF waits for browser to paint the newly rendered panel before scrolling
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = dateTimeSelectionRef.current;
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          // Backup: direct window scroll (more reliable on some mobile browsers)
          const top = el.getBoundingClientRect().top + window.pageYOffset - 80;
          window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        }
        setTimeout(() => {
          setIsScrollHighlighted(false);
          setIsScrollingToDate(false);
        }, 2000);
      });
    });
  }, [selectedSport]);
  const [upiPayment, setUpiPayment] = useState<{ bookingId: string; amount: number; note: string } | null>(null);
  const { settings } = useSiteSettings();

  // Ball extras state
  const [ballCount, setBallCount] = useState(0);
  const BALL_PRICE = settings.extras.find((e) => e.key === 'ball')?.price ?? 0;
  const [editableAmount, setEditableAmount] = useState<number | null>(null);
  // The owner's Total Amount field while it is being typed in (null = showing the worked-out total),
  // so it can be cleared and retyped; an empty field means "no override".
  const [totalInput, setTotalInput] = useState<string | null>(null);

  // Decoration with a function: optional, at the price in Settings (0 = agreed with the customer).
  // The owner may type the amount agreed for this booking.
  const decorationExtra = selectedSport ? extraFor(settings, DECORATION_KEY, selectedSport) : undefined;
  const [decorationOn, setDecorationOn] = useState(false);
  const [decorationInput, setDecorationInput] = useState('');
  const typedDecoration = Number(decorationInput);
  const decorationAmount = !decorationExtra || !decorationOn
    ? 0
    : isAdminUser && decorationInput.trim() !== '' && Number.isFinite(typedDecoration) && typedDecoration >= 0
      ? Math.round(typedDecoration)
      : decorationExtra.price;
  // what is added on top of the slot charges
  const addOns = ballCount * BALL_PRICE + decorationAmount;
  const resetAddOns = () => {
    setBallCount(0);
    setDecorationOn(false);
    setDecorationInput('');
  };

  const allSelectedSlots = useMemo(
    () => [...selectedTimeSlots, ...selectedNextDayTimeSlots],
    [selectedTimeSlots, selectedNextDayTimeSlots]
  );

  // a half-typed date in the picker is an invalid Date object (truthy), so check it properly
  const validSelectedDate = selectedDate && !Number.isNaN(selectedDate.getTime()) ? selectedDate : null;

  const bookingBreakdown = useMemo(() => {
    if (!selectedDate || Number.isNaN(selectedDate.getTime())) {
      return {
        spansTwoDays: false,
        primaryDate: null as Date | null,
        primarySlots: [] as string[],
        secondaryDate: null as Date | null,
        secondarySlots: [] as string[],
      };
    }

    const nextDay = new Date(selectedDate);
    nextDay.setDate(nextDay.getDate() + 1);

    if (selectedTimeSlots.length === 0 && selectedNextDayTimeSlots.length > 0) {
      return {
        spansTwoDays: false,
        primaryDate: nextDay,
        primarySlots: selectedNextDayTimeSlots,
        secondaryDate: null,
        secondarySlots: [],
      };
    }

    if (selectedTimeSlots.length > 0 && selectedNextDayTimeSlots.length > 0) {
      return {
        spansTwoDays: true,
        primaryDate: selectedDate,
        primarySlots: selectedTimeSlots,
        secondaryDate: nextDay,
        secondarySlots: selectedNextDayTimeSlots,
      };
    }

    return {
      spansTwoDays: false,
      primaryDate: selectedDate,
      primarySlots: selectedTimeSlots,
      secondaryDate: null,
      secondarySlots: [],
    };
  }, [selectedDate, selectedTimeSlots, selectedNextDayTimeSlots]);

  // Players, for courts priced per person (cricket nets)
  const selectedCourtPrice = selectedSport ? getCourt(settings, selectedSport) : undefined;
  const [people, setPeople] = useState(2);
  useEffect(() => {
    if (selectedCourtPrice?.perPerson) setPeople(selectedCourtPrice.minPeople || 1);
  }, [selectedSport]); // eslint-disable-line react-hooks/exhaustive-deps

  // Badminton: every court with slots, the one on screen plus the ones remembered in courtSlots
  const isBadminton = selectedSport === "Shuttle Badminton";
  const courtLines = useMemo(() => {
    if (!isBadminton) return [] as Array<{ court: string } & CourtPick>;
    return BADMINTON_COURTS.map((court) => {
      const pick = court === selectedCourt ? { same: selectedTimeSlots, next: selectedNextDayTimeSlots } : courtSlots[court] || { same: [], next: [] };
      return { court, ...pick };
    }).filter((l) => l.same.length + l.next.length > 0);
  }, [isBadminton, selectedCourt, selectedTimeSlots, selectedNextDayTimeSlots, courtSlots]);
  // Slots and date the price is worked out from: all courts together for badminton
  const pricingSlots = useMemo(
    () => (isBadminton ? courtLines.flatMap((l) => [...l.same, ...l.next]) : allSelectedSlots),
    [isBadminton, courtLines, allSelectedSlots]
  );
  const pricingDate = isBadminton ? validSelectedDate : bookingBreakdown.primaryDate;
  const hasSelection = pricingSlots.length > 0;

  // Keep the current court's picks and show another court's grid
  const switchCourt = (court: string) => {
    if (court === selectedCourt) return;
    if (selectedCourt) {
      setCourtSlots((prev) => ({ ...prev, [selectedCourt]: { same: selectedTimeSlots, next: selectedNextDayTimeSlots } }));
    }
    const saved = courtSlots[court];
    setSelectedTimeSlots(saved?.same || []);
    setSelectedNextDayTimeSlots(saved?.next || []);
    setSelectedCourt(court);
  };
  const courtSlotCount = (court: string) => {
    const line = courtLines.find((l) => l.court === court);
    return line ? line.same.length + line.next.length : 0;
  };

  // Price from the owner's settings (server recalculates the same way)
  const priceDetails = useMemo(() => {
    if (!selectedSport || !pricingDate || pricingSlots.length === 0) return null;
    return calculateBookingPrice(settings, {
      sport: selectedSport,
      date: format(pricingDate, 'yyyy-MM-dd'),
      slots: pricingSlots,
      people,
    });
  }, [selectedSport, pricingDate, pricingSlots, settings, people]);
  const baseSlotPrice = priceDetails ? priceDetails.slotTotal : null;

  // Booking rules shown before the customer proceeds (admins may override)
  const ruleError = useMemo(() => {
    if (isAdminUser || !selectedSport || !pricingDate || pricingSlots.length === 0) return null;
    return bookingRuleError(settings, {
      sport: selectedSport,
      date: format(pricingDate, 'yyyy-MM-dd'),
      slots: pricingSlots,
      people,
    });
  }, [isAdminUser, selectedSport, pricingDate, pricingSlots, settings, people]);

  // Total price = slot price (or the owner's override of it) + balls / decoration
  const totalPrice = useMemo(() => {
    if (editableAmount !== null) return editableAmount + addOns;
    if (baseSlotPrice === null) return null;
    return baseSlotPrice + addOns;
  }, [baseSlotPrice, addOns, editableAmount]);
  // The owner's discount comes off that total; `payable` is what the customer pays
  const discountValue = isAdminUser ? bookingDiscount(discountAmount, totalPrice ?? 0) : 0;
  const payable = totalPrice === null ? null : totalPrice - discountValue;

  // ----- start + length picker -----
  // The booking day runs from 5 AM on the chosen date to 5 AM the next morning. The picker's run
  // is kept in the same two lists the rest of the page uses: slots of the date, and slots after
  // midnight (the next day), so pricing, the court lines and the submit code stay as they were.
  const isEventSport = selectedSport === "Functions and Events";
  const [showAllSlots, setShowAllSlots] = useState(false); // owner only: the every-slot grid
  const useGrid = isAdminUser && showAllSlots;
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 60_000); // past times fall away as the day goes on
    return () => clearInterval(t);
  }, []);
  const dateYmd = validSelectedDate ? format(validSelectedDate, 'yyyy-MM-dd') : '';
  const nextDayDate = useMemo(() => {
    if (!validSelectedDate) return null;
    const d = new Date(validSelectedDate);
    d.setDate(d.getDate() + 1);
    return d;
  }, [validSelectedDate]);
  const timeline = useMemo(
    () => buildTimeline({
      bookedSame: bookedSlots,
      bookedNext: overlapBookedSlots,
      blocked: selectedCourtPrice?.blocked,
      pastCount: dateYmd ? pastSlotCount(dateYmd, new Date(nowTick)) : 0,
      owner: isAdminUser,
    }),
    [bookedSlots, overlapBookedSlots, selectedCourtPrice, dateYmd, nowTick, isAdminUser]
  );
  // weekday turf blocks follow the day the booking starts on (after midnight that is the next date)
  // (customers only: the owner picks any length on any day)
  const ruleAt = (pos: number) =>
    durationRule(settings, selectedSport, isNextDay(pos) && nextDayDate ? format(nextDayDate, 'yyyy-MM-dd') : dateYmd, isAdminUser);
  const pickedRun = useMemo(() => runOf(selectedTimeSlots, selectedNextDayTimeSlots), [selectedTimeSlots, selectedNextDayTimeSlots]);
  const setPickedRun = (run: { start: number; count: number } | null) => {
    const { same, next } = run ? expandRun(run.start, run.count) : { same: [], next: [] };
    setSelectedTimeSlots(same);
    setSelectedNextDayTimeSlots(next);
  };
  // Customers pick from today's booking day onwards (India time; until 5 AM that is still last night's)
  const minBookingDate = useMemo(() => {
    const [y, m, d] = currentBookingDay(new Date(nowTick)).split('-').map(Number);
    return new Date(y, m - 1, d);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(nowTick / 3_600_000)]);

  // Authentication check - Optional for guests
  // Removed redirect so guests can book without login
  // useEffect(() => {
  //   if (status !== 'loading' && !session) {
  //     router.push(`/auth/login?callbackUrl=${encodeURIComponent('/bookslot')}`);
  //   }
  // }, [session, status, router]);

  // Auto-fill customer information for authenticated users (not staff: the desk books for customers)
  useEffect(() => {
    if (session?.user && !isStaff(session.user.role)) {
      setCustomerInfo(prev => ({
        ...prev,
        name: session.user.name || prev.name,
        email: session.user.email || prev.email,
        phone: session.user.mobile || prev.phone,
      }));
    }
  }, [session]);

  // Load customer details from localStorage if available
  useEffect(() => {
    const loadSavedCustomerDetails = () => {
      try {
        const saved = localStorage.getItem('sathiyanSportsCustomers');
        if (saved) {
          const customers = JSON.parse(saved);
          return customers;
        }
      } catch (error) {
        console.log('Could not load saved customers:', error);
      }
      return {};
    };

    // Make it available globally for phone number lookup
    (window as any).savedCustomers = loadSavedCustomerDetails();
  }, []);

  // Save customer details to localStorage when they complete a booking
  const saveCustomerDetails = (customerData: { name: string; email: string; phone: string }) => {
    try {
      const saved = localStorage.getItem('sathiyanSportsCustomers');
      let customers = saved ? JSON.parse(saved) : {};
      
      // Save by phone number as unique key
      if (customerData.phone) {
        customers[customerData.phone] = {
          name: customerData.name,
          email: customerData.email,
          phone: customerData.phone,
          lastUsed: new Date().toISOString()
        };
        
        localStorage.setItem('sathiyanSportsCustomers', JSON.stringify(customers));
      }
    } catch (error) {
      console.log('Could not save customer details:', error);
    }
  };

  // Staff typeahead: suggestions from the customer book while typing a name or a number
  const [suggestions, setSuggestions] = useState<CustomerSuggestion[]>([]);
  const [suggestQuery, setSuggestQuery] = useState('');
  useEffect(() => {
    if (!isStaffUser || suggestQuery.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const q = suggestQuery.trim();
    let cancelled = false;
    const t = setTimeout(() => {
      fetch(`/api/admin/customers/lookup?q=${encodeURIComponent(q)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled && d?.success) setSuggestions(d.customers || []);
        })
        .catch(() => {});
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isStaffUser, suggestQuery]);

  const applyCustomer = (c: CustomerSuggestion) => {
    setCustomerInfo((prev) => ({
      ...prev,
      name: c.name || prev.name,
      email: c.email || prev.email,
      phone: c.mobile || prev.phone,
    }));
    setSuggestions([]);
    setSuggestQuery('');
    setAlert({
      type: 'info',
      message: `${c.name || 'This customer'} has booked ${c.bookingCount} time${c.bookingCount === 1 ? '' : 's'} before${c.favouriteSport ? ` (mostly ${c.favouriteSport})` : ''} — details filled in.`,
    });
  };

  // Load customer details when phone number is entered in the form
  const handlePhoneChange = (phone: string) => {
    setCustomerInfo(prev => ({
      ...prev,
      phone
    }));

    // Staff: look the mobile up in the customer book (every past booking, any device)
    const digits = phone.replace(/\D/g, '');
    if (isStaffUser && digits.length >= 10) {
      fetch(`/api/admin/customers/lookup?mobile=${digits.slice(-10)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d?.success || !d.customer) return;
          setCustomerInfo(prev => ({
            ...prev,
            name: d.customer.name || prev.name,
            email: d.customer.email || prev.email,
          }));
          setAlert({
            type: 'info',
            message: `${d.customer.name || 'This customer'} has booked ${d.customer.bookingCount} time${d.customer.bookingCount === 1 ? '' : 's'} before${d.customer.favouriteSport ? ` (mostly ${d.customer.favouriteSport})` : ''} — details filled in.`,
          });
        })
        .catch(() => {});
      return;
    }

    // Try to load saved details for this phone number
    if (phone && phone.length >= 10) {
      try {
        const saved = localStorage.getItem('sathiyanSportsCustomers');
        if (saved) {
          const customers = JSON.parse(saved);
          if (customers[phone]) {
            // Pre-populate the form with saved details
            setCustomerInfo(prev => ({
              ...prev,
              name: customers[phone].name || prev.name,
              email: customers[phone].email || prev.email,
              phone: customers[phone].phone || prev.phone,
            }));
            
            // Show a notification that details were loaded
            setAlert({
              type: 'info',
              message: `Welcome back! Your details have been pre-filled.`
            });
          }
        }
      } catch (error) {
        console.log('Could not load saved customer details:', error);
      }
    }
  };

  // Fetch current user data for subscription checking
  useEffect(() => {
    const fetchCurrentUser = async () => {
      if (session?.user) {
        try {
          const response = await fetch('/api/user/profile');
          if (response.ok) {
            const data = await response.json();
            setCurrentUser(data.user);
          }
        } catch (error) {
          console.log('Could not fetch user data:', error);
          // Non-critical error, don't show alert
        }
      }
    };

    fetchCurrentUser();
  }, [session]);

  // Re-populate customer info when booking dialog opens
  useEffect(() => {
    if (bookingDialogOpen) {
      // Refresh customer info from session and saved data (staff fill in the customer instead)
      if (session?.user && !isStaff(session.user.role)) {
        setCustomerInfo(prev => ({
          ...prev,
          name: prev.name || session.user.name || '',
          email: prev.email || session.user.email || '',
          phone: prev.phone || session.user.mobile || '',
        }));
      }
      
      // Ensure form is ready for input
      // If customer info is empty, keep it empty for user to fill in
      if (!customerInfo.name && !customerInfo.phone && !session?.user) {
        setCustomerInfo({
          name: '',
          email: '',
          phone: '',
          eventType: 'Corporate Event',
          specialRequirements: ''
        });
      }
    }
  }, [bookingDialogOpen, session?.user?.name, session?.user?.email, session?.user?.mobile]);

  // Fetch booked slots when sport, date, or court change
  useEffect(() => {
    const fetchBookedSlots = async () => {
      if (selectedSport && selectedDate && !Number.isNaN(selectedDate.getTime())) {
        // For Shuttle Badminton, wait for court selection
        if (selectedSport === "Shuttle Badminton" && !selectedCourt) {
          return;
        }

        setLoading(true);
        try {
          // Build API URL with court parameter for Shuttle Badminton
          const selectedDateParam = format(selectedDate, 'yyyy-MM-dd');
          let apiUrl = `/api/bookings?sport=${encodeURIComponent(selectedSport)}&date=${selectedDateParam}`;
          if (selectedSport === "Shuttle Badminton" && selectedCourt) {
            apiUrl += `&court=${selectedCourt}`;
          }

          const response = await fetch(apiUrl);
          const data = await response.json();
          
          if (data.success) {
            // For Shuttle Badminton with court selection, use court-specific data
            if (selectedSport === "Shuttle Badminton" && selectedCourt && data.courtBookings) {
              const courtSpecificSlots = data.courtBookings[selectedCourt] || [];
              setBookedSlots(courtSpecificSlots);
              setOverlapBookedSlots(data.nextDayCourtBookings?.[selectedCourt] || []);
              setRegisteredSlots(data.registeredSlots?.[selectedCourt] || []);
              
              // Update time slots availability for specific court with past time filtering
              const updatedSlots = generateTimeSlots(selectedDate, getCourt(settings, selectedSport)?.blocked, isAdminUser).map(slot => ({
                ...slot,
                available: slot.available && !courtSpecificSlots.includes(slot.time)
              }));
              setTimeSlots(updatedSlots);
            } else {
              // For other sports or general booking data
              setBookedSlots(data.bookedSlots || []);
              setOverlapBookedSlots(data.nextDayEarlyBookedSlots || []);
              setRegisteredSlots(data.registeredSlots || []);
              const updatedSlots = generateTimeSlots(selectedDate, getCourt(settings, selectedSport)?.blocked, isAdminUser).map(slot => ({
                ...slot,
                available: slot.available && !(data.bookedSlots || []).includes(slot.time)
              }));
              setTimeSlots(updatedSlots);
            }
          }
        } catch (error) {
          console.error("Error fetching booked slots:", error);
          setAlert({ type: 'error', message: 'Failed to fetch available slots' });
        }
        setLoading(false);
      }
    };

    fetchBookedSlots();
  }, [selectedSport, selectedDate, selectedCourt]);

  // Reset selected slots and court when sport or date changes and update time slots
  useEffect(() => {
    setSelectedTimeSlots([]);
    setSelectedNextDayTimeSlots([]);
    setOverlapBookedSlots([]);
    setCourtSlots({});

    // Reset court selection when sport changes
    if (selectedSport !== "Shuttle Badminton") {
      setSelectedCourt("");
    }
    
    if (selectedSport) {
      setTimeSlots(generateTimeSlots(selectedDate, getCourt(settings, selectedSport)?.blocked, isAdminUser));
    }
  }, [selectedSport, selectedDate, isAdminUser]);

  // Show loading while checking authentication (optional for guests)
  // Removed authentication requirement - guests can book without login
  // if (status === 'loading') {
  //   return (
  //     <Container sx={{ 
  //       display: 'flex', 
  //       justifyContent: 'center', 
  //       alignItems: 'center', 
  //       minHeight: '50vh',
  //       py: 4 
  //     }}>
  //       <CircularProgress />
  //       <Typography variant="h6" sx={{ ml: 2 }}>
  //         Checking authentication...
  //       </Typography>
  //     </Container>
  //   );
  // }

  // Guests can book without authentication
  // if (!session) {
  //   return null;
  // }

  // Copy to clipboard functionality
  const copyToClipboard = (text: string, message: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setAlert({ type: 'success', message });
    }).catch(() => {
      setAlert({ type: 'error', message: 'Failed to copy to clipboard' });
    });
  };

  // Handle time slot selection/deselection
  const isBallSport = (sport: string) => sport === "Cricket" || sport === "Football";

  const handleTimeSlotToggle = (time: string, source: 'same-day' | 'next-day-overlap' = 'same-day') => {
    const setter = source === 'next-day-overlap' ? setSelectedNextDayTimeSlots : setSelectedTimeSlots;
    const otherSlots = source === 'next-day-overlap' ? selectedTimeSlots : selectedNextDayTimeSlots;

    setter((prev) => {
      const exists = prev.includes(time);

      // Adding a slot should always work; minimum rule is enforced on submit.
      if (!exists) {
        return [...prev, time];
      }

      // Only block deselection when it would leave exactly 1 slot for ball sports.
      const candidate = prev.filter((t) => t !== time);
      const totalSelectedAfterRemove = candidate.length + otherSlots.length;
      if (!isAdminUser && isBallSport(selectedSport) && totalSelectedAfterRemove === 1) {
        setAlert({ type: 'info', message: 'Minimum 1 hour (2 slots) required for ' + selectedSport + '. Please select at least 2 slots.' });
        return prev;
      }

      return candidate;
    });
  };

  // Handle booking submission - Open simplified payment dialog
  const handleBooking = async () => {
    // Email is optional since we're only using WhatsApp notifications
    if (!selectedSport || !validSelectedDate || !hasSelection || !customerInfo.name || !customerInfo.phone) {
      setAlert({ type: 'error', message: 'Please fill all required fields (Name and Phone are mandatory)' });
      return;
    }

    if (isBadminton && courtLines.length === 0) {
      setAlert({ type: 'error', message: 'Please pick slots on at least one court' });
      return;
    }

    if (ruleError) {
      setAlert({ type: 'error', message: ruleError });
      return;
    }

    if (!isBadminton && (!bookingBreakdown.primaryDate || bookingBreakdown.primarySlots.length === 0)) {
      setAlert({ type: 'error', message: 'Please select at least one valid slot' });
      return;
    }

    saveCustomerDetails(customerInfo);

    // Badminton goes as one group: one booking per court, paid and confirmed together
    if (isBadminton) {
      try {
        setLoading(true);
        const response = await fetch('/api/bookings/simple-create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sport: selectedSport,
            date: format(validSelectedDate, 'yyyy-MM-dd'),
            lines: courtLines.map((l) => ({ court: l.court, timeSlots: l.same, nextDayTimeSlots: l.next })),
            customerInfo,
            totalPrice: isAdminUser ? totalPrice : undefined,
            discount: discountValue > 0 ? discountValue : undefined,
          }),
        });
        const result = await response.json();
        if (!result.success) {
          setAlert({ type: 'error', message: result.message || 'Booking failed' });
          return;
        }

        const amount = Number(result.group?.totalAmount || 0);
        const reference = result.group?.ref || result.booking?.bookingReference;
        const courtTimes = courtLines.map((l) => `${l.court}: ${slotRangeText([...l.same, ...l.next])}`);
        if (!isAdminUser) setAdvanceAmount('');
        setWhatsAppShare({
          open: isAdminUser,
          details: {
            customerName: customerInfo.name,
            customerPhone: customerInfo.phone,
            reference,
            slotText: `${selectedSport} (${courtLines.map((l) => l.court).join(', ')})`,
            dateText: format(validSelectedDate, 'd MMM yyyy (EEEE)'),
            timeText: courtTimes.join('; '),
            amount,
            discount: Number(result.group?.discount || 0) || undefined,
            courtTimes: courtLines.length > 1 ? courtTimes : undefined,
          },
        });
        setAlert({
          type: 'success',
          message: isAdminUser
            ? `✅ Booking confirmed! Ref: ${reference}`
            : `✅ Booking received! Ref: ${reference}. Pay by UPI to confirm your courts.`,
        });
        setBookingDialogOpen(false);
        if (!isAdminUser && amount > 0) {
          setUpiPayment({ bookingId: result.group.paymentBookingId, amount, note: `Booking ${reference}` });
        }
        setSelectedSport('');
        setSelectedDate(null);
        setSelectedCourt('');
        setCourtSlots({});
        setSelectedTimeSlots([]);
        setSelectedNextDayTimeSlots([]);
        setEditableAmount(null);
        setDiscountAmount('');
        setCustomerInfo({ name: '', email: '', phone: '', eventType: '', specialRequirements: '' });
      } catch (error) {
        console.error('Booking error:', error);
        setAlert({ type: 'error', message: 'Failed to create booking. Please try again.' });
      } finally {
        setLoading(false);
      }
      return;
    }

    const bookingData: any = {
      sport: selectedSport,
      date: format(bookingBreakdown.primaryDate, 'yyyy-MM-dd'),
      timeSlots: bookingBreakdown.primarySlots,
      court: null, // badminton (the only sport with courts) went through the group path above
      customerInfo,
      extras: ballCount > 0 || (decorationExtra && decorationOn)
        ? { ...(ballCount > 0 && { ball: ballCount }), ...(decorationExtra && decorationOn && { [DECORATION_KEY]: 1 }) }
        : undefined,
      // Only honoured for the owner (the amount agreed for the decoration); customers get the Settings price
      decorationAmount: isAdminUser && decorationExtra && decorationOn ? decorationAmount : undefined,
      people: selectedCourtPrice?.perPerson ? people : undefined,
      // Only honoured for admins (manual override); customers are priced by the server
      totalPrice: isAdminUser ? totalPrice : undefined,
      // the owner's discount: taken off the total by the server
      discount: discountValue > 0 ? discountValue : undefined,
    };

    if (bookingBreakdown.secondaryDate && bookingBreakdown.secondarySlots.length > 0) {
      bookingData.nextDayDate = format(bookingBreakdown.secondaryDate, 'yyyy-MM-dd');
      bookingData.nextDayTimeSlots = bookingBreakdown.secondarySlots;
    }

    try {
      setLoading(true);
      const response = await fetch('/api/bookings/simple-create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingData),
      });
      const result = await response.json();

      if (!result.success) {
        setAlert({ type: 'error', message: result.message || 'Booking failed' });
        return;
      }

      const booking = result.booking;
      const amount = Number(booking.totalAmount || 0);
      const dateText = format(bookingBreakdown.primaryDate, 'd MMM yyyy (EEEE)');
      const timeText = runText(bookingBreakdown.primarySlots, bookingBreakdown.secondarySlots);
      const slotText = bookingData.court
        ? `${selectedSport} (${bookingData.court})`
        : `${selectedSport}${isBallSport(selectedSport) ? ' (Full Ground)' : isEventSport && customerInfo.eventType ? ` (${customerInfo.eventType})` : ''}`;

      if (!isAdminUser) setAdvanceAmount('');
      setWhatsAppShare({
        open: isAdminUser, // admins share immediately; customers see it after paying
        details: {
          customerName: customerInfo.name,
          customerPhone: customerInfo.phone,
          reference: booking.bookingReference,
          slotText,
          dateText,
          timeText,
          amount,
          discount: Number(booking.discount || 0) || undefined,
          decoration: booking.decoration ? Number(booking.decorationAmount || 0) : undefined,
        },
      });

      setAlert({
        type: 'success',
        message: isAdminUser
          ? `✅ Booking confirmed! Ref: ${booking.bookingReference}`
          : `✅ Booking received! Ref: ${booking.bookingReference}. Pay by UPI to confirm your slot.`
      });

      setBookingDialogOpen(false);
      if (!isAdminUser && amount > 0) {
        setUpiPayment({ bookingId: booking.id, amount, note: `Booking ${booking.bookingReference}` });
      }

      setSelectedSport('');
      setSelectedDate(null);
      setSelectedTimeSlots([]);
      setSelectedNextDayTimeSlots([]);
      resetAddOns();
      setEditableAmount(null);
      setDiscountAmount('');
      setCustomerInfo({ name: '', email: '', phone: '', eventType: '', specialRequirements: '' });
    } catch (error) {
      console.error('Booking error:', error);
      setAlert({ type: 'error', message: 'Failed to create booking. Please try again.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box className="book-slot-main-box">
      {alert && (
        <Alert 
          severity={alert.type} 
          onClose={() => setAlert(null)}
          className="booking-alert"
          sx={{ mb: 2 }}
        >
          {alert.message}
        </Alert>
      )}
      <Container maxWidth="xl" sx={{ height: "100%", py: 2, mt: 8 }}>
        <Box className="book-slot-content-wrapper">
          <Typography
            variant="h4"
            align="center"
            gutterBottom
            sx={{
              fontWeight: 800,
              color: "primary.main",
              mb: 4,
            }}
            className="book-slot-title"
          >
            Book Your Slot
          </Typography>
          
          <Box className="book-slot-layout-box">
            {/* Left Side - Sport Selection */}
            <Paper
              elevation={3}
              className="book-slot-container"
            >
              <div className="sport-selection-grid">
                {sports.map((sport) => (
                  <div
                    key={sport.id}
                    className={`sport-card ${
                      selectedSport === sport.name ? "selected" : ""
                    }`}
                    onClick={() => handleSportSelection(sport.name)}
                    style={{ borderColor: sport.color }}
                  >
                    <div className="sport-icon" style={{ fontSize: "2.5rem" }}>
                      {sport.icon}
                    </div>
                    <div className="sport-details">
                      <h3 className="sport-name">{sport.name}</h3>
                      <p className="sport-description">{sport.description}</p>
                      <div className="sport-features">
                        {sport.features.map((feature, index) => (
                          <span key={index} className="feature-tag">
                            {feature}
                          </span>
                        ))}
                      </div>
                      {(() => {
                        const court = getCourt(settings, sport.name);
                        if (!court) return null;
                        const ball = settings.extras.find((e) => e.key === "ball");
                        const decoration = extraFor(settings, DECORATION_KEY, sport.name);
                        return (
                          <>
                            <div className="sport-pricing">
                              <span className="price-label">{court.weekend !== court.weekday ? "Weekday:" : "Price:"}</span>
                              <span className="price-amount">{courtPriceLabel(court, "weekday")}</span>
                            </div>
                            {court.weekend !== court.weekday && (
                              <div className="sport-pricing">
                                <span className="price-label">Fri–Sun & holidays:</span>
                                <span className="price-amount">{courtPriceLabel(court, "weekend")}</span>
                              </div>
                            )}
                            {isBallSport(sport.name) && ball && (
                              <div className="sport-pricing" style={{ color: '#e65100', fontWeight: 600 }}>
                                🏐 {ball.name} optional • ₹{ball.price} each
                              </div>
                            )}
                            {decoration && (
                              <div className="sport-pricing" style={{ color: '#7b1fa2', fontWeight: 600 }}>
                                🎈 {decoration.name} optional{decoration.price > 0 ? ` • ₹${decoration.price.toLocaleString('en-IN')}` : ''}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  </div>
                ))}
              </div>
            </Paper>

            {/* Right Side - Date and Time Selection */}
            {selectedSport && (
              <Paper 
                elevation={3} 
                className="book-slot-container" 
                ref={dateTimeSelectionRef}
                sx={{
                  transition: 'all 0.5s ease',
                  ...(isScrollHighlighted && {
                    boxShadow: '0 0 20px 4px rgba(33, 150, 243, 0.3)',
                    border: '2px solid #2196F3',
                    transform: 'scale(1.02)'
                  })
                }}
              >
                <div className="date-time-selection">
                  {isScrollingToDate && (
                    <Box 
                      sx={{ 
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center', 
                        mb: 2, 
                        p: 1, 
                        bgcolor: 'primary.light', 
                        borderRadius: 1,
                        animation: 'pulse 1.5s ease-in-out infinite',
                        '@keyframes pulse': {
                          '0%': { opacity: 0.7 },
                          '50%': { opacity: 1 },
                          '100%': { opacity: 0.7 }
                        }
                      }}
                    >
                      <Typography variant="body2" color="primary.contrastText" sx={{ fontWeight: 'bold' }}>
                        📅 Now select your date and time below
                      </Typography>
                    </Box>
                  )}
                  <h3>Select Date and Time</h3>
                  
                  <div className="date-picker-container">
                    <LocalizationProvider dateAdapter={AdapterDateFns} adapterLocale={enGB}>
                      <DatePicker
                        label="Select Date"
                        value={selectedDate}
                        onChange={(newValue) => setSelectedDate(newValue)}
                        minDate={isAdminUser ? undefined : minBookingDate}
                        format="dd/MM/yyyy"
                        sx={{ width: "100%" }}
                      />
                    </LocalizationProvider>
                  </div>

                  {/* Court Selection for Shuttle Badminton */}
                  {selectedSport === "Shuttle Badminton" && (
                    <Box sx={{ mt: 3 }}>
                      <Typography variant="h6" gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        🏸 Select Court
                      </Typography>
                      <Alert 
                        severity="info" 
                        sx={{ 
                          mb: 2,
                          background: 'linear-gradient(135deg, #e8f5e8 0%, #f0f8ff 100%)',
                          border: '1px solid #4caf50'
                        }}
                      >
                        <Typography variant="body2">
                          Three shuttle courts (S1, S2, S3). Pick a time on one court, then tap another court to add its time — all courts go in one booking with one payment.
                        </Typography>
                      </Alert>
                      <Grid container spacing={2}>
                        {BADMINTON_COURTS.map((court) => {
                          const picked = courtSlotCount(court);
                          return (
                          <Grid item xs={4} key={court}>
                            <Card
                              elevation={selectedCourt === court ? 6 : 2}
                              sx={{
                                cursor: 'pointer',
                                transition: 'all 0.2s ease-in-out',
                                transform: selectedCourt === court ? 'scale(1.05)' : 'scale(1)',
                                background: selectedCourt === court
                                  ? 'linear-gradient(135deg, #4caf50 0%, #81c784 100%)'
                                  : picked > 0
                                    ? 'linear-gradient(135deg, #e8f5e9 0%, #c8e6c9 100%)'
                                    : 'linear-gradient(135deg, #f5f5f5 0%, #e0e0e0 100%)',
                                color: selectedCourt === court ? 'white' : 'inherit',
                                border: selectedCourt === court ? '2px solid #4caf50' : picked > 0 ? '1px solid #4caf50' : '1px solid #e0e0e0',
                                '&:hover': {
                                  transform: 'scale(1.03)',
                                  boxShadow: 4
                                }
                              }}
                              onClick={() => switchCourt(court)}
                            >
                              <CardContent sx={{ textAlign: 'center', py: 2 }}>
                                <Typography variant="h6" fontWeight="bold">
                                  Court {court}
                                </Typography>
                                <Typography variant="body2" sx={{ opacity: 0.8 }}>
                                  {picked > 0 ? `${picked} slot${picked > 1 ? 's' : ''} picked` : 'Premium Court'}
                                </Typography>
                              </CardContent>
                            </Card>
                          </Grid>
                          );
                        })}
                      </Grid>
                    </Box>
                  )}

                  {selectedDate && (selectedSport !== "Shuttle Badminton" || selectedCourt) && (
                    <>
                      <Box sx={{ mt: 3 }}>
                        <Typography variant="h5" gutterBottom sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 3 }}>
                          {useGrid ? "⏰ All slots (00:00 - 23:30)" : "⏰ Pick your time"}
                        </Typography>
                        {isAdminUser && (
                          <FormControlLabel
                            sx={{ mb: 1.5 }}
                            control={
                              <Switch
                                size="small"
                                checked={showAllSlots}
                                onChange={(e) => {
                                  // the two views pick differently, so start clean
                                  setSelectedTimeSlots([]);
                                  setSelectedNextDayTimeSlots([]);
                                  setCourtSlots({});
                                  setShowAllSlots(e.target.checked);
                                }}
                              />
                            }
                            label={<Typography variant="body2">Show all slots (pick any, even with gaps)</Typography>}
                          />
                        )}
                        
                        {selectedSport === "Functions and Events" && (
                          <Alert 
                            severity="info" 
                            sx={{ 
                              mb: 3,
                              background: 'linear-gradient(135deg, #e3f2fd 0%, #f3e5f5 100%)',
                              border: '1px solid #9c27b0'
                            }}
                          >
                            <Typography variant="body2" fontWeight="medium">
                              Choose when your function starts and how long it runs — from 1 hour up to a full day.
                              {decorationExtra ? ' Decoration is optional: add it on the next step.' : ''}
                            </Typography>
                          </Alert>
                        )}
                        
                        {!useGrid && validSelectedDate && nextDayDate ? (
                          <Box sx={{ mb: 3 }}>
                            <SlotPicker
                              slots={timeline}
                              ruleAt={ruleAt}
                              value={pickedRun}
                              onChange={setPickedRun}
                              dayLabel={format(validSelectedDate, "EEE d MMM")}
                              nextDayLabel={format(nextDayDate, "EEE d MMM")}
                            />
                          </Box>
                        ) : (
                        <>
                        {(() => {
                          const sameDaySlots = timeSlots;
                          const nextDayEarlySlots = timeSlots.filter((slot) => isNextDayEarlySlot(slot.time));

                          const renderSlotGrid = (
                            slotsToRender: typeof timeSlots,
                            source: 'same-day' | 'next-day-overlap' = 'same-day'
                          ) => (
                            <Grid container spacing={1.5} sx={{ mb: 3 }}>
                              {slotsToRender.map((slot, index) => {
                                const isSelected = source === 'next-day-overlap'
                                  ? selectedNextDayTimeSlots.includes(slot.time)
                                  : selectedTimeSlots.includes(slot.time);
                                const isPastSlot = slot.isPast || false;
                                const sourceBooked = source === 'next-day-overlap'
                                  ? overlapBookedSlots.includes(slot.time)
                                  : bookedSlots.includes(slot.time);
                                const ruleBlocked = !slot.available && !isPastSlot && !bookedSlots.includes(slot.time);
                                const isBooked = sourceBooked || ruleBlocked;
                                const isRegistered = registeredSlots.includes(slot.time);

                                // Check if user is yearly Shuttle Badminton subscriber who should be blocked from registered slots
                                const isYearlyBadmintonUser = currentUser?.preferredSport === "Shuttle Badminton" &&
                                                             currentUser?.subscriptionType === "yearly";
                                const isBlockedRegisteredSlot = isRegistered && isYearlyBadmintonUser;
                                const isClickable = !isBooked && !isPastSlot && !isBlockedRegisteredSlot;

                                return (
                                  <Grid item xs={6} sm={4} md={3} lg={2.4} key={`${slot.time}-${index}`}>
                                    <Card
                                      elevation={isSelected ? 6 : (isBooked || isBlockedRegisteredSlot) ? 1 : 2}
                                      sx={{
                                        cursor: isClickable ? 'pointer' : 'not-allowed',
                                        transition: 'all 0.2s ease-in-out',
                                        transform: isSelected ? 'scale(1.02)' : 'scale(1)',
                                        height: '48px',
                                        borderRadius: '8px',
                                        background: isSelected
                                          ? 'linear-gradient(135deg, #1976d2 0%, #42a5f5 100%)'
                                          : isPastSlot
                                            ? 'linear-gradient(135deg, #9e9e9e 0%, #bdbdbd 100%)' // Gray for past slots
                                            : isBlockedRegisteredSlot
                                              ? 'linear-gradient(135deg, #e91e63 0%, #f06292 100%)' // Pink/Purple for blocked registered
                                              : isRegistered
                                                ? 'linear-gradient(135deg, #ff9800 0%, #ffb74d 100%)' // Orange for registered but not blocked
                                                : isBooked
                                                  ? 'linear-gradient(135deg, #f44336 0%, #ef5350 100%)' // Red for booked
                                                  : 'linear-gradient(135deg, #4caf50 0%, #66bb6a 100%)', // Green for available
                                        '&:hover': isClickable ? {
                                          transform: isSelected ? 'scale(1.02)' : 'scale(1.01)',
                                          boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                                        } : {},
                                        border: isSelected ? '2px solid #fff' : 'none',
                                      }}
                                      onClick={() => isClickable && handleTimeSlotToggle(slot.time, source)}
                                    >
                                      <CardContent sx={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        color: 'white',
                                        p: 1,
                                        height: '100%',
                                        '&:last-child': { pb: 1 }
                                      }}>
                                        {/* Status Icon */}
                                        <Box sx={{ mr: 1, display: 'flex', alignItems: 'center' }}>
                                          {isSelected ? (
                                            <CheckCircle sx={{ fontSize: 14, color: 'white' }} />
                                          ) : isPastSlot ? (
                                            <Typography sx={{ fontSize: '10px' }}>⏰</Typography>
                                          ) : isBlockedRegisteredSlot ? (
                                            <Typography sx={{ fontSize: '10px' }}>🚫</Typography>
                                          ) : isRegistered ? (
                                            <Typography sx={{ fontSize: '10px' }}>👑</Typography>
                                          ) : isBooked ? (
                                            <Typography sx={{ fontSize: '10px' }}>🔒</Typography>
                                          ) : (
                                            <Typography sx={{ fontSize: '10px' }}>✨</Typography>
                                          )}
                                        </Box>

                                        {/* Time Display - single line */}
                                        <Typography
                                          variant="body2"
                                          fontWeight="bold"
                                          sx={{
                                            fontSize: '0.75rem',
                                            lineHeight: 1,
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis'
                                          }}
                                        >
                                          {slot.time}
                                        </Typography>
                                      </CardContent>
                                    </Card>
                                  </Grid>
                                );
                              })}
                            </Grid>
                          );

                          return (
                            <>
                              {renderSlotGrid(sameDaySlots, 'same-day')}

                              {nextDayEarlySlots.length > 0 && (
                                <>
                                  <Alert
                                    severity="info"
                                    sx={{ mb: 2 }}
                                  >
                                    <Typography variant="body2" fontWeight="medium">
                                      🌙 Next Day Overlap Slots (00:00 - 05:00)
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                      Use this section to book next-calendar-day early slots from the previous-day screen.
                                    </Typography>
                                  </Alert>
                                  {renderSlotGrid(nextDayEarlySlots, 'next-day-overlap')}
                                </>
                              )}
                            </>
                          );
                        })()}

                        {/* Legend - compact */}
                        <Box sx={{ display: 'flex', justifyContent: 'center', gap: 2, mb: 3 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <Box sx={{ 
                              width: 12, 
                              height: 12, 
                              background: 'linear-gradient(135deg, #4caf50 0%, #66bb6a 100%)', 
                              borderRadius: '50%' 
                            }} />
                            <Typography variant="caption" color="text.secondary" fontSize="0.7rem">Available</Typography>
                          </Box>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <Box sx={{ 
                              width: 12, 
                              height: 12, 
                              background: 'linear-gradient(135deg, #1976d2 0%, #42a5f5 100%)', 
                              borderRadius: '50%' 
                            }} />
                            <Typography variant="caption" color="text.secondary" fontSize="0.7rem">Selected</Typography>
                          </Box>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <Box sx={{ 
                              width: 12, 
                              height: 12, 
                              background: 'linear-gradient(135deg, #ff9800 0%, #ffb74d 100%)', 
                              borderRadius: '50%' 
                            }} />
                            <Typography variant="caption" color="text.secondary" fontSize="0.7rem">Reserved</Typography>
                          </Box>
                          {currentUser?.preferredSport === "Shuttle Badminton" && 
                           currentUser?.subscriptionType === "yearly" && (
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                              <Box sx={{ 
                                width: 12, 
                                height: 12, 
                                background: 'linear-gradient(135deg, #e91e63 0%, #f06292 100%)', 
                                borderRadius: '50%' 
                              }} />
                              <Typography variant="caption" color="text.secondary" fontSize="0.7rem">Blocked</Typography>
                            </Box>
                          )}
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            <Box sx={{ 
                              width: 12, 
                              height: 12, 
                              background: 'linear-gradient(135deg, #f44336 0%, #ef5350 100%)', 
                              borderRadius: '50%' 
                            }} />
                            <Typography variant="caption" color="text.secondary" fontSize="0.7rem">Booked</Typography>
                          </Box>
                        </Box>
                        </>
                        )}
                      </Box>

                      {hasSelection && (
                        <div className="booking-summary">
                          <h4>Booking Summary</h4>
                          <div className="summary-details">
                            <p><strong>Sport:</strong> {selectedSport}</p>
                            {isBadminton && validSelectedDate && (
                              <>
                                <p><strong>Date:</strong> {format(validSelectedDate, "dd MMM yyyy")}</p>
                                <p><strong>Court{courtLines.length > 1 ? 's' : ''}:</strong></p>
                                <ul>
                                  {courtLines.map((l) => (
                                    <li key={l.court}>
                                      <strong>{l.court}</strong>: {slotRangeText(l.same)}
                                      {l.next.length > 0 ? `${l.same.length ? ' · ' : ''}next day ${slotRangeText(l.next)}` : ''}
                                    </li>
                                  ))}
                                </ul>
                                {courtLines.length < BADMINTON_COURTS.length && (
                                  <p style={{ color: '#2e7d32', fontSize: '13px' }}>Need another court? Tap it above and pick its slots — same booking, one payment.</p>
                                )}
                              </>
                            )}
                            {!isBadminton && (() => {
                              if (bookingBreakdown.secondaryDate && bookingBreakdown.secondarySlots.length > 0) {
                                return (
                                  <>
                                    <p><strong>📅 Booking Spans Two Days:</strong></p>
                                    <p style={{ marginLeft: '16px', color: '#1976d2', fontWeight: '500' }}>
                                      • {format(bookingBreakdown.primaryDate!, "dd MMM yyyy")}: {bookingBreakdown.primarySlots.length} slot(s)
                                    </p>
                                    <p style={{ marginLeft: '16px', color: '#1976d2', fontWeight: '500' }}>
                                      • {format(bookingBreakdown.secondaryDate, "dd MMM yyyy")}: {bookingBreakdown.secondarySlots.length} slot(s) (Early morning)
                                    </p>
                                  </>
                                );
                              } else {
                                return bookingBreakdown.primaryDate
                                  ? <p><strong>Date:</strong> {format(bookingBreakdown.primaryDate, "dd MMM yyyy")}</p>
                                  : null;
                              }
                            })()}
                            {!isBadminton && (
                              <>
                                <p><strong>Time:</strong></p>
                                <ul>
                                  <li>{slotRangeText(bookingBreakdown.primarySlots)}</li>
                                  {bookingBreakdown.secondarySlots.length > 0 && (
                                    <li>{slotRangeText(bookingBreakdown.secondarySlots)} (next day)</li>
                                  )}
                                </ul>
                              </>
                            )}
                            {isEventSport && (
                              <p><strong>Total time:</strong> {durationText(allSelectedSlots.length)}</p>
                            )}
                            <p className="total-amount"><strong>Total Amount: ₹{totalPrice?.toLocaleString()}</strong></p>
                            {priceDetails?.holiday && (
                              <p style={{ color: '#2e7d32', fontSize: '13px', marginTop: '6px' }}>🎉 {priceDetails.holiday} — weekend price applies</p>
                            )}
                            {ruleError && (
                              <p style={{ color: '#ff9800', fontSize: '13px', marginTop: '6px' }}>⚠️ {ruleError}</p>
                            )}
                          </div>
                          <Button
                            variant="contained"
                            color="primary"
                            className="proceed-button"
                            onClick={() => {
                              if (ruleError) {
                                setAlert({ type: 'error', message: ruleError });
                                return;
                              }
                              setEditableAmount(null);
                              setTotalInput(null);
                              setDiscountAmount('');
                              resetAddOns();
                              setBookingDialogOpen(true);
                            }}
                          >
                            Proceed to Book
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </Paper>
            )}
          </Box>
        </Box>
      </Container>

      {/* Booking Confirmation Dialog */}
      <Dialog open={bookingDialogOpen} onClose={() => setBookingDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Confirm Your Booking</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {/* Customer Information */}
            <Typography variant="h6" gutterBottom>Customer Information</Typography>
            {isStaffUser ? (
              <Autocomplete
                freeSolo
                options={suggestions}
                filterOptions={(o) => o}
                getOptionLabel={(o) => (typeof o === 'string' ? o : o.name || o.mobile)}
                inputValue={customerInfo.name}
                onInputChange={(_, value, reason) => {
                  if (reason === 'reset') return;
                  setCustomerInfo((prev) => ({ ...prev, name: value }));
                  setSuggestQuery(value);
                }}
                onChange={(_, value) => {
                  if (value && typeof value !== 'string') applyCustomer(value);
                }}
                renderOption={(props, o) => (
                  <li {...props} key={o.mobile}>
                    <Box>
                      <Typography variant="body2">{o.name || 'No name'} · {o.mobile}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {o.bookingCount} booking{o.bookingCount === 1 ? '' : 's'}{o.favouriteSport ? ` · ${o.favouriteSport}` : ''}
                      </Typography>
                    </Box>
                  </li>
                )}
                renderInput={(params) => (
                  <TextField {...params} label="Full Name" required helperText="Start typing a name or number to pick a returning customer" />
                )}
              />
            ) : (
            <TextField
              label="Full Name"
              fullWidth
              value={customerInfo.name}
              onChange={(e) => setCustomerInfo({ ...customerInfo, name: e.target.value })}
              required
            />
            )}
            <TextField
              label="Email (Optional)"
              type="email"
              fullWidth
              value={customerInfo.email}
              onChange={(e) => setCustomerInfo({ ...customerInfo, email: e.target.value })}
              helperText="Email notifications are disabled. Only WhatsApp notifications will be sent."
            />
            {isStaffUser ? (
              <Autocomplete
                freeSolo
                options={suggestions}
                filterOptions={(o) => o}
                getOptionLabel={(o) => (typeof o === 'string' ? o : o.mobile)}
                inputValue={customerInfo.phone}
                onInputChange={(_, value, reason) => {
                  if (reason === 'reset') return;
                  handlePhoneChange(value);
                  setSuggestQuery(value);
                }}
                onChange={(_, value) => {
                  if (value && typeof value !== 'string') applyCustomer(value);
                }}
                renderOption={(props, o) => (
                  <li {...props} key={o.mobile}>
                    <Box>
                      <Typography variant="body2">{o.mobile} · {o.name || 'No name'}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {o.bookingCount} booking{o.bookingCount === 1 ? '' : 's'}{o.favouriteSport ? ` · ${o.favouriteSport}` : ''}
                      </Typography>
                    </Box>
                  </li>
                )}
                renderInput={(params) => (
                  <TextField {...params} label="Phone Number" required inputProps={{ ...params.inputProps, inputMode: 'tel' }} helperText="The WhatsApp confirmation goes to this number" />
                )}
              />
            ) : (
            <TextField
              label="Phone Number"
              fullWidth
              value={customerInfo.phone}
              onChange={(e) => handlePhoneChange(e.target.value)}
              helperText="We'll pre-fill your details if you've booked with us before"
              required
            />
            )}

            {/* Functions and Events specific fields */}
            {selectedSport === "Functions and Events" && (
              <>
                <Typography variant="h6" gutterBottom sx={{ mt: 2 }}>Event Details</Typography>
                <FormControl fullWidth>
                  <InputLabel>Event Type</InputLabel>
                  <Select
                    value={customerInfo.eventType}
                    onChange={(e) => setCustomerInfo({ ...customerInfo, eventType: e.target.value })}
                    label="Event Type"
                  >
                    <MenuItem value="Corporate Event">Corporate Event</MenuItem>
                    <MenuItem value="Wedding">Wedding</MenuItem>
                    <MenuItem value="Birthday Party">Birthday Party</MenuItem>
                    <MenuItem value="Conference">Conference</MenuItem>
                    <MenuItem value="Other">Other</MenuItem>
                  </Select>
                </FormControl>
                <TextField
                  label="Special Requirements"
                  multiline
                  rows={3}
                  fullWidth
                  value={customerInfo.specialRequirements}
                  onChange={(e) => setCustomerInfo({ ...customerInfo, specialRequirements: e.target.value })}
                  placeholder="Any special arrangements, decorations, catering preferences, etc."
                />
              </>
            )}

            {/* Booking Summary */}
            <Box sx={{ mt: 2, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
              <Typography variant="h6" gutterBottom>Booking Summary</Typography>
              <Typography variant="body2">Sport: {selectedSport}</Typography>
              {isBadminton && validSelectedDate && (
                <>
                  <Typography variant="body2">Date: {format(validSelectedDate, "dd MMM yyyy")}</Typography>
                  {courtLines.map((l) => (
                    <Typography key={l.court} variant="body2">
                      Court {l.court}: {slotRangeText(l.same)}
                      {l.next.length > 0 ? `${l.same.length ? ' · ' : ''}next day ${slotRangeText(l.next)}` : ''}
                    </Typography>
                  ))}
                </>
              )}
              {!isBadminton && (() => {
                if (!selectedDate) return null;

                if (bookingBreakdown.secondaryDate && bookingBreakdown.secondarySlots.length > 0) {
                  return (
                    <>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>Primary Date: {format(bookingBreakdown.primaryDate!, "dd MMM yyyy")}</Typography>
                      <Typography variant="body2" color="text.secondary">{slotRangeText(bookingBreakdown.primarySlots) || '-'}</Typography>
                      <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }}>Secondary Date: {format(bookingBreakdown.secondaryDate, "dd MMM yyyy")}</Typography>
                      <Typography variant="body2" color="text.secondary">{slotRangeText(bookingBreakdown.secondarySlots) || '-'}</Typography>
                    </>
                  );
                }

                return bookingBreakdown.primaryDate
                  ? <Typography variant="body2">Date: {format(bookingBreakdown.primaryDate, "dd MMM yyyy")}</Typography>
                  : null;
              })()}
              {!isBadminton && <Typography variant="body2">Time: {[slotRangeText(bookingBreakdown.primarySlots), bookingBreakdown.secondarySlots.length ? `${slotRangeText(bookingBreakdown.secondarySlots)} (next day)` : ""].filter(Boolean).join(", ")}</Typography>}
              {isEventSport && (
                <>
                  <Typography variant="body2">Event Type: {customerInfo.eventType || '-'}</Typography>
                  <Typography variant="body2">Total time: {durationText(allSelectedSlots.length)}</Typography>
                </>
              )}
              <Typography variant="body2" sx={{ mt: 1 }}>Slot charges: ₹{baseSlotPrice?.toLocaleString()}</Typography>

              {/* Players for per-person courts (cricket nets) */}
              {selectedCourtPrice?.perPerson && (
                <Box sx={{ mt: 1.5, p: 1.5, bgcolor: '#e0f2f1', borderRadius: 1, border: '1px solid #00897b' }}>
                  <Typography variant="body2" fontWeight="bold" sx={{ mb: 1 }}>
                    👥 How many players? (₹{selectedCourtPrice.weekday} per person per hour, minimum {selectedCourtPrice.minPeople || 1})
                  </Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <Button size="small" variant="outlined" onClick={() => setPeople(p => Math.max(selectedCourtPrice.minPeople || 1, p - 1))} sx={{ minWidth: 32, px: 0 }}>−</Button>
                    <Typography variant="body1" fontWeight="bold">{people}</Typography>
                    <Button size="small" variant="outlined" onClick={() => setPeople(p => Math.min(selectedCourtPrice.maxPeople || 12, p + 1))} sx={{ minWidth: 32, px: 0 }}>+</Button>
                    <Typography variant="body2" color="text.secondary">player{people !== 1 ? 's' : ''}</Typography>
                  </Box>
                </Box>
              )}

              {/* Ball extras for Cricket & Football */}
              {isBallSport(selectedSport) && (
                <Box sx={{ mt: 1.5, p: 1.5, bgcolor: '#fff8e1', borderRadius: 1, border: '1px solid #ffb300' }}>
                  <Typography variant="body2" fontWeight="bold" sx={{ mb: 1 }}>🏐 Add Ball (Optional, ₹{BALL_PRICE} each)</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <Button size="small" variant="outlined" onClick={() => setBallCount(c => Math.max(0, c - 1))} sx={{ minWidth: 32, px: 0 }}>−</Button>
                    <Typography variant="body1" fontWeight="bold">{ballCount}</Typography>
                    <Button size="small" variant="outlined" onClick={() => setBallCount(c => c + 1)} sx={{ minWidth: 32, px: 0 }}>+</Button>
                    <Typography variant="body2" color="text.secondary">ball{ballCount !== 1 ? 's' : ''} × ₹{BALL_PRICE} = ₹{ballCount * BALL_PRICE}</Typography>
                  </Box>
                </Box>
              )}

              {/* Decoration with a function: optional; the owner can change the amount */}
              {decorationExtra && (
                <Box sx={{ mt: 1.5, p: 1.5, bgcolor: '#f3e5f5', borderRadius: 1, border: '1px solid #9c27b0' }} data-testid="decoration-box">
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={decorationOn}
                        onChange={(e) => {
                          setDecorationOn(e.target.checked);
                          setDecorationInput(e.target.checked && decorationExtra.price > 0 ? String(decorationExtra.price) : '');
                        }}
                        inputProps={{ 'aria-label': 'Add decoration' }}
                      />
                    }
                    label={
                      <Typography variant="body2" fontWeight="bold">
                        🎈 Add {decorationExtra.name.toLowerCase()} (optional{decorationExtra.price > 0 ? `, ₹${decorationExtra.price.toLocaleString('en-IN')}` : ''})
                      </Typography>
                    }
                  />
                  {decorationOn && (isAdminUser ? (
                    <TextField
                      label="Decoration amount (₹)"
                      type="number"
                      size="small"
                      fullWidth
                      value={decorationInput}
                      onChange={(e) => setDecorationInput(e.target.value)}
                      helperText="Added to the total. Type the amount agreed with the customer."
                      sx={{ mt: 1 }}
                      inputProps={{ min: 0, inputMode: 'numeric', 'aria-label': 'Decoration amount' }}
                    />
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      {decorationExtra.price > 0
                        ? `₹${decorationExtra.price.toLocaleString('en-IN')} is added to your total.`
                        : 'We will confirm the decoration price with you on WhatsApp.'}
                    </Typography>
                  ))}
                </Box>
              )}

              {/* Admins may override the amount (e.g. negotiated rate) */}
              {isAdminUser ? (
              <>
              <Box sx={{ mt: 1.5, display: 'flex', alignItems: 'flex-start', gap: 1, flexWrap: 'wrap' }}>
                <TextField
                  label="Total Amount (₹)"
                  type="number"
                  size="small"
                  value={totalInput ?? (editableAmount !== null ? editableAmount + addOns : (totalPrice ?? ''))}
                  onChange={(e) => {
                    const typed = e.target.value;
                    setTotalInput(typed);
                    const val = parseInt(typed, 10);
                    setEditableAmount(typed.trim() === '' || isNaN(val) ? null : Math.max(0, val - addOns));
                  }}
                  onBlur={() => setTotalInput(null)}
                  helperText="Change it to the price agreed with the customer"
                  sx={{ flex: '1 1 150px' }}
                  inputProps={{ min: 0, inputMode: 'numeric', 'aria-label': 'Total Amount' }}
                />
                <TextField
                  label="Discount (₹)"
                  type="number"
                  size="small"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  helperText={
                    discountValue > 0
                      ? `To pay ₹${(payable ?? 0).toLocaleString()}`
                      : 'Optional: taken off the total'
                  }
                  sx={{ flex: '1 1 150px' }}
                  inputProps={{ min: 0, max: totalPrice ?? undefined, inputMode: 'numeric', 'aria-label': 'Discount' }}
                />
                <TextField
                  label="Advance received (₹)"
                  type="number"
                  size="small"
                  value={advanceAmount}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                  helperText={
                    advanceValue > 0
                      ? `Balance ₹${Math.max(0, (payable ?? 0) - advanceValue).toLocaleString()}`
                      : 'Optional'
                  }
                  sx={{ flex: '1 1 150px' }}
                  inputProps={{ min: 0, max: payable ?? undefined }}
                />
              </Box>
              {discountValue > 0 && (
                <Typography variant="subtitle2" sx={{ mt: 1 }} data-testid="to-pay">
                  ₹{(totalPrice ?? 0).toLocaleString()} − discount ₹{discountValue.toLocaleString()} = <strong>₹{(payable ?? 0).toLocaleString()} to pay</strong>
                </Typography>
              )}
              </>
              ) : (
                <Typography variant="h6" sx={{ mt: 1.5 }}>Total: ₹{totalPrice?.toLocaleString() ?? '-'}</Typography>
              )}
            </Box>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBookingDialogOpen(false)}>Cancel</Button>
          <Button 
            onClick={handleBooking} 
            variant="contained" 
            disabled={loading}
            startIcon={loading ? <CircularProgress size={20} /> : null}
          >
            {loading ? 'Booking...' : 'Confirm Booking'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={whatsAppShare.open}
        onClose={closeWhatsAppShare}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Booking Confirmed - Share on WhatsApp</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1.5, color: 'text.secondary' }}>
            {whatsAppTarget
              ? `Open WhatsApp sends this confirmation to ${whatsAppShare.details?.customerPhone} (the booked number).`
              : 'Copy this message and send it on WhatsApp.'}
          </Typography>
          {isAdminUser && whatsAppShare.details && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 1.5, flexWrap: 'wrap' }}>
              <TextField
                label="Advance received (₹)"
                type="number"
                size="small"
                value={advanceAmount}
                onChange={(e) => setAdvanceAmount(e.target.value)}
                inputProps={{ min: 0, max: whatsAppShare.details.amount }}
                sx={{ width: 200 }}
              />
              <Typography variant="body2" data-testid="share-amounts">
                {whatsAppShare.details.discount
                  ? `Amount ₹${(whatsAppShare.details.amount + whatsAppShare.details.discount).toLocaleString()} · Discount ₹${whatsAppShare.details.discount.toLocaleString()} · To pay ₹${whatsAppShare.details.amount.toLocaleString()}`
                  : `Amount ₹${whatsAppShare.details.amount.toLocaleString()}`} ·{' '}
                <strong>
                  Balance ₹{Math.max(0, whatsAppShare.details.amount - Math.min(advanceValue, whatsAppShare.details.amount)).toLocaleString()}
                </strong>
              </Typography>
            </Box>
          )}
          <TextField
            fullWidth
            multiline
            minRows={10}
            value={whatsAppMessage}
            InputProps={{ readOnly: true }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={closeWhatsAppShare}>Close</Button>
          <Button
            variant="outlined"
            startIcon={<ContentCopy />}
            onClick={() => copyToClipboard(whatsAppMessage, 'WhatsApp message copied')}
          >
            Copy Message
          </Button>
          <Button
            variant="contained"
            onClick={() => window.open(whatsAppUrl, '_blank')}
          >
            {whatsAppTarget ? `Send to ${whatsAppShare.details?.customerPhone}` : 'Open WhatsApp'}
          </Button>
        </DialogActions>
      </Dialog>

      {upiPayment && (
        <UpiPaymentDialog
          open
          kind="booking"
          refId={upiPayment.bookingId}
          amount={upiPayment.amount}
          note={upiPayment.note}
          title="Pay to confirm your slot"
          allowPayLater
          onClose={() => {
            setUpiPayment(null);
            setWhatsAppShare((prev) => ({ ...prev, open: true }));
          }}
        />
      )}
    </Box>
  );
}
