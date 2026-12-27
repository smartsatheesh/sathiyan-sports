// pages/register.tsx
"use client";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import {
  Box,
  Container,
  Paper,
  TextField,
  Button,
  Typography,
  Alert,
  ToggleButtonGroup,
  ToggleButton,
  CircularProgress,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Radio,
  RadioGroup,
  FormControlLabel,
  FormLabel,
  IconButton,
  InputAdornment,
  Chip,
  Link as MuiLink,
} from "@mui/material";
import { 
  Visibility, 
  VisibilityOff, 
  PersonAdd, 
  Phone, 
  Email, 
  Lock 
} from "@mui/icons-material";
import { addMonths, addYears } from "date-fns";
import Link from "next/link";
import RegistrationSuccessPopup from "../components/RegistrationSuccessPopup";
import { rememberClub, rememberedClub, useClub, useClubOptions } from "../hooks/useClubs";
import { useTenant } from "../components/TenantProvider";
import MemberSlotSelect from "../components/MemberSlotSelect";
import { DEFAULT_CLUB, isDefaultClub } from "../lib/clubs";
import { calculateMembershipPrice, CLASS_SPORTS, membershipPlanFor, programFor, programMonthlyFee, programLabel, feeCategoryLabel, SUBSCRIPTION_MONTHS, type SubscriptionType } from "../lib/pricing";
import { ageSummary, champTypeForDob, dobError, todayIST } from "../lib/age";

export default function RegisterPage() {
  // Which club the member joins: ?club=<slug> (from a club's page), else the last one used here
  const [club, setClub] = useState(DEFAULT_CLUB);
  useEffect(() => {
    setClub(tenant.isDefault ? new URLSearchParams(window.location.search).get("club") || rememberedClub() : tenant.slug);
  }, []);
  const tenant = useTenant();
  const clubs = useClubOptions();
  const { club: clubInfo, settings } = useClub(club);
  // Partner clubs have no courts or time slots: members just pick a coaching programme
  const isHomeClub = isDefaultClub(club);
  // The owner (or a club's admin) registering a member at the desk says whether the fee was
  // received: "yes" records it as paid today, as it always did; "no" records no money.
  const { data: session } = useSession();
  const atDesk = ["admin", "club_admin"].includes(String(session?.user?.role || ""));
  const [feePaid, setFeePaid] = useState<"yes" | "no">("yes");
  const flexiblePerMonth = settings.membership.flexibleSurchargePerMonth;

  // Tuition: one price per person per month (owner-editable in Admin → Settings)
  const getCurrentPrices = () => membershipPlanFor(settings, formData);

  const flexibleSurcharge = (type: SubscriptionType) => flexiblePerMonth * SUBSCRIPTION_MONTHS[type];

  const getPriceWithSurcharge = (basePrice: number, surcharge: number) => {
    return basePrice + (formData.mode === 'flexible' ? surcharge : 0);
  };

  const [formData, setFormData] = useState({
    name: "",
    email: "",
    mobile: "",
    password: "",
    confirmPassword: "",
    gender: "",
    dateOfBirth: "", // YYYY-MM-DD; the age picks the champion type (lib/age.ts)
    preferredSport: "",
    preferredTimeSlot: "",
    selectedCourt: "",
    subscriptionType: "",
    coachingProgram: "",
    role: "customer", // Default role
    comments: "",
    mode: "",
    champType: "", // New field for Kids, Adult, Veteran
    subscribed: "no", // New field for subscription status (default: no)
    height: "", // New field for height in cm
    weight: "", // New field for weight in kg
    bmi: "", // Calculated BMI field
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{[key: string]: string}>({});
  const [success, setSuccess] = useState("");
  const [showSuccessPopup, setShowSuccessPopup] = useState(false);
  const [courtAvailability, setCourtAvailability] = useState<any>(null);
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  const [availabilityMessage, setAvailabilityMessage] = useState("");

  // Calculate subscription end date based on type
  const calculateEndDate = (type: string) => {
    const startDate = new Date();
    switch (type) {
      case "monthly":
        return addMonths(startDate, 1);
      case "quarterly":
        return addMonths(startDate, 3);
      case "half yearly":
        return addMonths(startDate, 6);
      case "yearly":
        return addYears(startDate, 1);
      default:
        return startDate;
    }
  };

  // Calculate BMI from height and weight
  const calculateBMI = (height: string, weight: string) => {
    const h = parseFloat(height);
    const w = parseFloat(weight);
    if (h > 0 && w > 0) {
      // BMI = weight(kg) / height(m)^2
      const heightInMeters = h / 100;
      return (w / (heightInMeters * heightInMeters)).toFixed(1);
    }
    return "";
  };

  // Update BMI when height or weight changes
  const handleHeightWeightChange = (field: string, value: string) => {
    const newFormData = { ...formData, [field]: value };
    
    if (field === 'height' || field === 'weight') {
      const bmi = calculateBMI(
        field === 'height' ? value : formData.height,
        field === 'weight' ? value : formData.weight
      );
      newFormData.bmi = bmi;
    }
    
    setFormData(newFormData);
  };

  // Check court availability when time slot or court selection changes
  const checkAvailability = async (timeSlot: string, court?: string) => {
    if (!timeSlot) return;
    
    setCheckingAvailability(true);
    setAvailabilityMessage("");
    
    try {
      const response = await fetch("/api/check-court-availability", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          timeSlot,
          requestedCourt: court,
        }),
      });

      const data = await response.json();
      setCourtAvailability(data);
      // A court that is full this month can't be picked
      if (data?.availableCourts?.find((c: any) => c.court === formData.selectedCourt)?.full) {
        setFormData((prev) => ({ ...prev, selectedCourt: "" }));
      }

      if (data.success) {
        setAvailabilityMessage(data.message);
      } else {
        setAvailabilityMessage(data.message);
      }
    } catch (error) {
      console.error("Error checking availability:", error);
      setAvailabilityMessage("Error checking court availability. Please try again.");
    } finally {
      setCheckingAvailability(false);
    }
  };

  // Utility function to scroll to error field
  const scrollToField = (fieldName: string) => {
    const element = document.querySelector(`[name="${fieldName}"]`) || 
                    document.querySelector(`[data-field="${fieldName}"]`);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // Field validation function
  const validateField = (fieldName: string, value: string) => {
    const newFieldErrors = { ...fieldErrors };
    
    switch (fieldName) {
      case 'name':
        if (!value.trim()) {
          newFieldErrors.name = 'Name is required';
        } else {
          delete newFieldErrors.name;
        }
        break;
      case 'email':
        // optional: only checked when something is typed
        if (value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
          newFieldErrors.email = 'Please enter a valid email address, or leave it empty';
        } else {
          delete newFieldErrors.email;
        }
        break;
      case 'mobile':
        if (!value.trim()) {
          newFieldErrors.mobile = 'Mobile number is required';
        } else if (!/^\d{10}$/.test(value.replace(/\D/g, ''))) {
          newFieldErrors.mobile = 'Please enter a valid 10-digit mobile number';
        } else {
          delete newFieldErrors.mobile;
        }
        break;
      case 'password':
        if (!value) {
          newFieldErrors.password = 'Password is required';
        } else if (value.length < 6) {
          newFieldErrors.password = 'Password must be at least 6 characters long';
        } else {
          delete newFieldErrors.password;
          // Also validate confirm password if it exists
          if (formData.confirmPassword && formData.confirmPassword !== value) {
            newFieldErrors.confirmPassword = 'Passwords do not match';
          } else if (formData.confirmPassword) {
            delete newFieldErrors.confirmPassword;
          }
        }
        break;
      case 'confirmPassword':
        if (!value) {
          newFieldErrors.confirmPassword = 'Please confirm your password';
        } else if (value !== formData.password) {
          newFieldErrors.confirmPassword = 'Passwords do not match';
        } else {
          delete newFieldErrors.confirmPassword;
        }
        break;
    }
    
    setFieldErrors(newFieldErrors);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccess("");
    setFieldErrors({});

    // Client-side validation with field-specific errors
    const errors: {[key: string]: string} = {};
    
    if (!formData.name.trim()) {
      errors.name = 'Name is required';
    }
    
    if (formData.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email.trim())) {
      errors.email = 'Please enter a valid email address, or leave it empty';
    }
    
    if (!formData.mobile.trim()) {
      errors.mobile = 'Mobile number is required';
    } else if (!/^\d{10}$/.test(formData.mobile.replace(/\D/g, ''))) {
      errors.mobile = 'Please enter a valid 10-digit mobile number';
    }
    
    if (!formData.password) {
      errors.password = 'Password is required';
    } else if (formData.password.length < 6) {
      errors.password = 'Password must be at least 6 characters long';
    }
    
    if (!formData.confirmPassword) {
      errors.confirmPassword = 'Please confirm your password';
    } else if (formData.password !== formData.confirmPassword) {
      errors.confirmPassword = 'Passwords do not match';
    }

    if (!formData.gender) {
      errors.gender = 'Please select your gender';
    }

    const dobProblem = dobError(formData.dateOfBirth, { required: true });
    if (dobProblem) {
      errors.dateOfBirth = dobProblem;
    }
    
    if (isHomeClub && !formData.preferredSport) {
      errors.preferredSport = 'Please select your preferred sport';
    }
    
    if (isHomeClub && !formData.preferredTimeSlot) {
      errors.preferredTimeSlot = 'Please select your preferred time slot';
    }
    
    if (!formData.subscriptionType) {
      errors.subscriptionType = 'Please select a subscription type';
    }
    
    if (!formData.champType) {
      errors.champType = 'Please select your champion type';
    }
    
    if (!formData.subscribed) {
      errors.subscribed = 'Please select subscription status';
    }
    
    // Make preferred slots mandatory
    if (isHomeClub && !formData.preferredTimeSlot) {
      errors.preferredTimeSlot = 'Please select a preferred time slot';
    }

    // Court selection is only required for Shuttle Badminton
    if (formData.preferredSport === "Shuttle Badminton" && !formData.selectedCourt) {
      errors.selectedCourt = 'Please select a court for Shuttle Badminton';
    }

    // If there are field errors, set them and scroll to first error
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setLoading(false);
      // Scroll to first error field
      const firstErrorField = Object.keys(errors)[0];
      setTimeout(() => scrollToField(firstErrorField), 100);
      return;
    }

    const subscriptionAmount = calculateMembershipPrice(settings, formData);

    const subscriptionEndDate = calculateEndDate(formData.subscriptionType);

    try {
      console.log('📝 Submitting registration:', {
        name: formData.name,
        email: formData.email.trim(),
        mobile: formData.mobile,
        subscribed: formData.subscribed,
        subscriptionType: formData.subscriptionType,
        subscriptionAmount: subscriptionAmount
      });
      
      const response = await fetch("/api/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...formData,
          club,
          mode: isHomeClub ? formData.mode : "fixed",
          coachingProgram: programFor(settings, formData).key,
          subscriptionAmount,
          subscriptionEndDate,
          ...(atDesk && formData.subscribed === "yes" && feePaid === "no" && { feePaid: false }),
        }),
      });

      console.log('📡 Registration response status:', response.status);
      
      const data = await response.json();
      
      console.log('📊 Registration response data:', data);

      if (!response.ok) {
        console.error('❌ Registration failed:', data.message);
        throw new Error(data.message || "Registration failed");
      }

      console.log('✅ Registration successful!');
      
      const champIdMessage = data.user?.champId ? ` Your Champion ID is: ${data.user.champId}` : '';
      rememberClub(club);
      setSuccess(`Registration successful! Welcome to ${clubInfo?.name || "Sathiyan Sports"}.${champIdMessage} You can now login with your mobile number and password.`);
      setShowSuccessPopup(true);
      setFeePaid("yes"); // the next registration starts from "received", as before
      setFormData({
        name: "",
        email: "",
        mobile: "",
        password: "",
        confirmPassword: "",
        gender: "",
        dateOfBirth: "",
        champType: "",
        subscribed: "no",
        preferredSport: "",
        preferredTimeSlot: "",
        selectedCourt: "",
        subscriptionType: "",
        coachingProgram: "",
        role: "customer",
        comments: "",
        mode: "",
        height: "",
        weight: "",
        bmi: "",
      });
      setCourtAvailability(null);
      setAvailabilityMessage("");
    } catch (err: any) {
      console.error('❌ Registration error:', err);
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Container maxWidth="sm" sx={{ py: 4 }}>
      <Paper elevation={3} sx={{ p: 4, borderRadius: 2 }}>
        <Typography 
          variant="h4" 
          gutterBottom 
          align="center"
          sx={{
            fontWeight: 800,
            color: "primary.main",
            mb: 4,
          }}
        >
          Register for Membership
        </Typography>

        {/* Club first: it decides the programmes and fees below (fixed on a club's own site) */}
        {tenant.isDefault && (
        <FormControl fullWidth margin="normal">
          <InputLabel>Club</InputLabel>
          <Select value={clubs.some((c) => c.slug === club) ? club : DEFAULT_CLUB} label="Club" onChange={(e) => setClub(String(e.target.value))}>
            {clubs.map((c) => (
              <MenuItem key={c.slug} value={c.slug}>
                {c.name}
                {c.city ? ` · ${c.city}` : ""}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        )}

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        {success && (
          <Alert severity="success" sx={{ mb: 2 }}>
            {success}
          </Alert>
        )}

        <Box component="form" onSubmit={handleSubmit} noValidate>
          <TextField
            margin="normal"
            required
            fullWidth
            label="Name"
            name="name"
            value={formData.name}
            onChange={(e) => {
              setFormData({ ...formData, name: e.target.value });
              validateField('name', e.target.value);
            }}
            error={!!fieldErrors.name}
            helperText={fieldErrors.name}
          />
          
          <TextField
            margin="normal"
            fullWidth
            label="Email (optional)"
            type="email"
            name="email"
            value={formData.email}
            onChange={(e) => {
              setFormData({ ...formData, email: e.target.value });
              validateField('email', e.target.value);
            }}
            error={!!fieldErrors.email}
            helperText={fieldErrors.email || "Optional — you sign in with your mobile number"}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Email color="primary" />
                </InputAdornment>
              ),
            }}
            placeholder="Leave empty if you don't use email"
          />
          
          <TextField
            margin="normal"
            required
            fullWidth
            label="Mobile Number"
            name="mobile"
            value={formData.mobile}
            onChange={(e) => {
              setFormData({ ...formData, mobile: e.target.value });
              validateField('mobile', e.target.value);
            }}
            error={!!fieldErrors.mobile}
            helperText={fieldErrors.mobile || "Family members can share the same mobile number"}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Phone color="primary" />
                </InputAdornment>
              ),
            }}
            placeholder="Enter your 10-digit mobile number"
          />
          
          <TextField
            margin="normal"
            required
            fullWidth
            label="Password"
            type={showPassword ? "text" : "password"}
            name="password"
            value={formData.password}
            onChange={(e) => {
              setFormData({ ...formData, password: e.target.value });
              validateField('password', e.target.value);
            }}
            error={!!fieldErrors.password}
            helperText={fieldErrors.password}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Lock color="primary" />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    onClick={() => setShowPassword(!showPassword)}
                    edge="end"
                  >
                    {showPassword ? <VisibilityOff /> : <Visibility />}
                  </IconButton>
                </InputAdornment>
              ),
            }}
            placeholder="Enter your password (min 6 characters)"
          />
          
          <TextField
            margin="normal"
            required
            fullWidth
            label="Confirm Password"
            type={showConfirmPassword ? "text" : "password"}
            name="confirmPassword"
            value={formData.confirmPassword}
            onChange={(e) => {
              setFormData({ ...formData, confirmPassword: e.target.value });
              validateField('confirmPassword', e.target.value);
            }}
            error={!!fieldErrors.confirmPassword}
            helperText={fieldErrors.confirmPassword}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Lock color="primary" />
                </InputAdornment>
              ),
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    edge="end"
                  >
                    {showConfirmPassword ? <VisibilityOff /> : <Visibility />}
                  </IconButton>
                </InputAdornment>
              ),
            }}
            placeholder="Confirm your password"
          />

          {/* Gender Selection */}
          <FormControl fullWidth margin="normal" required error={!!fieldErrors.gender}>
            <FormLabel component="legend" data-field="gender">Gender</FormLabel>
            <RadioGroup
              row
              value={formData.gender}
              onChange={(e) => {
                const gender = e.target.value;
                const suggested = champTypeForDob(formData.dateOfBirth, gender);
                setFormData({ ...formData, gender, ...(suggested && { champType: suggested }) });
                if (fieldErrors.gender) {
                  const newErrors = { ...fieldErrors };
                  delete newErrors.gender;
                  setFieldErrors(newErrors);
                }
              }}
            >
              <FormControlLabel value="male" control={<Radio />} label="Male" />
              <FormControlLabel value="female" control={<Radio />} label="Female" />
              <FormControlLabel value="other" control={<Radio />} label="Other" />
            </RadioGroup>
            {fieldErrors.gender && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                {fieldErrors.gender}
              </Typography>
            )}
            
          </FormControl>

          {/* Date of birth: the age picks the champion type (under 18 kids, 40+ veteran, women 18+ ladies) */}
          {(() => {
            const age = ageSummary(formData.dateOfBirth, formData.gender);
            return (
              <TextField
                margin="normal"
                required
                fullWidth
                label="Date of birth"
                name="dateOfBirth"
                type="date"
                value={formData.dateOfBirth}
                onChange={(e) => {
                  const dateOfBirth = e.target.value;
                  const suggested = champTypeForDob(dateOfBirth, formData.gender);
                  setFormData({ ...formData, dateOfBirth, ...(suggested && { champType: suggested }) });
                  if (fieldErrors.dateOfBirth || (suggested && fieldErrors.champType)) {
                    const newErrors = { ...fieldErrors };
                    delete newErrors.dateOfBirth;
                    if (suggested) delete newErrors.champType;
                    setFieldErrors(newErrors);
                  }
                }}
                InputLabelProps={{ shrink: true }}
                inputProps={{ max: todayIST(), "data-field": "dateOfBirth", "aria-label": "Date of birth" }}
                InputProps={age ? {
                  endAdornment: (
                    <InputAdornment position="end">
                      <Chip size="small" color={age.champType === "kids" ? "primary" : age.champType === "ladies" ? "success" : age.champType === "veteran" ? "warning" : "secondary"} label={age.label} data-testid="dob-category" />
                    </InputAdornment>
                  ),
                } : undefined}
                error={!!fieldErrors.dateOfBirth}
                helperText={fieldErrors.dateOfBirth || (age ? `Category by age: ${age.label.split(" · ")[1]}` : "Picks the category: under 18 is kids coaching, 40 and above veteran")}
              />
            );
          })()}

          {/* Champion Type Selection */}
          <FormControl fullWidth margin="normal" required error={!!fieldErrors.champType}>
            <InputLabel data-field="champType">Champion Type</InputLabel>
            <Select
              value={formData.champType}
              label="Champion Type"
              onChange={(e) => {
                setFormData({ ...formData, champType: e.target.value });
                if (fieldErrors.champType) {
                  const newErrors = { ...fieldErrors };
                  delete newErrors.champType;
                  setFieldErrors(newErrors);
                }
              }}
            >
              <MenuItem value="kids">Kids</MenuItem>
              <MenuItem value="adult">Adult</MenuItem>
              <MenuItem value="veteran">Veteran</MenuItem>
              <MenuItem value="ladies">Ladies</MenuItem>
            </Select>
            {fieldErrors.champType && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                {fieldErrors.champType}
              </Typography>
            )}
          </FormControl>

          {/* Subscribed Selection */}
          <FormControl fullWidth margin="normal" required error={!!fieldErrors.subscribed}>
            <InputLabel data-field="subscribed">Subscribed</InputLabel>
            <Select
              value={formData.subscribed}
              label="Subscribed"
              onChange={(e) => {
                setFormData({ ...formData, subscribed: e.target.value });
                if (fieldErrors.subscribed) {
                  const newErrors = { ...fieldErrors };
                  delete newErrors.subscribed;
                  setFieldErrors(newErrors);
                }
              }}
            >
              <MenuItem value="no">No</MenuItem>
              <MenuItem value="yes">Yes</MenuItem>
            </Select>
            {fieldErrors.subscribed && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                {fieldErrors.subscribed}
              </Typography>
            )}
          </FormControl>

          {/* At the desk: was the fee received? Only then is it recorded as money */}
          {atDesk && formData.subscribed === "yes" && (
            <FormControl fullWidth margin="normal" data-testid="fee-paid">
              <InputLabel>Fee received?</InputLabel>
              <Select
                value={feePaid}
                label="Fee received?"
                onChange={(e) => setFeePaid(e.target.value as "yes" | "no")}
                inputProps={{ "aria-label": "Fee received" }}
              >
                <MenuItem value="yes">Yes, received now</MenuItem>
                <MenuItem value="no">Not yet, to be collected</MenuItem>
              </Select>
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                {feePaid === "yes"
                  ? "The fee is recorded as paid today and counted on the Money page."
                  : "Nothing is recorded as paid. The member is listed under Due on the fee board until the payment is entered there."}
              </Typography>
            </FormControl>
          )}

          {/* Height, Weight, BMI Section */}
          <Typography variant="h6" sx={{ mt: 3, mb: 2, color: 'primary.main' }}>
            Optional Health Information
          </Typography>
          
          <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
            <TextField
              margin="normal"
              label="Height (cm)"
              name="height"
              type="number"
              value={formData.height}
              onChange={(e) => handleHeightWeightChange('height', e.target.value)}
              InputProps={{
                inputProps: { min: 50, max: 300 }
              }}
              helperText="Enter height in centimeters"
              sx={{ flex: 1 }}
            />
            
            <TextField
              margin="normal"
              label="Weight (kg)"
              name="weight"
              type="number"
              value={formData.weight}
              onChange={(e) => handleHeightWeightChange('weight', e.target.value)}
              InputProps={{
                inputProps: { min: 10, max: 300 }
              }}
              helperText="Enter weight in kilograms"
              sx={{ flex: 1 }}
            />
            
            <TextField
              margin="normal"
              label="BMI"
              name="bmi"
              value={formData.bmi}
              InputProps={{
                readOnly: true,
              }}
              helperText="Calculated automatically"
              sx={{ flex: 1 }}
            />
          </Box>

          {isHomeClub && (
          <>
          {/* Sport Selection */}
          <FormControl fullWidth margin="normal" required error={!!fieldErrors.preferredSport}>
            <InputLabel data-field="preferredSport">Preferred Sport</InputLabel>
            <Select
              value={formData.preferredSport}
              label="Preferred Sport"
              onChange={(e) => {
                // the coaching programme follows the sport until the member picks one themselves
                setFormData({ ...formData, preferredSport: e.target.value, coachingProgram: "" });
                setCourtAvailability(null);
                if (fieldErrors.preferredSport) {
                  const newErrors = { ...fieldErrors };
                  delete newErrors.preferredSport;
                  setFieldErrors(newErrors);
                }
              }}
            >
              <MenuItem value="Cricket">Cricket</MenuItem>
              <MenuItem value="Football">Football</MenuItem>
              <MenuItem value="Shuttle Badminton">Shuttle Badminton</MenuItem>
              {CLASS_SPORTS.map((s) => (
                <MenuItem key={s} value={s}>{s}</MenuItem>
              ))}
              <MenuItem value="Functions and Events">Functions and Events</MenuItem>
            </Select>
            {fieldErrors.preferredSport && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                {fieldErrors.preferredSport}
              </Typography>
            )}
          </FormControl>

          {/* Training time: any number of 30-minute slots, picked like booking slots */}
          <MemberSlotSelect
            margin="normal"
            required
            value={formData.preferredTimeSlot}
            error={!!fieldErrors.preferredTimeSlot}
            helperText={fieldErrors.preferredTimeSlot || undefined}
            onChange={(value) => {
              setFormData({ ...formData, preferredTimeSlot: value });
              setCourtAvailability(null);
              setAvailabilityMessage("");
              if (fieldErrors.preferredTimeSlot) {
                const newErrors = { ...fieldErrors };
                delete newErrors.preferredTimeSlot;
                setFieldErrors(newErrors);
              }
            }}
          />

          {/* Court Availability Check for Shuttle Badminton */}
          {formData.preferredSport === "Shuttle Badminton" && formData.preferredTimeSlot && (
            <>
              <Box sx={{ mt: 2, mb: 2 }}>
                <Button
                  variant="outlined"
                  onClick={() => checkAvailability(formData.preferredTimeSlot)}
                  disabled={checkingAvailability || !formData.preferredTimeSlot}
                  sx={{ mr: 2 }}
                >
                  {checkingAvailability ? (
                    <>
                      <CircularProgress size={20} sx={{ mr: 1 }} />
                      Checking...
                    </>
                  ) : (
                    "Check Court Availability"
                  )}
                </Button>
              </Box>

              {availabilityMessage && (
                <Box sx={{ mb: 2 }}>
                  <Alert
                    severity={courtAvailability?.availableCourts?.some((c: any) => c.available) ? "success" : "warning"}
                    sx={{ mb: 1 }}
                  >
                    {availabilityMessage}
                  </Alert>

                  {courtAvailability?.availableCourts?.length > 0 && (
                    <Box sx={{ mt: 1 }}>
                      <Typography variant="caption" fontWeight="bold">
                        Members paid up for {courtAvailability.month || "this month"} at this time (up to {courtAvailability.capacity || 9} per court):
                      </Typography>
                      {courtAvailability.availableCourts.map((court: any) => (
                        <Box key={court.court} sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.5 }}>
                          <Typography variant="caption">
                            Court {court.court}:
                          </Typography>
                          <Typography
                            variant="caption"
                            color={court.full ? "error.main" : "success.main"}
                            data-testid={`court-${court.court}`}
                          >
                            {court.currentBookings} of {court.maxCapacity}
                            {court.full ? " · full" : ` · ${court.availableSlots} place${court.availableSlots === 1 ? "" : "s"} left`}
                          </Typography>
                        </Box>
                      ))}
                    </Box>
                  )}
                </Box>
              )}

              {courtAvailability?.suggestedCourts && courtAvailability.suggestedCourts.length > 0 && (
                <FormControl fullWidth margin="normal" required error={!!fieldErrors.selectedCourt}>
                  <InputLabel data-field="selectedCourt">Select Court</InputLabel>
                  <Select
                    value={formData.selectedCourt}
                    label="Select Court"
                    onChange={(e) => {
                      setFormData({ ...formData, selectedCourt: e.target.value });
                      if (fieldErrors.selectedCourt) {
                        const newErrors = { ...fieldErrors };
                        delete newErrors.selectedCourt;
                        setFieldErrors(newErrors);
                      }
                    }}
                  >
                    {courtAvailability.suggestedCourts.map((court: string) => {
                      const info = courtAvailability.availableCourts?.find((c: any) => c.court === court);
                      return (
                        <MenuItem key={court} value={court} disabled={Boolean(info?.full)}>
                          Court {court}{info ? ` · ${info.currentBookings} of ${info.maxCapacity}${info.full ? " (full)" : ""}` : ""}
                        </MenuItem>
                      );
                    })}
                  </Select>
                  {fieldErrors.selectedCourt ? (
                    <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                      {fieldErrors.selectedCourt}
                    </Typography>
                  ) : (
                    <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
                      {courtAvailability.availableCourts?.length && courtAvailability.availableCourts.every((c: any) => c.full)
                        ? "All courts are full at this time this month — pick another time slot or WhatsApp us."
                        : `Counts members paid up for ${courtAvailability.month || "this month"} · a court takes ${courtAvailability.capacity || 9}`}
                    </Typography>
                  )}
                </FormControl>
              )}
            </>
          )}

          </>
          )}

          {/* Coaching programme — shown once a sport is chosen, defaulting to that sport's programme */}
          {formData.preferredSport && (
          <FormControl fullWidth margin="normal">
            <InputLabel>Coaching programme</InputLabel>
            <Select
              value={programFor(settings, formData).key}
              label="Coaching programme"
              onChange={(e) => setFormData({ ...formData, coachingProgram: e.target.value })}
              MenuProps={{ PaperProps: { sx: { maxWidth: "calc(100vw - 32px)" } } }}
            >
              {settings.membership.programs.map((p) => (
                <MenuItem key={p.key} value={p.key} sx={{ whiteSpace: "normal" }}>
                  {programLabel(p, formData.champType)} — ₹{programMonthlyFee(p, formData.champType, formData.gender).toLocaleString("en-IN")}/month
                </MenuItem>
              ))}
            </Select>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
              {feeCategoryLabel(formData.champType, formData.gender)} rate per month. Change it if you are joining a different programme.
            </Typography>
          </FormControl>
          )}

          {/* Mode Field - Moved before subscription type */}
          {isHomeClub && (
          <FormControl fullWidth margin="normal" required error={!!fieldErrors.mode}>
            <InputLabel data-field="mode">Mode</InputLabel>
            <Select
              value={formData.mode}
              label="Mode"
              onChange={(e) => {
                setFormData({ ...formData, mode: e.target.value });
                if (fieldErrors.mode) {
                  const newErrors = { ...fieldErrors };
                  delete newErrors.mode;
                  setFieldErrors(newErrors);
                }
              }}
            >
              <MenuItem value="fixed">Fixed timing</MenuItem>
              <MenuItem value="flexible">Flexible timing{flexiblePerMonth > 0 ? ` - additional ₹${flexiblePerMonth}/month` : ""}</MenuItem>
            </Select>
            {fieldErrors.mode && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                {fieldErrors.mode}
              </Typography>
            )}
          </FormControl>
          )}

          {/* Subscription Type Selection */}
          <FormControl fullWidth margin="normal" required error={!!fieldErrors.subscriptionType}>
            <InputLabel data-field="subscriptionType">Subscription Type</InputLabel>
            <Select
              value={formData.subscriptionType}
              label="Subscription Type"
              onChange={(e) => {
                setFormData({ ...formData, subscriptionType: e.target.value });
                if (fieldErrors.subscriptionType) {
                  const newErrors = { ...fieldErrors };
                  delete newErrors.subscriptionType;
                  setFieldErrors(newErrors);
                }
              }}
            >
              <MenuItem value="monthly">
                Monthly - ₹{getPriceWithSurcharge(getCurrentPrices().monthly, flexibleSurcharge("monthly"))}
                {formData.mode === 'flexible' && flexiblePerMonth > 0 && ` (includes ₹${flexibleSurcharge("monthly")} flexible surcharge)`}
              </MenuItem>
              <MenuItem value="quarterly">
                Quarterly - ₹{getPriceWithSurcharge(getCurrentPrices().quarterly, flexibleSurcharge("quarterly"))}
                {formData.mode === 'flexible' && flexiblePerMonth > 0 && ` (includes ₹${flexibleSurcharge("quarterly")} flexible surcharge)`}
              </MenuItem>
              <MenuItem value="half yearly">
                Half Yearly - ₹{getPriceWithSurcharge(getCurrentPrices()["half yearly"], flexibleSurcharge("half yearly"))}
                {formData.mode === 'flexible' && flexiblePerMonth > 0 && ` (includes ₹${flexibleSurcharge("half yearly")} flexible surcharge)`}
              </MenuItem>
              <MenuItem value="yearly">
                Yearly - ₹{getPriceWithSurcharge(getCurrentPrices().yearly, flexibleSurcharge("yearly"))}
                {formData.mode === 'flexible' && flexiblePerMonth > 0 && ` (includes ₹${flexibleSurcharge("yearly")} flexible surcharge)`}
              </MenuItem>
            </Select>
            {fieldErrors.subscriptionType && (
              <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                {fieldErrors.subscriptionType}
              </Typography>
            )}
          </FormControl>

          {/* Comments Field */}
          <TextField
            fullWidth
            margin="normal"
            label="Comments"
            name="comments"
            value={formData.comments}
            onChange={(e) => setFormData({ ...formData, comments: e.target.value })}
            multiline
            rows={3}
            placeholder="Any additional comments or notes..."
            error={!!fieldErrors.comments}
            helperText={fieldErrors.comments}
          />

          <Button
            type="submit"
            fullWidth
            variant="contained"
            sx={{ mt: 3, mb: 2 }}
            disabled={loading}
          >
            {loading ? <CircularProgress size={24} /> : "Register"}
          </Button>

          <Box sx={{ textAlign: "center", mt: 2 }}>
            <Typography variant="body2">
              Already have an account?{" "}
              <MuiLink component={Link} href="/auth/login" color="primary">
                Sign in here
              </MuiLink>
            </Typography>
          </Box>
        </Box>
      </Paper>

      {/* Registration Success Popup */}
      <RegistrationSuccessPopup
        open={showSuccessPopup}
        onClose={() => setShowSuccessPopup(false)}
        userName={formData.name}
      />
    </Container>
  );
};
