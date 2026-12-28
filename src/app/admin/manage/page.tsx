"use client";
import { useClubOptions } from "../../hooks/useClubs";
import { useSiteSettings } from "../../hooks/useSiteSettings";
import { calculateMembershipPrice, CLASS_SPORTS, DECORATION_KEY, EVENTS_SPORT, extraFor, MEMBER_SPORTS, programFor, programMonthlyFee, programLabel, feeCategoryLabel } from "../../lib/pricing";
import { ASSIGNABLE_ROLES, isStaff, ROLE_LABELS } from "../../lib/roles";
import { ageSummary, categoryMismatch, champTypeForDob, todayIST } from "../../lib/age";
import React, { useState, useEffect, useCallback, useMemo, useRef, memo } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import {
  Container,
  Paper,
  Typography,
  Grid,
  Card,
  CardContent,
  Box,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Button,
  Chip,
  CircularProgress,
  Alert,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  TextField,
  InputAdornment,
  FormLabel,
  FormControlLabel,
  Checkbox,
  RadioGroup,
  Radio,
  IconButton,
  Tooltip,
} from "@mui/material";
import { format, startOfMonth, endOfMonth, isWithinInterval, startOfDay, endOfDay, addDays } from "date-fns";
import { BOOKING_SPORTS, defaultReceiver } from "../../lib/categories";
import { BOOKING_PAY_METHODS, isPaidBooking, payMethodValue } from "../../lib/bookingPayment";
import { slotsOverlap } from "../../lib/memberSlots";
import MemberSlotSelect from "../../components/MemberSlotSelect";
import {
  Dashboard,
  Edit,
  Delete,
  Refresh,
  CheckCircle,
  Check,
  Add,
  ArrowUpward,
  ArrowDownward,
  Search,
  FilterList,
  Block,
} from "@mui/icons-material";

// Utility function for safe date formatting
const formatSafeDate = (dateString: string | undefined | null, formatPattern: string = 'dd/MM/yyyy'): string => {
  if (!dateString) return '-';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return 'Invalid date';
  return format(date, formatPattern);
};

// Format date for <input type="date"> using local timezone (avoids UTC day shift)
// "2026-12-26" → "26 Dec 2026"
const ymdLabel = (ymd: string) => {
  const [y, m, d] = String(ymd || '').split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};

const formatDateForInput = (dateString: string | undefined | null): string => {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return '';
  return format(date, 'yyyy-MM-dd');
};

// Time slots constant to match registration page format
const TIME_SLOTS = [
  "06:00 AM - 07:00 AM",
  "07:00 AM - 08:00 AM",
  "08:00 AM - 09:00 AM",
  "09:00 AM - 10:00 AM",
  "10:00 AM - 11:00 AM",
  "11:00 AM - 12:00 PM",
  "12:00 PM - 01:00 PM",
  "01:00 PM - 02:00 PM",
  "02:00 PM - 03:00 PM",
  "03:00 PM - 04:00 PM",
  "04:00 PM - 05:00 PM",
  "05:00 PM - 06:00 PM",
  "06:00 PM - 07:00 PM",
  "07:00 PM - 08:00 PM",
  "08:00 PM - 09:00 PM",
  "09:00 PM - 10:00 PM",
];

const CRICKET_FULL_DAY_TIME_SLOTS = Array.from({ length: 48 }, (_, index) => {
  const startMinutes = index * 30;
  const endMinutes = ((index + 1) * 30) % (24 * 60);

  const to24HourLabel = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  };

  return `${to24HourLabel(startMinutes)} - ${to24HourLabel(endMinutes)}`;
});

const CRICKET_DEFAULT_SLOT = CRICKET_FULL_DAY_TIME_SLOTS[0];
// as on the booking form (and the Booking model)
const EVENT_TYPES = ["Corporate Event", "Wedding", "Birthday Party", "Conference", "Other"];

const normalizeBookedTimeSlots = (booking: Booking): string[] => {
  const rawTimeSlots = (booking as unknown as { timeSlots?: string[] | string }).timeSlots;
  const rawTimeSlot = (booking as unknown as { timeSlot?: string }).timeSlot;

  const directSlots = Array.isArray(rawTimeSlots)
    ? rawTimeSlots
    : typeof rawTimeSlots === 'string'
      ? rawTimeSlots.split(',')
      : [];

  const legacySlots = typeof rawTimeSlot === 'string'
    ? rawTimeSlot.split(',')
    : [];

  const combined = [...directSlots, ...legacySlots]
    .flatMap(slot => slot.split(','))
    .map(slot => slot.trim())
    .filter(Boolean);

  return Array.from(new Set(combined));
};

interface Booking {
  _id: string;
  userId?: string;
  sport: string;
  court?: string;
  groupRef?: string;
  date: string;
  timeSlots: string[];
  timeSlot?: string; // Single time slot for backward compatibility
  totalAmount: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  paymentStatus: string;
  bookingStatus: string;
  createdAt: string;
  receivedBy?: string;
  paymentMethod?: string;
  paidOn?: string; // the day the money came in
  // a function: what it is, what it needs, and decoration (its amount is part of totalAmount)
  eventType?: string;
  specialRequirements?: string;
  decoration?: boolean;
  decorationAmount?: number;
  discount?: number; // a discount the owner gave; totalAmount is what is paid after it
  notes?: string;
  updatedAt?: string;
  nextDayDate?: string;
  nextDayTimeSlots?: string[];
  cancellationReason?: string;
  cancellationDate?: string;
  refundAmount?: number;
  refundStatus?: string;
}

interface User {
  _id: string;
  club?: string; // missing = Sathiyan
  champId?: string;
  name: string;
  email: string;
  phone: string;
  mobile: string;
  gender?: string;
  dateOfBirth?: string; // YYYY-MM-DD
  champType?: string;
  role?: string;
  subscribed?: string;
  preferredSport: string;
  preferredTimeSlot?: string;
  selectedCourt?: string;
  subscriptionType: string;
  paymentStatus: string;
  verifiedAt?: string;
  createdAt: string;
  comments?: string;
  mode?: string;
  height?: number;
  weight?: number;
  bmi?: number;
  // Enhanced payment tracking fields
  paymentCompletedDate?: string;
  nextDueDate?: string;
  billingCycleLength?: number;
  paymentMethod?: string;
  transactionId?: string;
  overdueDays?: number;
  gracePeriodDays?: number;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  subscriptionAmount?: number;
}

interface TabPanelProps {
  children?: React.ReactNode;
  index: number;
  value: number;
}

function TabPanel(props: TabPanelProps) {
  const { children, value, index, ...other } = props;

  return (
    <div
      role="tabpanel"
      hidden={value !== index}
      id={`admin-tabpanel-${index}`}
      aria-labelledby={`admin-tab-${index}`}
      {...other}
    >
      {value === index && <Box sx={{ p: 3 }}>{children}</Box>}
    </div>
  );
}

export default function AdminDashboard() {
  const { settings: siteSettings } = useSiteSettings();
  const { data: session, status } = useSession();
  const router = useRouter();
  
  const isAdmin = session?.user?.role === "admin";
  const attendanceTabIndex = isAdmin ? 5 : 1;
  
  const [tabValue, setTabValue] = useState(0);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [alert, setAlert] = useState<{ type: 'success' | 'error' | 'info', message: string } | null>(null);

  // Sorting state for user table
  const [sortConfig, setSortConfig] = useState<{
    key: keyof User | null;
    direction: 'asc' | 'desc';
  }>({
    key: null,
    direction: 'asc',
  });
  
  // Edit User Dialog states
  const [editUserDialogOpen, setEditUserDialogOpen] = useState(false);
  // A refused save is shown inside the edit dialog (the page alert sits behind it)
  const [editUserError, setEditUserError] = useState('');
  // The payment recorded for the member being edited (latest paid period, while it runs or was
  // paid this month) and what the owner wants done with it in this save: '' = not chosen yet,
  // 'keep', 'amount' (it becomes the Subscription Amount typed here) or 'remove' (never paid).
  const [recordedFee, setRecordedFee] = useState<{ id: string; amount: number; paidOn: string | null; startDate: string; endDate: string; receivedBy: string } | null>(null);
  const [feeChoice, setFeeChoice] = useState<'' | 'keep' | 'amount' | 'remove'>('');
  // true once the owner has typed in the Subscription Amount box (the box also refills by itself)
  const [amountTyped, setAmountTyped] = useState(false);
  const recordedFeeRef = useRef<HTMLDivElement | null>(null);
  const [savingUser, setSavingUser] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  
  // Booking edit state
  const [bookingEditOpen, setBookingEditOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [editForm, setEditForm] = useState({
    customerName: '',
    sport: '',
    court: '',
    date: '',
    timeSlots: [] as string[],
    bookingStatus: '',
    paymentStatus: '',
    totalAmount: '', // kept as typed, so clearing the field never saves ₹0
    receivedBy: '',
    paymentMethod: '',
    paidOn: '',
    eventType: '',
    specialRequirements: '',
    decoration: false,
    decorationAmount: '', // as typed; part of the total
    discount: '', // as typed; already taken off the total
    discountApplied: 0, // the discount the Total Amount shown has had taken off
    notes: '',
    cancellationReason: '',
    isCancelling: false
  });
  const [editBookingError, setEditBookingError] = useState('');
  const [savingBooking, setSavingBooking] = useState(false);
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  
  // User filtering states
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const [champTypeFilter, setChampTypeFilter] = useState('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all');
  const [preferredSportFilter, setPreferredSportFilter] = useState('all');
  // Partner clubs' members are kept apart: Sathiyan's list by default, other clubs on demand
  const [clubFilter, setClubFilter] = useState('sathiyan');
  const clubOptions = useClubOptions();
  
  // Booking date filter states for alerts
  const [bookingStartDateFilter, setBookingStartDateFilter] = useState('');
  const [bookingEndDateFilter, setBookingEndDateFilter] = useState('');
  const [showBookingAlerts, setShowBookingAlerts] = useState(false);
  const [bookingDateFilter, setBookingDateFilter] = useState<'today' | 'tomorrow' | 'all'>('today');
  // Sport as on the booking page (/bookslot)
  const [bookingSportFilter, setBookingSportFilter] = useState<string>('all');

  // A link from the Money page: /admin/manage?bookingDate=2026-12-12 opens on that play date's bookings
  useEffect(() => {
    const day = new URLSearchParams(window.location.search).get('bookingDate') || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    setBookingDateFilter('all');
    setBookingStartDateFilter(day);
    setBookingEndDateFilter(day);
  }, []);

  // A link from the Money page for a member who is no longer subscribed:
  // /admin/manage?member=S26118 opens the Users tab on that member (their recorded payment is
  // changed in Users → edit). Read once, when the owner's session is there.
  const memberLinkRead = useRef(false);
  useEffect(() => {
    if (!isAdmin || memberLinkRead.current) return;
    memberLinkRead.current = true;
    const who = (new URLSearchParams(window.location.search).get('member') || '').trim().slice(0, 60);
    if (!who) return;
    setTabValue(1);
    setUserSearchTerm(who);
  }, [isAdmin]);

  // The bookings the table shows: sport, day, date range and alerts filters together
  const filteredBookings = useMemo(() => {
    const today = startOfDay(new Date());
    const tomorrow = addDays(today, 1);
    return bookings
      .filter((booking) => {
        const bookingDate = new Date(booking.date);
        if (bookingSportFilter !== 'all' && booking.sport !== bookingSportFilter) return false;
        if (bookingDateFilter === 'today' && startOfDay(bookingDate).getTime() !== today.getTime()) return false;
        if (bookingDateFilter === 'tomorrow' && startOfDay(bookingDate).getTime() !== tomorrow.getTime()) return false;
        // custom date range, inclusive on both ends
        if (bookingStartDateFilter && bookingDate < startOfDay(new Date(bookingStartDateFilter))) return false;
        if (bookingEndDateFilter && bookingDate > endOfDay(new Date(bookingEndDateFilter))) return false;
        // alerts = payments still pending or failed
        if (showBookingAlerts) return booking.paymentStatus === 'pending' || booking.paymentStatus === 'failed';
        return true;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()); // newest first
  }, [bookings, bookingSportFilter, bookingDateFilter, bookingStartDateFilter, bookingEndDateFilter, showBookingAlerts]);

  // The cards above the table follow the same filters. Money counts paid bookings that were not
  // cancelled (the same rule as the Money page); "this month" is by play date, for the chosen sport.
  const bookingStats = useMemo(() => {
    const isLive = (b: Booking) => b.bookingStatus !== 'cancelled';
    const isPaid = (b: Booking) => isLive(b) && ['completed', 'paid', 'confirmed'].includes(b.paymentStatus);
    const sum = (list: Booking[]) => list.reduce((total, b) => total + (Number(b.totalAmount) || 0), 0);
    const today = startOfDay(new Date()).getTime();
    const month = { start: startOfMonth(new Date()), end: endOfMonth(new Date()) };
    const inSport = bookings.filter((b) => bookingSportFilter === 'all' || b.sport === bookingSportFilter);
    const thisMonth = inSport.filter((b) => isWithinInterval(new Date(b.date), month));
    return {
      shown: filteredBookings.filter(isLive).length,
      today: inSport.filter((b) => isLive(b) && startOfDay(new Date(b.date)).getTime() === today).length,
      revenueShown: sum(filteredBookings.filter(isPaid)),
      monthBookings: thisMonth.filter(isLive).length,
      revenueMonth: sum(thisMonth.filter(isPaid)),
    };
  }, [bookings, filteredBookings, bookingSportFilter]);
  const bookingFilterLabel = [
    bookingSportFilter === 'all' ? 'All sports' : bookingSportFilter,
    bookingStartDateFilter || bookingEndDateFilter
      ? `${bookingStartDateFilter || '…'} to ${bookingEndDateFilter || '…'}`
      : bookingDateFilter === 'today' ? 'today' : bookingDateFilter === 'tomorrow' ? 'tomorrow' : 'all dates',
    showBookingAlerts ? 'alerts only' : '',
  ].filter(Boolean).join(' · ');
  
  // User pagination states
  const [userPage, setUserPage] = useState(0);
  const [userRowsPerPage, setUserRowsPerPage] = useState(10);
  
  const [editUserFormData, setEditUserFormData] = useState({
    champId: '',
    name: '',
    email: '',
    mobile: '',
    gender: '',
    dateOfBirth: '',
    role: 'customer',
    champType: '',
    subscribed: '',
    preferredSport: '',
    coachingProgram: '',
    preferredTimeSlot: '',
    selectedCourt: '',
    subscriptionType: '',
    paymentStatus: '',
    comments: '',
    mode: '',
    height: '',
    weight: '',
    bmi: '',
    // Enhanced payment fields
    billingCycleLength: 1,
    subscriptionAmount: 0,
    paymentMethod: '',
    transactionId: '',
    gracePeriodDays: 5,
    nextDueDate: ''
  });

  // ChampID validation states
  const [champIdValidation, setChampIdValidation] = useState<{
    isChecking: boolean;
    isValid: boolean | null;
    message: string;
  }>({
    isChecking: false,
    isValid: null,
    message: ''
  });

  // Slot details dialog state
  const [slotDetailsDialog, setSlotDetailsDialog] = useState<{
    open: boolean;
    courtId: string;
    timeSlot: string;
    registeredUsers: User[];
    hourlyBookings: Booking[];
  }>({
    open: false,
    courtId: '',
    timeSlot: '',
    registeredUsers: [],
    hourlyBookings: []
  });

  // Delete User Dialog states
  const [deleteUserDialogOpen, setDeleteUserDialogOpen] = useState(false);

  // Authentication check
  useEffect(() => {
    if (status === "loading") return;
    
    if (!session) {
      router.push("/auth/login?callbackUrl=/admin");
      return;
    }
    
    // Admins and coaches (coaches see bookings only, without amounts)
    if (!isStaff(session.user?.role)) {
      router.push("/");
      return;
    }
  }, [session, status, router]);

  // Sorting functions for user table
  const handleSort = (key: keyof User) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  // Optimized filtering and sorting with useMemo
  const filteredUsers = React.useMemo(() => {
    // First, filter the users
    let filtered = users.filter(user => {
      const matchesSearch = userSearchTerm === '' || 
        user.name?.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
        user.email?.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
        user.champId?.toLowerCase().includes(userSearchTerm.toLowerCase()) ||
        user.mobile?.includes(userSearchTerm) ||
        user.phone?.includes(userSearchTerm);
        
      const matchesChampType = champTypeFilter === 'all' || user.champType === champTypeFilter;
      const matchesPaymentStatus = paymentStatusFilter === 'all' || user.paymentStatus === paymentStatusFilter;
      const matchesSport = preferredSportFilter === 'all' || 
        user.preferredSport === preferredSportFilter ||
        (preferredSportFilter === 'Other' && !user.preferredSport) ||
        (preferredSportFilter === 'Other' && user.preferredSport && 
         !MEMBER_SPORTS.includes(user.preferredSport));
      
      const matchesClub = clubFilter === 'all' || (user.club || 'sathiyan') === clubFilter;

      return matchesSearch && matchesChampType && matchesPaymentStatus && matchesSport && matchesClub;
    });

    // Then, sort the filtered users
    if (sortConfig.key) {
      filtered = [...filtered].sort((a, b) => {
        const aValue = a[sortConfig.key!];
        const bValue = b[sortConfig.key!];

        // Handle null/undefined values
        if (aValue === null || aValue === undefined) return 1;
        if (bValue === null || bValue === undefined) return -1;

        // Convert to string for comparison
        const aStr = String(aValue).toLowerCase();
        const bStr = String(bValue).toLowerCase();

        if (aStr < bStr) {
          return sortConfig.direction === 'asc' ? -1 : 1;
        }
        if (aStr > bStr) {
          return sortConfig.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }

    return filtered;
  }, [users, userSearchTerm, champTypeFilter, paymentStatusFilter, preferredSportFilter, clubFilter, sortConfig]);
  
  // Apply pagination to filtered users with useMemo
  const paginatedUsers = React.useMemo(() => {
    return filteredUsers.slice(
      userPage * userRowsPerPage,
      userPage * userRowsPerPage + userRowsPerPage
    );
  }, [filteredUsers, userPage, userRowsPerPage]);

  // Sortable header component
  const SortableHeader = ({ column, children }: { column: keyof User; children: React.ReactNode }) => (
    <TableCell 
      onClick={() => handleSort(column)}
      sx={{ 
        cursor: 'pointer', 
        userSelect: 'none',
        '&:hover': { backgroundColor: 'action.hover' }
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {children}
        {sortConfig.key === column && (
          sortConfig.direction === 'asc' ? <ArrowUpward fontSize="small" /> : <ArrowDownward fontSize="small" />
        )}
      </Box>
    </TableCell>
  );

  // Optimized fetch data function with useCallback
  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    
    try {
      // Fetch bookings and users concurrently for better performance with timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout
      
      const [bookingsRes, usersRes] = await Promise.all([
        fetch('/api/admin/bookings?limit=1000', { signal: controller.signal }),
        // Members are the owner's screen; a coach only loads bookings
        isAdmin ? fetch('/api/admin/users?limit=1000', { signal: controller.signal }) : Promise.resolve(null)
      ]);
      
      clearTimeout(timeoutId);

      const bookingsData = await bookingsRes.json();
      const usersData = usersRes ? await usersRes.json() : { success: true, users: [] };

      if (bookingsData.success) {
        // Sort bookings by date in chronological order (oldest first)
        const sortedBookings = [...bookingsData.bookings].sort((a, b) => {
          const dateA = new Date(a.date).getTime();
          const dateB = new Date(b.date).getTime();
          return dateA - dateB; // Ascending order (oldest first)
        });
        setBookings(sortedBookings);
      }

      if (usersData.success) {
        setUsers(usersData.users);
      }

    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch data');
      console.error('Dashboard fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isStaff(session?.user?.role)) {
      fetchData();
    }
  }, [session]);

  // Reset user page when filters change to avoid pagination errors
  useEffect(() => {
    setUserPage(0);
  }, [userSearchTerm, champTypeFilter, paymentStatusFilter, preferredSportFilter, clubFilter]);

  // Auto-calculate subscription amount based on time-based pricing
  useEffect(() => {
    if (editUserFormData.champType && editUserFormData.subscriptionType && editUserFormData.gender) {
      // Base plan price from Admin → Settings (flexible surcharge not applied here, as before)
      const calculatedAmount = calculateMembershipPrice(siteSettings, {
        champType: editUserFormData.champType,
        subscriptionType: editUserFormData.subscriptionType,
        gender: editUserFormData.gender,
        preferredTimeSlot: editUserFormData.preferredTimeSlot,
        preferredSport: editUserFormData.preferredSport,
        coachingProgram: editUserFormData.coachingProgram,
      });
      
      setEditUserFormData(prev => ({
        ...prev,
        subscriptionAmount: calculatedAmount
      }));
    }
  }, [editUserFormData.champType, editUserFormData.subscriptionType, editUserFormData.gender, editUserFormData.preferredTimeSlot, editUserFormData.preferredSport, editUserFormData.coachingProgram]);

  const handleEditUser = (user: User) => {
    console.log('Opening edit dialog for user:', user);
    console.log('Available TIME_SLOTS:', TIME_SLOTS);
    
    setSelectedUser(user);
    setEditUserFormData({
      champId: user.champId || '',
      name: user.name || '',
      email: user.email || '',
      mobile: user.phone || user.mobile || '',
      gender: user.gender || '',
      dateOfBirth: user.dateOfBirth || '',
      role: user.role || 'customer',
      champType: user.champType || 'adult', // Default to adult for existing users
      subscribed: user.subscribed || 'no', // Default to no for existing users
      preferredSport: user.preferredSport || '',
      coachingProgram: (user as any).coachingProgram || '',
      preferredTimeSlot: user.preferredTimeSlot || '',
      selectedCourt: user.selectedCourt || '',
      subscriptionType: user.subscriptionType || '',
      paymentStatus: user.paymentStatus || 'pending',
      comments: user.comments || '',
      mode: user.mode || '',
      height: user.height ? user.height.toString() : '',
      weight: user.weight ? user.weight.toString() : '',
      bmi: user.bmi ? user.bmi.toString() : '',
      // Enhanced payment fields
      billingCycleLength: user.billingCycleLength || 1,
      subscriptionAmount: user.subscriptionAmount || 0,
      paymentMethod: user.paymentMethod || '',
      transactionId: user.transactionId || '',
      gracePeriodDays: user.gracePeriodDays || 5,
      nextDueDate: user.nextDueDate || ''
    });
    
    // Reset ChampID validation to valid if user already has a ChampID
    if (user.champId) {
      setChampIdValidation({ 
        isChecking: false, 
        isValid: true, 
        message: 'Current ChampID' 
      });
    } else {
      setChampIdValidation({ 
        isChecking: false, 
        isValid: null, 
        message: '' 
      });
    }
    
    setEditUserError('');
    setEditUserDialogOpen(true);

    // the owner sees the payment recorded for this member, so an edit can change or remove it
    setRecordedFee(null);
    setFeeChoice('');
    setAmountTyped(false);
    if (isAdmin) {
      fetch(`/api/admin/users/${user._id}`)
        .then((res) => res.json())
        .then((data) => {
          if (data?.success && String(data.user?._id) === String(user._id)) setRecordedFee(data.recordedFee || null);
        })
        .catch(() => {});
    }
  };

  // What can be asked about the recorded payment in this edit, and whether it must be answered
  const feeQuestion = (() => {
    if (!isAdmin || !recordedFee || !selectedUser) return { offerAmount: false, offerRemove: false, needed: false, choice: '' as const, amount: 0 };
    const yes = (v: unknown) => String(v || '').toLowerCase() === 'yes';
    const amount = Math.max(0, Number(editUserFormData.subscriptionAmount) || 0);
    const unsubscribed = !yes(editUserFormData.subscribed);
    const notPaid = ['pending', 'failed'].includes(editUserFormData.paymentStatus);
    const amountChanged = amountTyped && amount !== recordedFee.amount;
    const offerAmount = amountChanged && amount > 0;
    const offerRemove = unsubscribed || notPaid || (amountChanged && amount === 0);
    // it has to be answered when this edit itself says "not subscribed", "not paid" or a new amount
    const needed =
      amountChanged ||
      (unsubscribed && yes(selectedUser.subscribed)) ||
      (notPaid && selectedUser.paymentStatus === 'completed');
    const choice = feeChoice === 'keep' || (feeChoice === 'amount' && offerAmount) || (feeChoice === 'remove' && offerRemove) ? feeChoice : ('' as const);
    return { offerAmount, offerRemove, needed, choice, amount };
  })();

    const handleUserUpdate = async () => {
    if (!selectedUser || savingUser) return;
    setEditUserError('');
    setSavingUser(true);

    console.log('Starting user update...');
    console.log('Edit user form data:', editUserFormData);
    console.log('ChampID validation:', champIdValidation);

    try {
      // Validate ChampID is required
      if (!editUserFormData.champId || editUserFormData.champId.trim() === '') {
        console.log('ChampID is required');
        setAlert({ 
          type: "error", 
          message: "ChampID is required for all users" 
        });
        setEditUserError("ChampID is required for all users");
        setTimeout(() => setAlert(null), 5000);
        return;
      }

      // Validate ChampID if changed
      if (editUserFormData.champId !== (selectedUser.champId || '') && 
          champIdValidation.isValid !== true) {
        console.log('ChampID validation failed');
        setAlert({ 
          type: "error", 
          message: "Please provide a valid and available ChampID before saving" 
        });
        setEditUserError("Please provide a valid and available ChampID before saving");
        setTimeout(() => setAlert(null), 5000);
        return;
      }

      // The owner says what happens to the payment recorded for this member before it is saved
      if (feeQuestion.needed && !feeQuestion.choice && recordedFee) {
        setEditUserError(`Choose what should happen to the ₹${recordedFee.amount.toLocaleString('en-IN')} payment recorded for this member (under Subscription Amount).`);
        recordedFeeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      // A badminton court takes up to 9 members per slot (members paid up for this month);
      // ask before moving someone onto a full court
      if (editUserFormData.preferredSport === 'Shuttle Badminton' && 
          editUserFormData.preferredTimeSlot && 
          editUserFormData.selectedCourt &&
          (editUserFormData.selectedCourt !== selectedUser.selectedCourt || editUserFormData.preferredTimeSlot !== selectedUser.preferredTimeSlot)) {
        
        console.log('Checking court availability for badminton user...');
        
        const availabilityResponse = await fetch('/api/check-court-availability', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            timeSlot: editUserFormData.preferredTimeSlot,
            requestedCourt: editUserFormData.selectedCourt,
            sport: 'Shuttle Badminton',
            excludeUserId: selectedUser._id // Exclude current user from count
          }),
        });

        const availabilityData = await availabilityResponse.json();
        console.log('Court availability check result:', availabilityData);

        if (availabilityData.requestedFull && !confirm(`${availabilityData.message}\n\nAssign court ${editUserFormData.selectedCourt} anyway?`)) {
          return;
        }
      }

      // Check for subscription creation when setting subscribed to Yes
      if (editUserFormData.subscribed === 'Yes' && selectedUser.subscribed !== 'Yes') {
        console.log('🔔 User subscription status changing to Yes - this should trigger subscription entry creation');
        console.log('🔍 Subscription details:', {
          subscriptionType: editUserFormData.subscriptionType,
          paymentStatus: editUserFormData.paymentStatus,
          champType: editUserFormData.champType,
          amount: editUserFormData.subscriptionAmount
        });
      }

      const response = await fetch(`/api/admin/users/${selectedUser._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          champId: editUserFormData.champId || undefined, // Only include if not empty
          name: editUserFormData.name,
          email: editUserFormData.email,
          mobile: editUserFormData.mobile,
          phone: editUserFormData.mobile,
          gender: editUserFormData.gender,
          dateOfBirth: editUserFormData.dateOfBirth || '',
          role: editUserFormData.role,
          champType: editUserFormData.champType,
          subscribed: editUserFormData.subscribed,
          preferredSport: editUserFormData.preferredSport,
          coachingProgram: programFor(siteSettings, editUserFormData).key,
          preferredTimeSlot: editUserFormData.preferredTimeSlot,
          selectedCourt: editUserFormData.selectedCourt,
          subscriptionType: editUserFormData.subscriptionType,
          paymentStatus: editUserFormData.paymentStatus,
          // The owner's note on the member ('' clears it) and fixed / flexible timing
          comments: editUserFormData.comments,
          ...((editUserFormData.mode === 'fixed' || editUserFormData.mode === 'flexible') && { mode: editUserFormData.mode }),
          height: editUserFormData.height ? parseFloat(editUserFormData.height) : undefined,
          weight: editUserFormData.weight ? parseFloat(editUserFormData.weight) : undefined,
          bmi: editUserFormData.bmi ? parseFloat(editUserFormData.bmi) : undefined,
          // Enhanced payment fields
          billingCycleLength: editUserFormData.billingCycleLength,
          subscriptionAmount: editUserFormData.subscriptionAmount,
          // Only include paymentMethod if it has a value and is not empty string
          ...(editUserFormData.paymentMethod && editUserFormData.paymentMethod !== '' && { paymentMethod: editUserFormData.paymentMethod }),
          // Only include transactionId if it has a value and is not empty string
          ...(editUserFormData.transactionId && editUserFormData.transactionId !== '' && { transactionId: editUserFormData.transactionId }),
          gracePeriodDays: editUserFormData.gracePeriodDays,
          // Include nextDueDate if provided
          ...(editUserFormData.nextDueDate && editUserFormData.nextDueDate !== '' && { nextDueDate: editUserFormData.nextDueDate }),
          // the recorded payment: changed to the amount above, or removed because it was never paid
          ...(recordedFee && (feeQuestion.choice === 'amount' || feeQuestion.choice === 'remove') && {
            recordedFee: { id: recordedFee.id, action: feeQuestion.choice },
          }),
        }),
      });

      console.log('Update response status:', response.status);
      const data = await response.json();
      console.log('Update response data:', data);

      if (data.success) {
        console.log('✅ User update successful');
        
        // Check if subscription was created
        if (data.subscriptionCreated) {
          console.log('🎉 Subscription entry was created for user. Staying on user page.');
          setAlert({ 
            type: 'success', 
            message: 'User updated and subscription created!' 
          });
          // Refresh the users list from server to get the latest data
          await fetchData();
          setEditUserDialogOpen(false);
          setSelectedUser(null);
          return;
        }
        // Refresh the users list from server to get the latest data
        await fetchData();
        setAlert({ 
          type: 'success', 
          message: data.recordedFee === 'removed'
            ? `User updated. The ₹${(recordedFee?.amount || 0).toLocaleString('en-IN')} payment was removed, so Money no longer counts it.`
            : data.recordedFee === 'changed'
              ? `User updated. The recorded payment is now ₹${feeQuestion.amount.toLocaleString('en-IN')}, in Money too.`
              : 'User updated successfully!' 
        });
        setEditUserDialogOpen(false);
        setSelectedUser(null);
      } else {
        throw new Error(data.message || 'Failed to update user');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update user';
      setAlert({ type: 'error', message });
      setEditUserError(message);
    } finally {
      setSavingUser(false);
    }
    
    setTimeout(() => setAlert(null), 3000);
  };

  const handleDeleteUser = (user: User) => {
    setSelectedUser(user);
    setDeleteUserDialogOpen(true);
  };

  const confirmDeleteUser = async () => {
    if (!selectedUser) return;

    try {
      const response = await fetch(`/api/admin/users/${selectedUser._id}`, {
        method: 'DELETE',
      });

      const data = await response.json();

      if (data.success) {
        setUsers(prev => prev.filter(u => u._id !== selectedUser._id));
        setAlert({ type: 'success', message: 'User deleted successfully!' });
        setDeleteUserDialogOpen(false);
        setSelectedUser(null);
      } else {
        throw new Error(data.message || 'Failed to delete user');
      }
    } catch (err) {
      setAlert({ 
        type: 'error', 
        message: err instanceof Error ? err.message : 'Failed to delete user' 
      });
    }

    setTimeout(() => setAlert(null), 3000);
  };

  // Handle slot click to show booking details
  const handleSlotClick = (courtId: string, timeSlot: string) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Start of day
    
    // Get registered users ONLY if they have PAID and ACTIVE subscription for current month
    const registeredUsers = users.filter(user => 
      user.selectedCourt === courtId && 
      slotsOverlap(user.preferredTimeSlot, timeSlot) &&
      user.preferredSport === 'Shuttle Badminton' &&
      user.paymentStatus === 'completed' && // Must have paid
      user.subscriptionStartDate && // Must have subscription
      user.subscriptionEndDate &&
      user.nextDueDate &&
      new Date(user.nextDueDate) > today && // Subscription must be active (not overdue)
      new Date(user.subscriptionStartDate) <= today && // Subscription must have started
      new Date(user.subscriptionEndDate) >= today // Subscription must not have ended
    );

    // Get hourly bookings for this slot and court for today
    const todayString = today.toDateString();
    const hourlyBookings = bookings.filter(booking => 
      booking.court === courtId &&
      booking.sport === 'Shuttle Badminton' &&
      new Date(booking.date).toDateString() === todayString &&
      booking.timeSlots.some(bookingSlot => {
        // Normalize time slot format for comparison
        const normalizeSlot = (s: string) => s.replace(/\s+/g, ' ').trim();
        return normalizeSlot(bookingSlot) === normalizeSlot(timeSlot);
      }) &&
      ['confirmed', 'pending'].includes(booking.bookingStatus) &&
      booking.paymentStatus !== 'expired'
    );

    setSlotDetailsDialog({
      open: true,
      courtId,
      timeSlot,
      registeredUsers,
      hourlyBookings
    });
  };

  // ChampID validation function
  const validateChampId = async (champId: string, currentUserId?: string) => {
    if (!champId) {
      setChampIdValidation({ isChecking: false, isValid: null, message: '' });
      return;
    }

    // Validate ChampID pattern (S + 5 digits starting from 25911)
    const champIdPattern = /^S\d{5,}$/;
    if (!champIdPattern.test(champId)) {
      setChampIdValidation({ 
        isChecking: false, 
        isValid: false, 
        message: 'ChampID must be in format S##### (e.g., S25911)' 
      });
      return;
    }

    const numberPart = parseInt(champId.substring(1));
    if (numberPart < 25911) {
      setChampIdValidation({ 
        isChecking: false, 
        isValid: false, 
        message: 'ChampID number must be 25911 or higher' 
      });
      return;
    }

    setChampIdValidation({ isChecking: true, isValid: null, message: 'Checking availability...' });

    try {
      const response = await fetch(`/api/admin/check-champid?champId=${encodeURIComponent(champId)}&currentUserId=${currentUserId || ''}`);
      const data = await response.json();

      if (response.ok) {
        setChampIdValidation({
          isChecking: false,
          isValid: data.available,
          message: data.available ? 'ChampID is available' : 'ChampID is already taken'
        });
      } else {
        throw new Error(data.message || 'Failed to check ChampID availability');
      }
    } catch (error) {
      console.error('Error validating ChampID:', error);
      setChampIdValidation({
        isChecking: false,
        isValid: false,
        message: 'Error checking ChampID availability'
      });
    }
  };


  const handleMarkComplete = async (bookingId: string) => {
    try {
      const response = await fetch(`/api/admin/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingStatus: 'completed',
          paymentStatus: 'paid',
          updatedAt: new Date().toISOString()
        })
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setAlert({ type: "success", message: "Booking marked as complete" });
        fetchData(); // Refresh the data
      } else {
        throw new Error(data.message || 'Failed to mark booking complete');
      }
    } catch (error) {
      console.error('Error marking booking complete:', error);
      setAlert({ 
        type: "error", 
        message: error instanceof Error ? error.message : 'Failed to mark booking complete' 
      });
    }
    setTimeout(() => setAlert(null), 3000);
  };

  // Booking management handlers
  const handleEditBooking = (booking: Booking) => {
    const isCricket = booking.sport === 'Cricket';
    const bookedTimeSlots = normalizeBookedTimeSlots(booking);
    const normalizedTimeSlots = bookedTimeSlots.length > 0
      ? bookedTimeSlots
      : (isCricket ? [CRICKET_DEFAULT_SLOT] : []);

    setEditingBooking(booking);
    setEditForm({
      customerName: booking.customerName || '',
      sport: booking.sport || '',
      court: booking.sport === 'Shuttle Badminton' ? (booking.court || '') : '',
      date: formatDateForInput(booking.date),
      timeSlots: normalizedTimeSlots,
      bookingStatus: booking.bookingStatus || '',
      paymentStatus: booking.paymentStatus === 'completed' ? 'paid' : (booking.paymentStatus || ''),
      totalAmount: String(booking.totalAmount ?? ''),
      receivedBy: booking.receivedBy || '',
      paymentMethod: payMethodValue(booking.paymentMethod),
      // a booking paid before the money date was kept counts on its play date
      paidOn: isPaidBooking(booking.paymentStatus) ? formatDateForInput(booking.paidOn || booking.date) : '',
      eventType: booking.eventType || '',
      specialRequirements: booking.specialRequirements || '',
      decoration: Boolean(booking.decoration),
      decorationAmount: booking.decoration && booking.decorationAmount ? String(booking.decorationAmount) : '',
      discount: booking.discount ? String(booking.discount) : '',
      discountApplied: Math.max(0, Number(booking.discount) || 0),
      notes: booking.notes || '',
      cancellationReason: '',
      isCancelling: false
    });
    setEditBookingError('');
    setBookingEditOpen(true);
  };

  // Marking a booking paid in the dialog: the money came in today, to whoever is signed in — both can be changed
  const setEditPaymentStatus = (paymentStatus: string) => {
    setEditForm(prev => ({
      ...prev,
      paymentStatus,
      ...(isPaidBooking(paymentStatus) && {
        paidOn: prev.paidOn || todayIST(),
        receivedBy: prev.receivedBy || defaultReceiver(session?.user?.name, siteSettings.expenses.people, siteSettings.expenses.defaultReceiver),
      }),
    }));
  };

  // Decoration is part of the total: ticking it, unticking it or changing its amount moves the
  // Total Amount by the same rupees (the total can still be typed over afterwards).
  const moveTotal = (total: string, by: number) => {
    const n = Number(total);
    return total.trim() !== '' && Number.isFinite(n) && by !== 0 ? String(Math.max(0, n + by)) : total;
  };
  const setEditDecoration = (on: boolean) => {
    setEditBookingError('');
    setEditForm(prev => {
      const preset = extraFor(siteSettings, DECORATION_KEY, EVENTS_SPORT)?.price || 0;
      const decorationAmount = on && prev.decorationAmount.trim() === '' && preset > 0 ? String(preset) : prev.decorationAmount;
      const amount = Math.max(0, Number(decorationAmount) || 0);
      return { ...prev, decoration: on, decorationAmount, totalAmount: moveTotal(prev.totalAmount, on ? amount : -amount) };
    });
  };
  const setEditDecorationAmount = (value: string) => {
    setEditBookingError('');
    setEditForm(prev => {
      const before = Math.max(0, Number(prev.decorationAmount) || 0);
      const after = Math.max(0, Number(value) || 0);
      return { ...prev, decorationAmount: value, totalAmount: moveTotal(prev.totalAmount, after - before) };
    });
  };

  // A discount comes off the total: typing one lowers the Total Amount by the same rupees, and
  // taking it away puts them back. It can never be more than the amount it is taken from.
  const setEditDiscount = (value: string) => {
    setEditBookingError('');
    setEditForm(prev => {
      const total = Number(prev.totalAmount);
      if (prev.totalAmount.trim() === '' || !Number.isFinite(total)) return { ...prev, discount: value };
      const full = Math.max(0, total) + prev.discountApplied;
      const applied = Math.min(full, Math.max(0, Math.round(Number(value) || 0)));
      return { ...prev, discount: value, discountApplied: applied, totalAmount: String(full - applied) };
    });
  };

  const handleSaveBooking = async () => {
    if (!editingBooking || savingBooking) return;
    setEditBookingError('');

    const isEvent = (editForm.sport || editingBooking.sport) === EVENTS_SPORT;
    if (isAdmin) {
      const amount = Number(editForm.totalAmount);
      if (editForm.totalAmount.trim() === '' || !Number.isFinite(amount) || amount < 0) {
        setEditBookingError('Enter the amount as a number, 0 or more');
        return;
      }
      const decoration = Number(editForm.decorationAmount);
      if (isEvent && editForm.decoration && editForm.decorationAmount.trim() !== '' && (!Number.isFinite(decoration) || decoration < 0)) {
        setEditBookingError('Enter the decoration amount as a number, 0 or more');
        return;
      }
      const discount = Number(editForm.discount);
      if (editForm.discount.trim() !== '' && (!Number.isFinite(discount) || discount < 0)) {
        setEditBookingError('Enter the discount as a number, 0 or more');
        return;
      }
      if (editForm.discount.trim() !== '' && Math.round(discount) > editForm.discountApplied) {
        setEditBookingError(`The discount can't be more than the amount (₹${(amount + editForm.discountApplied).toLocaleString('en-IN')})`);
        return;
      }
    }

    setSavingBooking(true);
    try {
      const normalizedSport = editForm.sport || editingBooking.sport;
      // Only what the dialog shows is sent. An empty choice ("Not set", "Not recorded") is sent
      // as '' and means exactly that — the server never fails a save over it.
      const updateData = {
        customerName: editForm.customerName,
        sport: normalizedSport,
        ...(normalizedSport === 'Shuttle Badminton' && editForm.court && { court: editForm.court }),
        date: editForm.date,
        timeSlots: editForm.timeSlots,
        bookingStatus: editForm.bookingStatus || editingBooking.bookingStatus || 'confirmed',
        notes: editForm.notes,
        ...(isEvent && { eventType: editForm.eventType, specialRequirements: editForm.specialRequirements }),
        ...(editForm.bookingStatus === 'cancelled' && editForm.cancellationReason.trim() && { cancellationReason: editForm.cancellationReason }),
        ...(isAdmin && isEvent && {
          decoration: editForm.decoration,
          ...(editForm.decoration && editForm.decorationAmount.trim() !== '' && { decorationAmount: Number(editForm.decorationAmount) }),
        }),
        ...(isAdmin && {
          totalAmount: Number(editForm.totalAmount),
          // the Total Amount above is what is paid after this discount (0 = none)
          discount: editForm.discount.trim() === '' ? 0 : Math.round(Number(editForm.discount)),
          paymentStatus: editForm.paymentStatus || editingBooking.paymentStatus || 'pending',
          paymentMethod: editForm.paymentMethod,
          receivedBy: editForm.receivedBy,
          paidOn: editForm.paidOn,
        }),
      };

      const response = await fetch(`/api/admin/bookings/${editingBooking._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData)
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.success) {
        setAlert({ type: "success", message: "Booking updated successfully" });
        setBookingEditOpen(false);
        setEditingBooking(null);
        fetchData(); // Refresh the data
        setTimeout(() => setAlert(null), 3000);
      } else {
        throw new Error(data.message || data.error || 'The booking could not be saved. Please try again.');
      }
    } catch (error) {
      console.error('Error saving booking:', error);
      // shown inside the dialog: the page alert sits behind it
      setEditBookingError(error instanceof Error ? error.message : 'The booking could not be saved. Please try again.');
    } finally {
      setSavingBooking(false);
    }
  };

  const handleCancelBooking = async (bookingId: string, currentStatus: string) => {
    // If already cancelled, just show a message
    if (currentStatus === 'cancelled') {
      setAlert({ type: "info", message: "This booking is already cancelled" });
      return;
    }

    if (!confirm('Are you sure you want to cancel this booking? This action can be undone by editing.')) return;
    
    try {
      const response = await fetch(`/api/admin/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingStatus: 'cancelled',
          paymentStatus: 'refunded',
          cancellationDate: new Date().toISOString(),
          cancellationReason: 'Cancelled by admin',
          updatedAt: new Date().toISOString()
        })
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setAlert({ type: "success", message: "Booking cancelled successfully (record saved)" });
        fetchData(); // Refresh the data
      } else {
        throw new Error(data.message || 'Failed to cancel booking');
      }
    } catch (error) {
      console.error('Error cancelling booking:', error);
      setAlert({ type: "error", message: `Failed to cancel booking: ${error instanceof Error ? error.message : 'Unknown error'}` });
    }
  };

  const handleDeleteBooking = async (bookingId: string) => {
    if (!confirm('Are you sure you want to delete this booking?')) return;
    
    try {
      const response = await fetch(`/api/admin/bookings/${bookingId}`, {
        method: 'DELETE',
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setAlert({ type: "success", message: "Booking deleted successfully" });
        fetchData(); // Refresh the data
      } else {
        throw new Error(data.message || 'Failed to delete booking');
      }
    } catch (error) {
      console.error('Error deleting booking:', error);
      setAlert({ type: "error", message: `Failed to delete booking: ${error instanceof Error ? error.message : 'Unknown error'}` });
    }
  };

  const handleVerifyBooking = async (bookingId: string) => {
    try {
      const response = await fetch(`/api/admin/bookings/${bookingId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          bookingStatus: 'confirmed',
          paymentStatus: 'paid' // Auto-complete payment when admin verifies
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setAlert({ type: "success", message: "✅ Booking verified & payment auto-completed" });
        fetchData(); // Refresh the data including stats
      } else {
        throw new Error(data.message || 'Failed to verify booking');
      }
    } catch (error) {
      console.error('Error verifying booking:', error);
      setAlert({ type: "error", message: `Failed to verify booking: ${error instanceof Error ? error.message : 'Unknown error'}` });
    }
  };

  const handleTabChange = (event: React.SyntheticEvent, newValue: number) => {
    setTabValue(newValue);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'completed':
      case 'paid':
      case 'verified':
        return 'success';
      case 'pending':
        return 'warning';
      case 'registered':
        return 'info';
      case 'overdue':
        return 'error';
      case 'failed':
      case 'rejected':
      case 'suspended':
        return 'error';
      default:
        return 'default';
    }
  };

  // Helper function to sort time slots chronologically by date first, then time
  // Same-day slots (05:00-23:59) first, then next-day early slots (00:00-04:59)
  const sortTimeSlots = (slots: string[]): string[] => {
    return [...slots].sort((a, b) => {
      const getTimeInMinutes = (slot: string): number => {
        const startTime = slot.split(' - ')[0]; // Get "HH:MM"
        const [hours, minutes] = startTime.split(':').map(Number);
        return hours * 60 + minutes;
      };
      
      const aMinutes = getTimeInMinutes(a);
      const bMinutes = getTimeInMinutes(b);
      
      // Separate same-day (05:00-23:59 = 300-1439 minutes) from next-day (00:00-04:59 = 0-299 minutes)
      const aIsSameDay = aMinutes >= 300; // 5:00 AM onwards
      const bIsSameDay = bMinutes >= 300;
      
      // If one is same-day and the other is next-day, same-day comes first
      if (aIsSameDay !== bIsSameDay) {
        return aIsSameDay ? -1 : 1;
      }
      
      // Both same-day or both next-day, sort by time
      return aMinutes - bMinutes;
    });
  };

  // Enhanced function to get payment status display with overdue highlighting
  const getPaymentStatusChip = (user: User) => {
    const status = user.paymentStatus || 'pending';
    const isOverdue = status === 'overdue' || (user.overdueDays && user.overdueDays > 0);
    
    return (
      <Chip 
        label={
          isOverdue 
            ? `Overdue (${user.overdueDays || 0} days)` 
            : status.charAt(0).toUpperCase() + status.slice(1)
        }
        color={getStatusColor(status) as any}
        size="small"
        sx={isOverdue ? { 
          backgroundColor: '#ffebee', 
          color: '#c62828',
          fontWeight: 'bold',
          animation: 'pulse 2s infinite',
          '@keyframes pulse': {
            '0%': {
              transform: 'scale(1)',
            },
            '50%': {
              transform: 'scale(1.05)',
            },
            '100%': {
              transform: 'scale(1)',
            },
          }
        } : {}}
      />
    );
  };

  const bookingSlotOptions = Array.from(new Set([...editForm.timeSlots, ...CRICKET_FULL_DAY_TIME_SLOTS]));

  // Function to format and display due dates
  const formatDueDate = (dueDateStr: string | undefined) => {
    if (!dueDateStr) return 'Not Set';
    
    const dueDate = new Date(dueDateStr);
    const today = new Date();
    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    const formatted = format(dueDate, 'MMM dd, yyyy');
    
    if (diffDays < 0) {
      return `${formatted} (${Math.abs(diffDays)} days overdue)`;
    } else if (diffDays <= 7) {
      return `${formatted} (${diffDays} days left)`;
    }
    
    return formatted;
  };

  if (loading) {
    return (
      <Container maxWidth="lg" sx={{ py: 4, mt: 8, textAlign: 'center' }}>
        <CircularProgress size={60} />
        <Typography sx={{ mt: 2 }}>Loading dashboard data...</Typography>
      </Container>
    );
  }

  if (error) {
    return (
      <Container maxWidth="lg" sx={{ py: 4, mt: 8 }}>
        <Alert severity="error" action={
          <Button color="inherit" onClick={fetchData}>
            Retry
          </Button>
        }>
          {error}
        </Alert>
      </Container>
    );
  }

  if (!session || (session.user?.role !== "admin" && session.user?.role !== "coach")) {
    return null;
  }

  return (
    <Container maxWidth="lg" sx={{ py: { xs: 2, md: 4 } }}>
      {/* Alert Display */}
      {alert && (
        <Alert 
          severity={alert.type} 
          sx={{ mb: 3 }}
          onClose={() => setAlert(null)}
        >
          {alert.message}
        </Alert>
      )}

      <Typography variant="h5" fontWeight={800} sx={{ mb: 2 }}>{isAdmin ? "Bookings & members" : "Bookings"}</Typography>

      {/* Stats Cards */}
      <Grid container spacing={1.5} sx={{ mb: 3 }}>
        {[
          { title: "Bookings shown", value: bookingStats.shown, sub: bookingFilterLabel, color: "primary.main" },
          { title: "Today's bookings", value: bookingStats.today, sub: bookingSportFilter === 'all' ? 'All sports' : bookingSportFilter, color: "success.main" },
          // Revenue is the owner's view only
          ...(isAdmin ? [
            { title: "Revenue of bookings shown", value: `₹${Math.round(bookingStats.revenueShown).toLocaleString('en-IN')}`, sub: "paid, not cancelled", color: "warning.main" },
            { title: `${format(new Date(), 'MMMM')} revenue`, value: `₹${Math.round(bookingStats.revenueMonth).toLocaleString('en-IN')}`, sub: `${bookingStats.monthBookings} booking${bookingStats.monthBookings === 1 ? '' : 's'} this month · ${bookingSportFilter === 'all' ? 'all sports' : bookingSportFilter}`, color: "info.main" },
          ] : []),
        ].map((stat, index) => (
          <Grid item xs={6} md={3} key={index}>
            <Card variant="outlined" sx={{ height: "100%", display: "flex", flexDirection: "column" }} data-testid={`booking-stat-${index}`}>
              <CardContent sx={{ flex: 1, p: { xs: 1.5, sm: 2 } }}>
                <Typography variant="caption" color="textSecondary">
                  {stat.title}
                </Typography>
                <Typography sx={{ color: stat.color, fontWeight: "bold", fontSize: { xs: "1.3rem", sm: "1.8rem" } }}>
                  {stat.value}
                </Typography>
                <Typography variant="caption" color="textSecondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                  {stat.sub}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      {/* Tabs */}
      <Paper sx={{ width: "100%" }}>
        <Tabs 
          value={tabValue} 
          onChange={handleTabChange} 
          sx={{ 
            borderBottom: 1, 
            borderColor: "divider",
            '& .MuiTabs-flexContainer': {
              flexWrap: { xs: 'wrap', sm: 'nowrap' }
            },
            '& .MuiTab-root': {
              fontSize: { xs: '0.75rem', sm: '0.875rem' },
              minWidth: { xs: 'auto', sm: '120px' },
              padding: { xs: '6px 8px', sm: '12px 16px' }
            }
          }}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab label="Booking" />
          {isAdmin && <Tab label="Users" />}
          {isAdmin && <Tab label="Slots Stats" />}
        </Tabs>

        {/* Bookings Tab */}
        <TabPanel value={tabValue} index={0}>
          {/* Booking Date Filters & Alerts */}
          <Paper sx={{ p: 2, mb: 3, bgcolor: 'background.paper' }} elevation={1}>
            <Box sx={{ display: 'flex', alignItems: 'center', mb: 2, gap: 1 }}>
              <FilterList sx={{ color: 'primary.main' }} />
              <Typography variant="h6">Booking Filters & Alerts</Typography>
            </Box>
            
            <Grid container spacing={2} alignItems="center">
              {/* Date Filter - Today/Tomorrow/All */}
              <Grid item xs={12} sm={6} md={3}>
                <FormControl component="fieldset" size="small">
                  <FormLabel component="legend" sx={{ fontSize: '0.9rem', mb: 1 }}>Date Filter</FormLabel>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                    <FormControlLabel
                      control={
                        <Radio
                          checked={bookingDateFilter === 'today'}
                          onChange={() => setBookingDateFilter('today')}
                          size="small"
                        />
                      }
                      label="Today"
                    />
                    <FormControlLabel
                      control={
                        <Radio
                          checked={bookingDateFilter === 'tomorrow'}
                          onChange={() => setBookingDateFilter('tomorrow')}
                          size="small"
                        />
                      }
                      label="Tomorrow"
                    />
                    <FormControlLabel
                      control={
                        <Radio
                          checked={bookingDateFilter === 'all'}
                          onChange={() => setBookingDateFilter('all')}
                          size="small"
                        />
                      }
                      label="All Bookings"
                    />
                  </Box>
                </FormControl>
              </Grid>

              <Grid item xs={12} sm={6} md={3}>
                <TextField
                  fullWidth
                  label="Start Date"
                  type="date"
                  value={bookingStartDateFilter}
                  onChange={(e) => { setBookingStartDateFilter(e.target.value); if (e.target.value) setBookingDateFilter('all'); }}
                  InputLabelProps={{ shrink: true }}
                  size="small"
                />
              </Grid>
              
              <Grid item xs={12} sm={6} md={3}>
                <TextField
                  fullWidth
                  label="End Date"
                  type="date"
                  value={bookingEndDateFilter}
                  onChange={(e) => { setBookingEndDateFilter(e.target.value); if (e.target.value) setBookingDateFilter('all'); }}
                  InputLabelProps={{ shrink: true }}
                  size="small"
                />
              </Grid>

              <Grid item xs={12} sm={6} md={3}>
                <FormControlLabel
                  control={
                    <Radio
                      checked={!showBookingAlerts}
                      onChange={() => setShowBookingAlerts(false)}
                      size="small"
                    />
                  }
                  label="All Statuses"
                />
                <FormControlLabel
                  control={
                    <Radio
                      checked={showBookingAlerts}
                      onChange={() => setShowBookingAlerts(true)}
                      size="small"
                    />
                  }
                  label="Alerts Only"
                />
              </Grid>

              <Grid item xs={12} sm={6} md={3}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Sport"
                  value={bookingSportFilter}
                  onChange={(e) => setBookingSportFilter(e.target.value)}
                  inputProps={{ 'aria-label': 'Sport' }}
                >
                  <MenuItem value="all">All sports</MenuItem>
                  {BOOKING_SPORTS.map((sport) => (
                    <MenuItem key={sport} value={sport}>{sport}</MenuItem>
                  ))}
                </TextField>
              </Grid>

              <Grid item xs={12} sm={6} md={3}>
                <Button
                  variant="outlined"
                  size="small"
                  fullWidth
                  onClick={() => {
                    setBookingDateFilter('today');
                    setBookingStartDateFilter('');
                    setBookingEndDateFilter('');
                    setShowBookingAlerts(false);
                    setBookingSportFilter('all');
                  }}
                >
                  Reset Filters
                </Button>
              </Grid>
            </Grid>
          </Paper>

          <TableContainer>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow>
                  <TableCell>Customer</TableCell>
                  <TableCell>Sport</TableCell>
                  <TableCell>Court</TableCell>
                  <TableCell>Date</TableCell>
                  <TableCell>Slots</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Payment</TableCell>
                  {isAdmin && <TableCell>Amount</TableCell>}
                  <TableCell>Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredBookings.map((booking) => (
                  <TableRow key={booking._id}>
                    <TableCell>{booking.customerName}</TableCell>
                    <TableCell>
                      {booking.sport}
                      {/* a function: what it is, and whether decoration was asked for */}
                      {booking.sport === EVENTS_SPORT && (booking.eventType || booking.decoration) && (
                        <Typography variant="caption" color="text.secondary" component="div" data-testid="event-detail">
                          {[booking.eventType, booking.decoration ? 'with decoration' : ''].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      {booking.court || 'N/A'}
                      {booking.groupRef && (
                        <Typography variant="caption" color="text.secondary" component="div" title={booking.groupRef}>
                          multi-court · {String(booking.groupRef).slice(-6)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          Primary Date: {formatSafeDate(booking.date, 'MMM dd, yyyy')}
                        </Typography>
                        {booking.nextDayDate && booking.nextDayTimeSlots && booking.nextDayTimeSlots.length > 0 && (
                          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                            Includes previous-day slots ({formatSafeDate(booking.nextDayDate, 'MMM dd, yyyy')})
                          </Typography>
                        )}
                      </Box>
                    </TableCell>
                    <TableCell>
                      <Box sx={{ fontSize: '0.85rem', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {booking.timeSlots && booking.timeSlots.length > 0 
                          ? sortTimeSlots(booking.timeSlots).map((slot, idx) => (
                              <div key={idx}>{slot}</div>
                            ))
                          : 'N/A'
                        }
                        {booking.nextDayTimeSlots && booking.nextDayTimeSlots.length > 0 && (
                          <>
                            <div style={{ marginTop: '6px', fontWeight: 600, color: '#616161' }}>Prev day:</div>
                            {sortTimeSlots(booking.nextDayTimeSlots).map((slot, idx) => (
                              <div key={`next-${idx}`}>{slot}</div>
                            ))}
                          </>
                        )}
                      </Box>
                    </TableCell>
                    <TableCell>
                      <Chip 
                        label={booking.bookingStatus} 
                        color={getStatusColor(booking.bookingStatus) as any}
                        size="small"
                      />
                    </TableCell>
                    <TableCell>
                      <Chip 
                        label={booking.paymentStatus} 
                        color={getStatusColor(booking.paymentStatus) as any}
                        size="small"
                      />
                    </TableCell>
                    {isAdmin && (
                      <TableCell>
                        ₹{booking.totalAmount}
                        {booking.sport === EVENTS_SPORT && booking.decoration && (
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ whiteSpace: 'nowrap' }} data-testid="decoration-detail">
                            {booking.decorationAmount ? `incl. decoration ₹${booking.decorationAmount}` : 'decoration: amount not set'}
                          </Typography>
                        )}
                        {booking.discount ? (
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ whiteSpace: 'nowrap' }} data-testid="discount-detail">
                            after ₹{booking.discount} discount
                          </Typography>
                        ) : null}
                        {/* who took the money of a paid booking */}
                        {isPaidBooking(booking.paymentStatus) && booking.receivedBy && (
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ whiteSpace: 'nowrap' }}>
                            to {booking.receivedBy}
                          </Typography>
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                        {/* Verify Button - Show for confirmed bookings that are not marked paid */}
                        {isAdmin && booking.bookingStatus === 'confirmed' && booking.paymentStatus !== 'paid' && booking.paymentStatus !== 'completed' && (
                          <Tooltip title="Mark Payment Complete">
                            <IconButton 
                              size="small" 
                              sx={{ 
                                color: '#4caf50',
                                backgroundColor: 'rgba(76, 175, 80, 0.1)',
                                '&:hover': { backgroundColor: 'rgba(76, 175, 80, 0.2)' }
                              }}
                              onClick={() => handleVerifyBooking(booking._id)}
                            >
                              <CheckCircle fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}

                        {/* Cancel Button - Only for active bookings */}
                        {booking.bookingStatus !== 'cancelled' && booking.bookingStatus !== 'completed' && (
                          <Tooltip title="Cancel Booking">
                            <IconButton 
                              size="small" 
                              sx={{ 
                                color: '#ff9800',
                                backgroundColor: 'rgba(255, 152, 0, 0.1)',
                                '&:hover': { backgroundColor: 'rgba(255, 152, 0, 0.2)' }
                              }}
                              onClick={() => handleCancelBooking(booking._id, booking.bookingStatus)}
                            >
                              <Block fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}

                        {/* Delete Button - owner only; coaches cancel instead */}
                        {isAdmin && (
                        <Tooltip title="Delete Booking">
                          <IconButton 
                            size="small" 
                            sx={{ 
                              color: '#f44336',
                              backgroundColor: 'rgba(244, 67, 54, 0.1)',
                              '&:hover': { backgroundColor: 'rgba(244, 67, 54, 0.2)' }
                            }}
                            onClick={() => handleDeleteBooking(booking._id)}
                          >
                            <Delete fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        )}

                        {/* Edit Button */}
                        <Tooltip title="Edit Booking">
                          <IconButton 
                            size="small" 
                            color="primary"
                            onClick={() => handleEditBooking(booking)}
                          >
                            <Edit fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Box>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </TabPanel>

        {/* Users Tab */}
        <TabPanel value={tabValue} index={1}>
          <Box sx={{ mb: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h6">User Management</Typography>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button 
                variant="contained" 
                startIcon={<Add />} 
                onClick={() => router.push('/register')}
                sx={{ mr: 1 }}
              >
                Add New User
              </Button>
              <Button variant="outlined" startIcon={<Refresh />} onClick={fetchData}>
                Refresh
              </Button>
            </Box>
          </Box>

          {/* User Filters */}
          <Paper sx={{ p: 2, mb: 2 }}>
            <Grid container spacing={2} alignItems="center">
              <Grid item xs={12} md={3}>
                <TextField
                  fullWidth
                  label="Search Users"
                  placeholder="Search by name, email, Champion ID, or mobile"
                  value={userSearchTerm}
                  onChange={(e) => setUserSearchTerm(e.target.value)}
                  size="small"
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <Search />
                      </InputAdornment>
                    ),
                  }}
                />
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Club</InputLabel>
                  <Select value={clubFilter} label="Club" onChange={(e) => setClubFilter(e.target.value)}>
                    <MenuItem value="all">All clubs</MenuItem>
                    {clubOptions.map((c) => (
                      <MenuItem key={c.slug} value={c.slug}>{c.name}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Champion Type</InputLabel>
                  <Select
                    value={champTypeFilter}
                    label="Champion Type"
                    onChange={(e) => setChampTypeFilter(e.target.value)}
                  >
                    <MenuItem value="all">All Types</MenuItem>
                    <MenuItem value="kids">Kids</MenuItem>
                    <MenuItem value="adult">Adult</MenuItem>
                    <MenuItem value="veteran">Veteran</MenuItem>
                    <MenuItem value="ladies">Ladies</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Payment Status</InputLabel>
                  <Select
                    value={paymentStatusFilter}
                    label="Payment Status"
                    onChange={(e) => setPaymentStatusFilter(e.target.value)}
                  >
                    <MenuItem value="all">All Payments</MenuItem>
                    <MenuItem value="pending">Pending</MenuItem>
                    <MenuItem value="completed">Completed</MenuItem>
                    <MenuItem value="failed">Failed</MenuItem>
                    <MenuItem value="overdue">Overdue</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={2}>
                <FormControl fullWidth size="small">
                  <InputLabel>Sport</InputLabel>
                  <Select
                    value={preferredSportFilter}
                    label="Sport"
                    onChange={(e) => setPreferredSportFilter(e.target.value)}
                  >
                    <MenuItem value="all">All Sports</MenuItem>
                    <MenuItem value="Cricket">Cricket</MenuItem>
                    <MenuItem value="Football">Football</MenuItem>
                    <MenuItem value="Shuttle Badminton">Shuttle Badminton</MenuItem>
                    {CLASS_SPORTS.map((s) => (
                      <MenuItem key={s} value={s}>{s}</MenuItem>
                    ))}
                    <MenuItem value="Functions and Events">Functions and Events</MenuItem>
                    <MenuItem value="Other">Other</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={1}>
                <Button
                  fullWidth
                  variant="outlined"
                  onClick={() => {
                    setUserSearchTerm('');
                    setChampTypeFilter('all');
                    setPaymentStatusFilter('all');
                    setPreferredSportFilter('all');
                    setClubFilter('sathiyan');
                  }}
                  size="small"
                >
                  Clear Filters
                </Button>
              </Grid>
            </Grid>
          </Paper>
          
          <Paper sx={{ mt: 2 }}>
            <TableContainer>
              <Table size="small" sx={{ minWidth: 720 }}>
                <TableHead>
                  <TableRow>
                    <SortableHeader column="champId">Champ ID</SortableHeader>
                    <SortableHeader column="name">Name</SortableHeader>
                    <SortableHeader column="mobile">Mobile</SortableHeader>
                    <SortableHeader column="champType">Type</SortableHeader>
                    <TableCell>Age</TableCell>
                    <TableCell>Role</TableCell>
                    <SortableHeader column="subscribed">Subscribed</SortableHeader>
                    <SortableHeader column="subscriptionType">Sub Type</SortableHeader>
                    <TableCell>Comments</TableCell>
                    <TableCell>Height</TableCell>
                    <TableCell>Weight</TableCell>
                    <TableCell>BMI</TableCell>
                    <SortableHeader column="paymentStatus">Payment Status</SortableHeader>
                    <SortableHeader column="selectedCourt">Court</SortableHeader>
                    <TableCell>Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {paginatedUsers.map((user) => (
                  <TableRow key={user._id}>
                    <TableCell>
                      <Chip 
                        label={user.champId || 'Legacy User'} 
                        size="small" 
                        color={user.champId ? "primary" : "default"}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell>{user.name}</TableCell>
                    <TableCell>{user.mobile || user.phone}</TableCell>
                    <TableCell>
                      <Chip
                        label={user.champType || 'Not Set'}
                        size="small"
                        color={user.champType === 'kids' ? 'primary' : user.champType === 'adult' ? 'secondary' : user.champType === 'veteran' ? 'warning' : user.champType === 'ladies' ? 'success' : 'default'}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const age = ageSummary(user.dateOfBirth, user.gender);
                        if (!age) return <span style={{ color: '#9e9e9e' }} title="Date of birth not recorded">–</span>;
                        const off = categoryMismatch(user.champType, user.dateOfBirth, user.gender);
                        return (
                          <span title={off ? `By age: ${age.label} (set as ${user.champType})` : age.label} style={off ? { color: '#ed6c02', fontWeight: 700 } : undefined}>
                            {age.age}{off ? ' !' : ''}
                          </span>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      <Chip
                        label={ROLE_LABELS[(user.role || 'customer') as keyof typeof ROLE_LABELS] || user.role}
                        size="small"
                        color={user.role === 'admin' ? 'error' : user.role === 'coach' ? 'info' : 'default'}
                        variant={user.role && user.role !== 'customer' ? 'filled' : 'outlined'}
                      />
                    </TableCell>
                    <TableCell>
                      <Chip 
                        label={user.subscribed === 'yes' ? 'Yes' : 'No'} 
                        size="small" 
                        color={user.subscribed === 'yes' ? 'success' : 'error'}
                        variant="outlined"
                        onClick={user.subscribed === 'yes' ? () => router.push('/admin/fees') : undefined}
                        sx={{ 
                          cursor: user.subscribed === 'yes' ? 'pointer' : 'default',
                          '&:hover': user.subscribed === 'yes' ? { 
                            backgroundColor: 'rgba(46, 125, 50, 0.1)' 
                          } : {}
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Chip 
                        label={user.subscriptionType || 'Not Set'} 
                        size="small" 
                        color={user.subscriptionType ? 'primary' : 'default'}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" title={user.comments || undefined} sx={{ maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {user.comments || '-'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">
                        {user.height ? `${user.height} cm` : '-'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">
                        {user.weight ? `${user.weight} kg` : '-'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2">
                        {user.bmi ? user.bmi : '-'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      {getPaymentStatusChip(user)}
                    </TableCell>
                    <TableCell>
                      {user.selectedCourt ? (
                        <Chip label={user.selectedCourt} size="small" color="primary" variant="outlined" />
                      ) : (
                        <Typography variant="body2" color="textSecondary">No Court</Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', gap: 0.5 }}>
                        <Button size="small" onClick={() => handleEditUser(user)} startIcon={<Edit />}>
                          Edit
                        </Button>
                        <Button size="small" color="error" onClick={() => handleDeleteUser(user)} startIcon={<Delete />}>
                          Delete
                        </Button>
                        {user.subscribed === 'yes' && (
                          <Button 
                            size="small" 
                            color="primary" 
                            variant="contained"
                            onClick={() => router.push('/admin/fees')}
                            sx={{ fontSize: '0.75rem' }}
                          >
                            View Sub
                          </Button>
                        )}
                      </Box>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          
          <TablePagination
            rowsPerPageOptions={[5, 10, 25, 50]}
            component="div"
            count={filteredUsers.length}
            rowsPerPage={userRowsPerPage}
            page={Math.min(userPage, Math.max(0, Math.ceil(filteredUsers.length / userRowsPerPage) - 1))}
            onPageChange={(_, newPage) => {
              const maxPage = Math.max(0, Math.ceil(filteredUsers.length / userRowsPerPage) - 1);
              setUserPage(Math.min(newPage, maxPage));
            }}
            onRowsPerPageChange={(event) => {
              setUserRowsPerPage(parseInt(event.target.value, 10));
              setUserPage(0);
            }}
            labelDisplayedRows={({ from, to, count }) => 
              `${from}-${to} of ${count !== -1 ? count : `more than ${to}`} filtered users`
            }
          />
        </Paper>
        </TabPanel>

        {/* Slots Stats Tab */}
        <TabPanel value={tabValue} index={2}>
          <Box sx={{ mb: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="h6">Court Slots Overview</Typography>
            <Button 
              variant="outlined" 
              startIcon={<Refresh />} 
              onClick={fetchData}
            >
              Refresh Data
            </Button>
          </Box>
          
          <Box sx={{ mb: 3 }}>
            <Alert severity="info" sx={{ mb: 2 }}>
              Real-time view of court availability across all time slots. Each court can accommodate up to 6 players per slot.
            </Alert>
            
            <Grid container spacing={2}>
              {['S1', 'S2', 'S3'].map((courtId) => (
                <Grid item xs={12} md={4} key={courtId}>
                  <Paper sx={{ p: 2 }}>
                    <Typography variant="h6" sx={{ mb: 2, textAlign: 'center', fontWeight: 'bold' }}>
                      Court {courtId}
                    </Typography>
                    
                    <Grid container spacing={1}>
                      {TIME_SLOTS.map((slot) => {
                        // Get registered users for this slot and court (only PAID, ACTIVE subscribers)
                        const todayDate = new Date();
                        const registeredUsers = users.filter(user => {
                          if (user.selectedCourt !== courtId || 
                              !slotsOverlap(user.preferredTimeSlot, slot) ||
                              user.preferredSport !== 'Shuttle Badminton') {
                            return false;
                          }
                          
                          // STRICT validation: Must be PAID + SUBSCRIBED for current month
                          if (user.paymentStatus !== 'completed') return false;
                          if (!user.nextDueDate || new Date(user.nextDueDate) <= todayDate) return false;
                          
                          // Check subscription is active (current month)
                          const subStartDate = user.subscriptionStartDate ? new Date(user.subscriptionStartDate) : null;
                          const subEndDate = user.subscriptionEndDate ? new Date(user.subscriptionEndDate) : null;
                          if (!subStartDate || !subEndDate) return false;
                          if (todayDate < subStartDate || todayDate > subEndDate) return false;
                          
                          return true;
                        });

                        // Get hourly bookings for this slot and court for today
                        const today = new Date().toDateString();
                        const hourlyBookings = bookings.filter(booking => 
                          booking.court === courtId &&
                          booking.sport === 'Shuttle Badminton' &&
                          new Date(booking.date).toDateString() === today &&
                          booking.timeSlots.some(bookingSlot => {
                            // Normalize time slot format for comparison
                            const normalizeSlot = (s: string) => s.replace(/\s+/g, ' ').trim();
                            return normalizeSlot(bookingSlot) === normalizeSlot(slot);
                          }) &&
                          ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                          booking.paymentStatus !== 'expired'
                        );

                        // Calculate total occupancy (registered users + hourly bookings)
                        const registeredCount = registeredUsers.length;
                        const hourlyBookingCount = hourlyBookings.length;
                        const totalOccupancy = registeredCount + hourlyBookingCount;
                        const isAvailable = totalOccupancy < 6;
                        
                        return (
                          <Grid item xs={6} key={slot}>
                            <Paper 
                              onClick={() => handleSlotClick(courtId, slot)}
                              sx={{ 
                                p: 1, 
                                textAlign: 'center',
                                backgroundColor: isAvailable ? '#e8f5e8' : '#ffebee',
                                border: isAvailable ? '1px solid #4caf50' : '1px solid #f44336',
                                minHeight: '80px',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: 'center',
                                cursor: 'pointer',
                                '&:hover': {
                                  opacity: 0.8,
                                  transform: 'scale(1.02)',
                                },
                                transition: 'all 0.2s ease'
                              }}
                            >
                              <Typography variant="caption" sx={{ fontWeight: 'bold', fontSize: '0.7rem' }}>
                                {slot}
                              </Typography>
                              <Typography 
                                variant="body2" 
                                sx={{ 
                                  color: isAvailable ? '#2e7d32' : '#d32f2f',
                                  fontWeight: 'bold',
                                  fontSize: '0.8rem'
                                }}
                              >
                                {totalOccupancy}/6
                              </Typography>
                              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                                {registeredCount > 0 && (
                                  <Chip 
                                    label={`${registeredCount} Reg`} 
                                    size="small"
                                    color="primary"
                                    sx={{ fontSize: '0.5rem', height: '14px' }}
                                  />
                                )}
                                {hourlyBookingCount > 0 && (
                                  <Chip 
                                    label={`${hourlyBookingCount} Book`} 
                                    size="small"
                                    color="secondary"
                                    sx={{ fontSize: '0.5rem', height: '14px' }}
                                  />
                                )}
                                {totalOccupancy === 0 && (
                                  <Chip 
                                    label="Available" 
                                    size="small"
                                    color="success"
                                    sx={{ fontSize: '0.5rem', height: '14px' }}
                                  />
                                )}
                                {totalOccupancy >= 6 && (
                                  <Chip 
                                    label="Full" 
                                    size="small"
                                    color="error"
                                    sx={{ fontSize: '0.5rem', height: '14px' }}
                                  />
                                )}
                              </Box>
                            </Paper>
                          </Grid>
                        );
                      })}
                    </Grid>
                    
                    <Box sx={{ mt: 2, textAlign: 'center' }}>
                      <Typography variant="caption" color="text.secondary">
                        Total: {(() => {
                          const registeredUsers = users.filter(user => 
                            user.selectedCourt === courtId && 
                            user.preferredSport === 'Shuttle Badminton'
                          ).length;
                          
                          const today = new Date().toDateString();
                          const hourlyBookings = bookings.filter(booking => 
                            booking.court === courtId &&
                            booking.sport === 'Shuttle Badminton' &&
                            new Date(booking.date).toDateString() === today &&
                            ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                            booking.paymentStatus !== 'expired'
                          ).length;
                          
                          return `${registeredUsers + hourlyBookings} (${registeredUsers} Reg + ${hourlyBookings} Book)`;
                        })()}
                      </Typography>
                    </Box>
                  </Paper>
                </Grid>
              ))}
            </Grid>
            
            <Box sx={{ mt: 3 }}>
              <Typography variant="h6" sx={{ mb: 2 }}>Quick Stats</Typography>
              <Grid container spacing={2}>
                <Grid item xs={12} sm={3}>
                  <Card>
                    <CardContent>
                      <Typography color="text.secondary" gutterBottom>
                        Total Available Slots
                      </Typography>
                      <Typography variant="h4" component="div">
                        {(() => {
                          const totalCapacity = TIME_SLOTS.length * 3 * 6;
                          const registeredUsers = users.filter(user => 
                            user.preferredSport === 'Shuttle Badminton' && 
                            ['S1', 'S2', 'S3'].includes(user.selectedCourt || '')
                          ).length;
                          
                          const today = new Date().toDateString();
                          const hourlyBookings = bookings.filter(booking => 
                            booking.sport === 'Shuttle Badminton' &&
                            ['S1', 'S2', 'S3'].includes(booking.court || '') &&
                            new Date(booking.date).toDateString() === today &&
                            ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                            booking.paymentStatus !== 'expired'
                          ).reduce((total, booking) => total + booking.timeSlots.length, 0);
                          
                          return totalCapacity - registeredUsers - hourlyBookings;
                        })()}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
                <Grid item xs={12} sm={3}>
                  <Card>
                    <CardContent>
                      <Typography color="text.secondary" gutterBottom>
                        Total Occupied Slots
                      </Typography>
                      <Typography variant="h4" component="div">
                        {(() => {
                          const registeredUsers = users.filter(user => 
                            user.preferredSport === 'Shuttle Badminton' && 
                            ['S1', 'S2', 'S3'].includes(user.selectedCourt || '')
                          ).length;
                          
                          const today = new Date().toDateString();
                          const hourlyBookings = bookings.filter(booking => 
                            booking.sport === 'Shuttle Badminton' &&
                            ['S1', 'S2', 'S3'].includes(booking.court || '') &&
                            new Date(booking.date).toDateString() === today &&
                            ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                            booking.paymentStatus !== 'expired'
                          ).reduce((total, booking) => total + booking.timeSlots.length, 0);
                          
                          return registeredUsers + hourlyBookings;
                        })()}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {(() => {
                          const registeredUsers = users.filter(user => 
                            user.preferredSport === 'Shuttle Badminton' && 
                            ['S1', 'S2', 'S3'].includes(user.selectedCourt || '')
                          ).length;
                          
                          const today = new Date().toDateString();
                          const hourlyBookings = bookings.filter(booking => 
                            booking.sport === 'Shuttle Badminton' &&
                            ['S1', 'S2', 'S3'].includes(booking.court || '') &&
                            new Date(booking.date).toDateString() === today &&
                            ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                            booking.paymentStatus !== 'expired'
                          ).reduce((total, booking) => total + booking.timeSlots.length, 0);
                          
                          return `${registeredUsers} Registered + ${hourlyBookings} Hourly`;
                        })()}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
                <Grid item xs={12} sm={3}>
                  <Card>
                    <CardContent>
                      <Typography color="text.secondary" gutterBottom>
                        Peak Time Slots
                      </Typography>
                      <Typography variant="h6" component="div">
                        {(() => {
                          const today = new Date().toDateString();
                          const slotCounts = TIME_SLOTS.map(slot => {
                            const registeredCount = users.filter(user => 
                              slotsOverlap(user.preferredTimeSlot, slot) && 
                              user.preferredSport === 'Shuttle Badminton'
                            ).length;
                            
                            const hourlyBookingCount = bookings.filter(booking => 
                              booking.sport === 'Shuttle Badminton' &&
                              new Date(booking.date).toDateString() === today &&
                              booking.timeSlots.some(bookingSlot => {
                                const normalizeSlot = (s: string) => s.replace(/\s+/g, ' ').trim();
                                return normalizeSlot(bookingSlot) === normalizeSlot(slot);
                              }) &&
                              ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                              booking.paymentStatus !== 'expired'
                            ).length;
                            
                            return {
                              slot,
                              count: registeredCount + hourlyBookingCount
                            };
                          });
                          
                          const maxCount = Math.max(...slotCounts.map(s => s.count));
                          const peakSlots = slotCounts.filter(s => s.count === maxCount);
                          return peakSlots.length > 0 ? peakSlots[0].slot : 'N/A';
                        })()}
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
                <Grid item xs={12} sm={3}>
                  <Card>
                    <CardContent>
                      <Typography color="text.secondary" gutterBottom>
                        Capacity Utilization
                      </Typography>
                      <Typography variant="h4" component="div">
                        {(() => {
                          const totalCapacity = TIME_SLOTS.length * 3 * 6;
                          const registeredUsers = users.filter(user => 
                            user.preferredSport === 'Shuttle Badminton' && 
                            ['S1', 'S2', 'S3'].includes(user.selectedCourt || '')
                          ).length;
                          
                          const today = new Date().toDateString();
                          const hourlyBookings = bookings.filter(booking => 
                            booking.sport === 'Shuttle Badminton' &&
                            ['S1', 'S2', 'S3'].includes(booking.court || '') &&
                            new Date(booking.date).toDateString() === today &&
                            ['confirmed', 'pending'].includes(booking.bookingStatus) &&
                            booking.paymentStatus !== 'expired'
                          ).reduce((total, booking) => total + booking.timeSlots.length, 0);
                          
                          const totalOccupied = registeredUsers + hourlyBookings;
                          return Math.round((totalOccupied / totalCapacity) * 100);
                        })()}%
                      </Typography>
                    </CardContent>
                  </Card>
                </Grid>
              </Grid>
            </Box>
          </Box>
        </TabPanel>

        {/* Expenses Tab */}
      </Paper>

      {/* Edit User Dialog */}
      <Dialog open={editUserDialogOpen} onClose={() => setEditUserDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Edit User</DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 2 }}>
            <Grid container spacing={2}>
              {/* ChampID Field */}
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  required
                  label="Champion ID"
                  placeholder="S25911"
                  value={editUserFormData.champId}
                  onChange={(e) => {
                    const value = e.target.value;
                    setEditUserFormData(prev => ({ ...prev, champId: value }));
                    // Validate ChampID with debounce
                    setTimeout(() => {
                      validateChampId(value, selectedUser?._id);
                    }, 300);
                  }}
                  helperText={
                    champIdValidation.isChecking 
                      ? "Checking availability..." 
                      : champIdValidation.message || "Required. Format: S##### (e.g., S25911)"
                  }
                  error={!editUserFormData.champId || champIdValidation.isValid === false}
                  InputProps={{
                    style: { 
                      color: champIdValidation.isValid === true ? '#2e7d32' : 
                             champIdValidation.isValid === false ? '#d32f2f' : 'inherit'
                    }
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Name"
                  value={editUserFormData.name}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, name: e.target.value }))}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Email"
                  type="email"
                  value={editUserFormData.email}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, email: e.target.value }))}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Mobile"
                  value={editUserFormData.mobile}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, mobile: e.target.value }))}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Gender</InputLabel>
                  <Select
                    value={editUserFormData.gender}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, gender: e.target.value }))}
                    label="Gender"
                  >
                    <MenuItem value="male">Male</MenuItem>
                    <MenuItem value="female">Female</MenuItem>
                    <MenuItem value="other">Other</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              {/* Date of birth: the age picks the champion type (lib/age.ts); the admin may still override below */}
              <Grid item xs={12} sm={6}>
                {(() => {
                  const age = ageSummary(editUserFormData.dateOfBirth, editUserFormData.gender);
                  const off = categoryMismatch(editUserFormData.champType, editUserFormData.dateOfBirth, editUserFormData.gender);
                  return (
                    <TextField
                      fullWidth
                      label="Date of birth"
                      type="date"
                      value={editUserFormData.dateOfBirth}
                      onChange={(e) => {
                        const dateOfBirth = e.target.value;
                        const suggested = champTypeForDob(dateOfBirth, editUserFormData.gender);
                        setEditUserFormData(prev => ({ ...prev, dateOfBirth, ...(suggested && { champType: suggested }) }));
                      }}
                      InputLabelProps={{ shrink: true }}
                      inputProps={{ max: todayIST(), 'aria-label': 'Date of birth' }}
                      InputProps={age ? {
                        endAdornment: (
                          <InputAdornment position="end">
                            <Chip size="small" label={age.label} data-testid="edit-dob-category"
                              color={age.champType === 'kids' ? 'primary' : age.champType === 'ladies' ? 'success' : age.champType === 'veteran' ? 'warning' : 'secondary'} />
                          </InputAdornment>
                        ),
                      } : undefined}
                      helperText={age
                        ? (off ? `By age this member is ${age.label.split(' · ')[1]} but is set as ${editUserFormData.champType || 'nothing'}` : `Category by age: ${age.label.split(' · ')[1]}`)
                        : 'Not recorded yet — the age picks the category'}
                      FormHelperTextProps={off ? { sx: { color: 'warning.main', fontWeight: 600 } } : undefined}
                    />
                  );
                })()}
              </Grid>
              {/* Role: coach = tournaments, attendance and booking status (no revenue); admin = everything */}
              {!selectedUser?.club && (
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Role</InputLabel>
                  <Select
                    value={editUserFormData.role}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, role: e.target.value }))}
                    label="Role"
                  >
                    {ASSIGNABLE_ROLES.map((r) => (
                      <MenuItem key={r} value={r}>{ROLE_LABELS[r]}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              )}
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Champion Type</InputLabel>
                  <Select
                    value={editUserFormData.champType}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, champType: e.target.value }))}
                    label="Champion Type"
                  >
                    <MenuItem value="kids">Kids</MenuItem>
                    <MenuItem value="adult">Adult</MenuItem>
                    <MenuItem value="veteran">Veteran</MenuItem>
                    <MenuItem value="ladies">Ladies</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Subscribed</InputLabel>
                  <Select
                    value={editUserFormData.subscribed}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, subscribed: e.target.value }))}
                    label="Subscribed"
                  >
                    <MenuItem value="no">No</MenuItem>
                    <MenuItem value="yes">Yes</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              
              {/* Health Information Section */}
              <Grid item xs={12}>
                <Typography variant="h6" sx={{ mt: 2, mb: 1, color: 'primary.main' }}>
                  Health Information (Optional)
                </Typography>
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  fullWidth
                  label="Height (cm)"
                  type="number"
                  value={editUserFormData.height}
                  onChange={(e) => {
                    const height = e.target.value;
                    const weight = editUserFormData.weight;
                    let bmi = '';
                    
                    if (height && weight && parseFloat(height) > 0 && parseFloat(weight) > 0) {
                      const h = parseFloat(height) / 100; // convert cm to m
                      const w = parseFloat(weight);
                      bmi = (w / (h * h)).toFixed(1);
                    }
                    
                    setEditUserFormData(prev => ({ 
                      ...prev, 
                      height, 
                      bmi 
                    }));
                  }}
                  InputProps={{
                    inputProps: { min: 50, max: 300 }
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  fullWidth
                  label="Weight (kg)"
                  type="number"
                  value={editUserFormData.weight}
                  onChange={(e) => {
                    const weight = e.target.value;
                    const height = editUserFormData.height;
                    let bmi = '';
                    
                    if (height && weight && parseFloat(height) > 0 && parseFloat(weight) > 0) {
                      const h = parseFloat(height) / 100; // convert cm to m
                      const w = parseFloat(weight);
                      bmi = (w / (h * h)).toFixed(1);
                    }
                    
                    setEditUserFormData(prev => ({ 
                      ...prev, 
                      weight, 
                      bmi 
                    }));
                  }}
                  InputProps={{
                    inputProps: { min: 10, max: 300 }
                  }}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  fullWidth
                  label="BMI"
                  value={editUserFormData.bmi}
                  InputProps={{
                    readOnly: true,
                  }}
                  helperText="Calculated automatically"
                />
              </Grid>
              
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Preferred Sport</InputLabel>
                  <Select
                    value={editUserFormData.preferredSport}
                    onChange={(e) => {
                      const newSport = e.target.value;
                      setEditUserFormData(prev => ({ 
                        ...prev, 
                        preferredSport: newSport,
                        selectedCourt: newSport === "Shuttle Badminton" ? prev.selectedCourt : "",
                        preferredTimeSlot: newSport === prev.preferredSport ? prev.preferredTimeSlot : ""
                      }));
                    }}
                    label="Preferred Sport"
                  >
                    <MenuItem value="Cricket">Cricket</MenuItem>
                    <MenuItem value="Football">Football</MenuItem>
                    <MenuItem value="Shuttle Badminton">Shuttle Badminton</MenuItem>
                    {CLASS_SPORTS.map((s) => (
                      <MenuItem key={s} value={s}>{s}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6}>
                <MemberSlotSelect
                  value={editUserFormData.preferredTimeSlot}
                  onChange={(value) => setEditUserFormData(prev => ({ ...prev, preferredTimeSlot: value }))}
                />
              </Grid>
              {editUserFormData.preferredSport === "Shuttle Badminton" && (
                <Grid item xs={12} sm={6}>
                  <FormControl fullWidth>
                    <InputLabel>Selected Court</InputLabel>
                    <Select
                      value={editUserFormData.selectedCourt || ''}
                      onChange={(e) => setEditUserFormData(prev => ({ ...prev, selectedCourt: e.target.value }))}
                      label="Selected Court"
                      disabled={editUserFormData.paymentStatus !== 'completed'}
                    >
                      <MenuItem value="">
                        <em>No Court Assigned</em>
                      </MenuItem>
                      <MenuItem value="S1">Court S1</MenuItem>
                      <MenuItem value="S2">Court S2</MenuItem>
                      <MenuItem value="S3">Court S3</MenuItem>
                    </Select>
                    {editUserFormData.paymentStatus !== 'completed' && (
                      <Typography variant="caption" color="text.secondary" sx={{ mt: 1 }}>
                        Court can only be assigned to users with completed payment
                      </Typography>
                    )}
                  </FormControl>
                </Grid>
              )}
              <Grid item xs={12} sm={6}>
                <FormControl component="fieldset">
                  <FormLabel component="legend">Subscription Type</FormLabel>
                  <RadioGroup
                    value={editUserFormData.subscriptionType}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, subscriptionType: e.target.value }))}
                    row
                  >
                    <FormControlLabel value="monthly" control={<Radio />} label="Monthly" />
                    <FormControlLabel value="quarterly" control={<Radio />} label="Quarterly" />
                    <FormControlLabel value="half yearly" control={<Radio />} label="Half Yearly" />
                    <FormControlLabel value="yearly" control={<Radio />} label="Yearly" />
                  </RadioGroup>
                </FormControl>
              </Grid>
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Payment Status</InputLabel>
                  <Select
                    value={editUserFormData.paymentStatus}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, paymentStatus: e.target.value }))}
                    label="Payment Status"
                  >
                    <MenuItem value="pending">Pending</MenuItem>
                    <MenuItem value="completed">Completed</MenuItem>
                    <MenuItem value="failed">Failed</MenuItem>
                    <MenuItem value="overdue">Overdue</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              
              {/* Billing Cycle Length for Monthly Subscriptions */}
              {editUserFormData.subscriptionType === 'monthly' && (
                <Grid item xs={12} sm={6}>
                  <FormControl fullWidth>
                    <InputLabel>Billing Cycle (Months)</InputLabel>
                    <Select
                      value={editUserFormData.billingCycleLength}
                      onChange={(e) => setEditUserFormData(prev => ({ ...prev, billingCycleLength: Number(e.target.value) }))}
                      label="Billing Cycle (Months)"
                    >
                      <MenuItem value={1}>1 Month</MenuItem>
                      <MenuItem value={2}>2 Months</MenuItem>
                      <MenuItem value={3}>3 Months</MenuItem>
                      <MenuItem value={4}>4 Months</MenuItem>
                      <MenuItem value={5}>5 Months</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>
              )}
              
              {/* Coaching programme (decides the monthly fee) */}
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Coaching programme</InputLabel>
                  <Select
                    label="Coaching programme"
                    value={programFor(siteSettings, editUserFormData).key}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, coachingProgram: String(e.target.value) }))}
                  >
                    {siteSettings.membership.programs.map((p) => (
                      <MenuItem key={p.key} value={p.key}>{p.name} — ₹{programMonthlyFee(p, editUserFormData.champType)}/month</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>

              {/* Subscription Amount */}
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  type="number"
                  label="Subscription Amount (₹)"
                  value={editUserFormData.subscriptionAmount}
                  onChange={(e) => { setAmountTyped(true); setEditUserFormData(prev => ({ ...prev, subscriptionAmount: Number(e.target.value) })); }}
                  inputProps={{ min: 0, 'aria-label': 'Subscription Amount' }}
                />
                <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
                  {feeCategoryLabel(editUserFormData.champType, editUserFormData.gender)} fees: {siteSettings.membership.programs.map((p) => `${programLabel(p, editUserFormData.champType)} ₹${programMonthlyFee(p, editUserFormData.champType, editUserFormData.gender)}`).join(" · ")} per month — special rates are set on the fee board.
                </Typography>
              </Grid>
              
              {/* The payment recorded for this member: what Money counts. The owner can change it
                  to the amount typed above, or remove it when the member has not paid. */}
              {isAdmin && recordedFee && (
                <Grid item xs={12}>
                  <Box
                    ref={recordedFeeRef}
                    data-testid="recorded-fee"
                    sx={{ p: 1.5, borderRadius: 1, border: '1px solid', borderColor: feeQuestion.needed && !feeQuestion.choice ? 'warning.main' : 'divider', bgcolor: 'grey.50' }}
                  >
                    <Typography variant="subtitle2">Fee recorded as paid</Typography>
                    <Typography variant="body2" data-testid="recorded-fee-line">
                      ₹{recordedFee.amount.toLocaleString('en-IN')}
                      {recordedFee.paidOn ? ` received on ${ymdLabel(recordedFee.paidOn)}` : ''}
                      {recordedFee.receivedBy ? ` by ${recordedFee.receivedBy}` : ''}, for {ymdLabel(recordedFee.startDate)} to {ymdLabel(recordedFee.endDate)}. The Money page counts this.
                    </Typography>
                    {(feeQuestion.offerAmount || feeQuestion.offerRemove) && (
                      <FormControl sx={{ mt: 1 }}>
                        <Typography variant="body2" fontWeight={600}>
                          What should happen to this payment?{feeQuestion.needed ? ' (choose one)' : ''}
                        </Typography>
                        <RadioGroup
                          value={feeQuestion.choice}
                          onChange={(e) => { setEditUserError(''); setFeeChoice(e.target.value as any); }}
                        >
                          <FormControlLabel
                            value="keep"
                            control={<Radio size="small" inputProps={{ 'aria-label': 'Keep the payment' }} />}
                            label={`Keep it: ₹${recordedFee.amount.toLocaleString('en-IN')} was paid`}
                          />
                          {feeQuestion.offerAmount && (
                            <FormControlLabel
                              value="amount"
                              control={<Radio size="small" inputProps={{ 'aria-label': 'Change the payment amount' }} />}
                              label={`Change it to ₹${feeQuestion.amount.toLocaleString('en-IN')} (Money will show ₹${feeQuestion.amount.toLocaleString('en-IN')})`}
                            />
                          )}
                          {feeQuestion.offerRemove && (
                            <FormControlLabel
                              value="remove"
                              control={<Radio size="small" inputProps={{ 'aria-label': 'Remove the payment' }} />}
                              label="Not paid: remove it from Money"
                            />
                          )}
                        </RadioGroup>
                      </FormControl>
                    )}
                  </Box>
                </Grid>
              )}

              {/* Payment Method */}
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Payment Method</InputLabel>
                  <Select
                    value={editUserFormData.paymentMethod}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, paymentMethod: e.target.value }))}
                    label="Payment Method"
                  >
                    <MenuItem value="">Not Selected</MenuItem>
                    <MenuItem value="cash">Cash</MenuItem>
                    <MenuItem value="gpay">GPay</MenuItem>
                    <MenuItem value="phonepe">PhonePe</MenuItem>
                    <MenuItem value="bank_transfer">Bank Transfer</MenuItem>
                    <MenuItem value="whatsapp">WhatsApp Payment</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              
              {/* Transaction ID */}
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  label="Transaction ID"
                  value={editUserFormData.transactionId}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, transactionId: e.target.value }))}
                  placeholder="Enter transaction reference"
                />
              </Grid>
              
              {/* Grace Period Days */}
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  type="number"
                  label="Grace Period (Days)"
                  value={editUserFormData.gracePeriodDays}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, gracePeriodDays: Number(e.target.value) }))}
                  inputProps={{ min: 0, max: 30 }}
                  helperText="Days after due date before marking as overdue"
                />
              </Grid>
              
              {/* Next Due Date */}
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  type="date"
                  label="Next Due Date"
                  value={editUserFormData.nextDueDate ? new Date(editUserFormData.nextDueDate).toISOString().split('T')[0] : ''}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, nextDueDate: e.target.value }))}
                  InputLabelProps={{ shrink: true }}
                  helperText="Next payment due date"
                />
              </Grid>
              
              {/* Comments Field */}
              <Grid item xs={12}>
                <TextField
                  fullWidth
                  multiline
                  rows={3}
                  label="Comments"
                  value={editUserFormData.comments}
                  onChange={(e) => setEditUserFormData(prev => ({ ...prev, comments: e.target.value }))}
                  placeholder="Any additional comments or notes..."
                  inputProps={{ maxLength: 1000 }}
                />
              </Grid>
              
              {/* Mode Field */}
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth>
                  <InputLabel>Mode</InputLabel>
                  <Select
                    value={editUserFormData.mode}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, mode: e.target.value }))}
                    label="Mode"
                  >
                    <MenuItem value="">None</MenuItem>
                    <MenuItem value="fixed">Fixed</MenuItem>
                    <MenuItem value="flexible">Flexible</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            </Grid>
            {editUserError && (
              <Alert severity="error" sx={{ mt: 2 }} data-testid="edit-user-error">
                {editUserError}
              </Alert>
            )}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditUserDialogOpen(false)} disabled={savingUser}>Cancel</Button>
          <Button onClick={handleUserUpdate} variant="contained" color="primary" disabled={savingUser}>
            {savingUser ? 'Saving…' : 'Save Changes'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete User Confirmation Dialog */}
      <Dialog open={deleteUserDialogOpen} onClose={() => setDeleteUserDialogOpen(false)}>
        <DialogTitle>Confirm Delete</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to delete this user? This action cannot be undone.
          </Typography>
          {selectedUser && (
            <Box sx={{ mt: 2, p: 2, bgcolor: 'grey.100', borderRadius: 1 }}>
              <Typography variant="subtitle2">User Details:</Typography>
              <Typography variant="body2">Name: {selectedUser.name}</Typography>
              <Typography variant="body2">Email: {selectedUser.email}</Typography>
              <Typography variant="body2">Phone: {selectedUser.phone || selectedUser.mobile}</Typography>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteUserDialogOpen(false)}>Cancel</Button>
          <Button onClick={confirmDeleteUser} variant="contained" color="error">
            Delete User
          </Button>
        </DialogActions>
      </Dialog>

      {/* Slot Details Dialog */}
      <Dialog 
        open={slotDetailsDialog.open}
        onClose={() => setSlotDetailsDialog(prev => ({ ...prev, open: false }))}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          Slot Details - Court {slotDetailsDialog.courtId} ({slotDetailsDialog.timeSlot})
        </DialogTitle>
        <DialogContent>
          <Box sx={{ mt: 1 }}>
            {/* Registered Users Section */}
            <Typography variant="h6" sx={{ mb: 2, color: 'primary.main' }}>
              Registered Users ({slotDetailsDialog.registeredUsers.length})
            </Typography>
            {slotDetailsDialog.registeredUsers.length > 0 ? (
              <TableContainer component={Paper} sx={{ mb: 3 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Name</TableCell>
                      <TableCell>Champion ID</TableCell>
                      <TableCell>Email</TableCell>
                      <TableCell>Mobile</TableCell>
                      <TableCell>Payment Status</TableCell>
                      <TableCell>Subscription</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {slotDetailsDialog.registeredUsers.map((user) => (
                      <TableRow key={user._id}>
                        <TableCell>{user.name}</TableCell>
                        <TableCell>{user.champId || '-'}</TableCell>
                        <TableCell>{user.email}</TableCell>
                        <TableCell>{user.phone || user.mobile}</TableCell>
                        <TableCell>
                          <Chip 
                            label={user.paymentStatus} 
                            color={user.paymentStatus === 'paid' ? 'success' : 
                                   user.paymentStatus === 'pending' ? 'warning' : 'error'}
                            size="small"
                          />
                        </TableCell>
                        <TableCell>
                          <Chip 
                            label={user.subscriptionType} 
                            size="small"
                            color="primary"
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Alert severity="info" sx={{ mb: 3 }}>
                No registered users for this slot
              </Alert>
            )}

            {/* Hourly Bookings Section */}
            <Typography variant="h6" sx={{ mb: 2, color: 'secondary.main' }}>
              Hourly Bookings ({slotDetailsDialog.hourlyBookings.length})
            </Typography>
            {slotDetailsDialog.hourlyBookings.length > 0 ? (
              <TableContainer component={Paper}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Customer Name</TableCell>
                      <TableCell>Email</TableCell>
                      <TableCell>Phone</TableCell>
                      <TableCell>Amount</TableCell>
                      <TableCell>Payment Status</TableCell>
                      <TableCell>Booking Status</TableCell>
                      <TableCell>Created</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {slotDetailsDialog.hourlyBookings.map((booking) => (
                      <TableRow key={booking._id}>
                        <TableCell>{booking.customerName}</TableCell>
                        <TableCell>{booking.customerEmail}</TableCell>
                        <TableCell>{booking.customerPhone}</TableCell>
                        {isAdmin && <TableCell>₹{booking.totalAmount}</TableCell>}
                        <TableCell>
                          <Chip 
                            label={booking.paymentStatus} 
                            color={booking.paymentStatus === 'confirmed' ? 'success' : 
                                   booking.paymentStatus === 'pending' ? 'warning' : 'error'}
                            size="small"
                          />
                        </TableCell>
                        <TableCell>
                          <Chip 
                            label={booking.bookingStatus} 
                            color={booking.bookingStatus === 'confirmed' ? 'success' : 'warning'}
                            size="small"
                          />
                        </TableCell>
                        <TableCell>
                          {formatSafeDate(booking.createdAt, 'dd/MM/yyyy HH:mm')}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <Alert severity="info">
                No hourly bookings for this slot today
              </Alert>
            )}

            {/* Summary */}
            <Box sx={{ mt: 3, p: 2, bgcolor: 'grey.100', borderRadius: 1 }}>
              <Typography variant="h6" sx={{ mb: 1 }}>Summary</Typography>
              <Grid container spacing={2}>
                <Grid item xs={6}>
                  <Typography variant="body2">
                    <strong>Total Occupancy:</strong> {slotDetailsDialog.registeredUsers.length + slotDetailsDialog.hourlyBookings.length}/6
                  </Typography>
                </Grid>
                <Grid item xs={6}>
                  <Typography variant="body2">
                    <strong>Available Slots:</strong> {6 - (slotDetailsDialog.registeredUsers.length + slotDetailsDialog.hourlyBookings.length)}
                  </Typography>
                </Grid>
                <Grid item xs={6}>
                  <Typography variant="body2">
                    <strong>Registered:</strong> {slotDetailsDialog.registeredUsers.length}
                  </Typography>
                </Grid>
                <Grid item xs={6}>
                  <Typography variant="body2">
                    <strong>Hourly Bookings:</strong> {slotDetailsDialog.hourlyBookings.length}
                  </Typography>
                </Grid>
              </Grid>
            </Box>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSlotDetailsDialog(prev => ({ ...prev, open: false }))}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Booking Edit Dialog */}
      <Dialog open={bookingEditOpen} onClose={() => setBookingEditOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Edit Booking</DialogTitle>
        <DialogContent>
          {editBookingError && (
            <Alert severity="error" sx={{ mb: 1 }} data-testid="edit-booking-error">{editBookingError}</Alert>
          )}
          <Grid container spacing={2} sx={{ mt: 1 }}>
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Customer Name"
                value={editForm.customerName}
                onChange={(e) => setEditForm(prev => ({ ...prev, customerName: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Sport</InputLabel>
                <Select
                  value={editForm.sport}
                  label="Sport"
                  onChange={(e) => {
                    const nextSport = e.target.value;
                    setEditForm(prev => ({
                      ...prev,
                      sport: nextSport,
                      court: nextSport === 'Shuttle Badminton' ? prev.court : '',
                      timeSlots: nextSport === 'Cricket' && prev.timeSlots.length === 0
                        ? [CRICKET_DEFAULT_SLOT]
                        : prev.timeSlots,
                    }));
                  }}
                >
                  <MenuItem value="Cricket">Cricket</MenuItem>
                  <MenuItem value="Football">Football</MenuItem>
                  <MenuItem value="Shuttle Badminton">Shuttle Badminton</MenuItem>
                  <MenuItem value="Cricket Nets">Cricket Nets</MenuItem>
                  <MenuItem value="Functions and Events">Functions and Events</MenuItem>
                  <MenuItem value="Body Zorb">Body Zorb</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            {editForm.sport === 'Shuttle Badminton' && (
              <Grid item xs={12} md={6}>
                <FormControl fullWidth>
                  <InputLabel>Court</InputLabel>
                  <Select
                    value={editForm.court}
                    label="Court"
                    onChange={(e) => setEditForm(prev => ({ ...prev, court: e.target.value }))}
                  >
                    <MenuItem value="S1">S1</MenuItem>
                    <MenuItem value="S2">S2</MenuItem>
                    <MenuItem value="S3">S3</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            )}
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                type="date"
                label="Date"
                value={editForm.date}
                onChange={(e) => setEditForm(prev => ({ ...prev, date: e.target.value }))}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Time Slots (30 min)</InputLabel>
                <Select
                  multiple
                  value={editForm.timeSlots}
                  label="Time Slots (30 min)"
                  onChange={(e) => setEditForm(prev => ({ ...prev, timeSlots: typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value }))}
                >
                  {bookingSlotOptions.map((slot) => (
                    <MenuItem key={slot} value={slot}>{slot}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            {/* Money fields are the owner's; the server ignores them from a coach anyway */}
            {isAdmin && (
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                type="number"
                label="Total Amount (₹)"
                value={editForm.totalAmount}
                onChange={(e) => { setEditBookingError(''); setEditForm(prev => ({ ...prev, totalAmount: e.target.value })); }}
                helperText={editForm.discountApplied > 0
                  ? `What the customer pays: ₹${((Number(editForm.totalAmount) || 0) + editForm.discountApplied).toLocaleString('en-IN')} less the ₹${editForm.discountApplied.toLocaleString('en-IN')} discount`
                  : editForm.sport === EVENTS_SPORT && editForm.decoration
                    ? 'Everything the customer pays, decoration included'
                    : 'Change it to the price agreed with the customer'}
                inputProps={{ min: 0, inputMode: 'numeric', 'aria-label': 'Total Amount' }}
              />
            </Grid>
            )}
            {isAdmin && (
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                type="number"
                label="Discount (₹)"
                value={editForm.discount}
                onChange={(e) => setEditDiscount(e.target.value)}
                helperText="Taken off the Total Amount: giving or changing a discount changes the total by the same amount"
                inputProps={{ min: 0, inputMode: 'numeric', 'aria-label': 'Discount' }}
              />
            </Grid>
            )}
            {/* A function: decoration is optional and its amount is the owner's to change */}
            {isAdmin && editForm.sport === EVENTS_SPORT && (
            <Grid item xs={12} md={6}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={editForm.decoration}
                    onChange={(e) => setEditDecoration(e.target.checked)}
                    inputProps={{ 'aria-label': 'Decoration' }}
                  />
                }
                label="Decoration"
              />
              {editForm.decoration && (
                <TextField
                  fullWidth
                  type="number"
                  size="small"
                  label="Decoration amount (₹)"
                  value={editForm.decorationAmount}
                  onChange={(e) => setEditDecorationAmount(e.target.value)}
                  helperText="Part of the Total Amount: changing it changes the total by the same amount"
                  inputProps={{ min: 0, inputMode: 'numeric', 'aria-label': 'Decoration amount' }}
                />
              )}
            </Grid>
            )}
            {editForm.sport === EVENTS_SPORT && (
            <Grid item xs={12} md={6}>
              <TextField
                select
                fullWidth
                label="Event Type"
                value={editForm.eventType}
                onChange={(e) => setEditForm(prev => ({ ...prev, eventType: e.target.value }))}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'aria-label': 'Event Type' }}
              >
                <MenuItem value=""><em>Not set</em></MenuItem>
                {EVENT_TYPES.map((t) => (
                  <MenuItem key={t} value={t}>{t}</MenuItem>
                ))}
              </TextField>
            </Grid>
            )}
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Booking Status</InputLabel>
                <Select
                  value={editForm.bookingStatus}
                  label="Booking Status"
                  onChange={(e) => setEditForm(prev => ({ ...prev, bookingStatus: e.target.value }))}
                  inputProps={{ 'aria-label': 'Booking Status' }}
                >
                  <MenuItem value="pending">Pending</MenuItem>
                  <MenuItem value="confirmed">Confirmed</MenuItem>
                  <MenuItem value="completed">Completed</MenuItem>
                  <MenuItem value="cancelled">Cancelled</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            {isAdmin && (
            <Grid item xs={12} md={6}>
              <FormControl fullWidth>
                <InputLabel>Payment Status</InputLabel>
                <Select
                  value={editForm.paymentStatus}
                  label="Payment Status"
                  onChange={(e) => setEditPaymentStatus(e.target.value)}
                  inputProps={{ 'aria-label': 'Payment Status' }}
                >
                  <MenuItem value="pending">Pending</MenuItem>
                  <MenuItem value="paid">Paid</MenuItem>
                  <MenuItem value="failed">Failed</MenuItem>
                  <MenuItem value="refunded">Refunded</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            )}
            {/* Who took the money, how and when: a paid booking is counted on the Money page from these */}
            {isAdmin && (
            <Grid item xs={12} md={6}>
              <TextField
                select
                fullWidth
                label="Received By"
                helperText="Who took the money"
                value={editForm.receivedBy}
                onChange={(e) => setEditForm(prev => ({ ...prev, receivedBy: e.target.value }))}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'aria-label': 'Received By' }}
              >
                <MenuItem value=""><em>Not recorded</em></MenuItem>
                {(editForm.receivedBy && !siteSettings.expenses.people.includes(editForm.receivedBy)
                  ? [...siteSettings.expenses.people, editForm.receivedBy]
                  : siteSettings.expenses.people
                ).map((p) => (
                  <MenuItem key={p} value={p}>{p}</MenuItem>
                ))}
              </TextField>
            </Grid>
            )}
            {isAdmin && (
            <Grid item xs={12} md={6}>
              <TextField
                select
                fullWidth
                label="Payment Method"
                value={editForm.paymentMethod}
                onChange={(e) => setEditForm(prev => ({ ...prev, paymentMethod: e.target.value }))}
                SelectProps={{ displayEmpty: true }}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'aria-label': 'Payment Method' }}
              >
                <MenuItem value=""><em>Not set</em></MenuItem>
                {BOOKING_PAY_METHODS.map((m) => (
                  <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>
                ))}
                {editForm.paymentMethod && !BOOKING_PAY_METHODS.some((m) => m.value === editForm.paymentMethod) && (
                  <MenuItem value={editForm.paymentMethod}>{editForm.paymentMethod}</MenuItem>
                )}
              </TextField>
            </Grid>
            )}
            {isAdmin && isPaidBooking(editForm.paymentStatus) && (
            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                type="date"
                label="Money received on"
                helperText="The Money page counts this booking on this day"
                value={editForm.paidOn}
                onChange={(e) => setEditForm(prev => ({ ...prev, paidOn: e.target.value }))}
                InputLabelProps={{ shrink: true }}
                inputProps={{ 'aria-label': 'Money received on' }}
              />
            </Grid>
            )}
            {editForm.sport === EVENTS_SPORT && (
            <Grid item xs={12}>
              <TextField
                fullWidth
                multiline
                rows={2}
                label="Special Requirements"
                helperText="What the customer asked for on the booking form"
                value={editForm.specialRequirements}
                onChange={(e) => setEditForm(prev => ({ ...prev, specialRequirements: e.target.value }))}
                inputProps={{ maxLength: 1000 }}
              />
            </Grid>
            )}
            <Grid item xs={12}>
              <TextField
                fullWidth
                multiline
                rows={3}
                label="Notes"
                value={editForm.notes}
                onChange={(e) => setEditForm(prev => ({ ...prev, notes: e.target.value }))}
              />
            </Grid>
            {editForm.bookingStatus === 'cancelled' && (
              <Grid item xs={12}>
                <TextField
                  fullWidth
                  multiline
                  rows={2}
                  label="Cancellation Reason"
                  value={editForm.cancellationReason}
                  onChange={(e) => setEditForm(prev => ({ ...prev, cancellationReason: e.target.value }))}
                  placeholder="Enter reason for cancellation"
                />
              </Grid>
            )}
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBookingEditOpen(false)} disabled={savingBooking}>
            Cancel
          </Button>
          <Button 
            onClick={handleSaveBooking} 
            variant="contained"
            disabled={savingBooking}
            color={editForm.bookingStatus === 'cancelled' ? 'error' : 'primary'}
          >
            {savingBooking ? 'Saving…' : editForm.bookingStatus === 'cancelled' ? 'Save & Cancel Booking' : 'Save Changes'}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
  );
}