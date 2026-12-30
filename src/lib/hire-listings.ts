const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

/** Bus hire listings — a classifieds board, deliberately separate from the
 * booking system (see BusConnect-api/supabase/migrations/0088 & 0090).
 * Field names match the DB row directly (snake_case), same convention as
 * TripManifest etc. elsewhere in this file's siblings. */
export interface HireListing {
  id: string;
  posted_by: string;
  title: string;
  description: string | null;
  bus_type: string;
  condition: string | null;
  seat_count: number;
  is_ac: boolean;
  bus_model: string | null;
  manufacturing_year: number | null;
  features: string[];
  price_amount: number;
  price_type: string;
  min_hire_duration: string | null;
  area: string | null;
  suitable_for: string[];
  province: string;
  district: string;
  city: string;
  contact_name: string;
  contact_phone: string;
  contact_whatsapp: string | null;
  preferred_contact_method: string | null;
  driver_included: string | null;
  images: string[];
  moderation_status: "pending" | "approved" | "rejected";
  is_archived: boolean;
  created_at: string;
}

/** Shared value/label vocabulary for every picker/select in the post form —
 * kept here so the post form, browse cards, and detail screen all show the
 * same labels for the same underlying value. */
export const HIRE_BUS_TYPES: { value: string; label: string }[] = [
  { value: "mini_bus", label: "Mini Bus" },
  { value: "midi_bus", label: "Midi Bus" },
  { value: "standard_bus", label: "Standard Bus" },
  { value: "luxury_coach", label: "Luxury Coach" },
  { value: "super_luxury_coach", label: "Super Luxury Coach" },
  { value: "double_decker", label: "Double-Decker" },
  { value: "other", label: "Other" },
];

export const HIRE_CONDITIONS: { value: string; label: string }[] = [
  { value: "new", label: "New" },
  { value: "good", label: "Good" },
  { value: "average", label: "Average" },
];

export const HIRE_PRICE_TYPES: { value: string; label: string }[] = [
  { value: "per_day", label: "Per Day" },
  { value: "per_trip", label: "Per Trip" },
  { value: "per_km", label: "Per Km" },
  { value: "negotiable", label: "Negotiable" },
];

export const HIRE_DRIVER_OPTIONS: { value: string; label: string }[] = [
  { value: "included", label: "Driver included" },
  { value: "not_included", label: "Driver not included" },
  { value: "on_request", label: "Driver available on request" },
];

export const HIRE_CONTACT_METHODS: { value: string; label: string }[] = [
  { value: "call", label: "Call" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "both", label: "Both" },
];

export const HIRE_FEATURES: { value: string; label: string }[] = [
  { value: "air_conditioning", label: "Air Conditioning" },
  { value: "reclining_seats", label: "Reclining Seats" },
  { value: "audio_system", label: "Audio System" },
  { value: "tv", label: "TV" },
  { value: "usb_charging", label: "USB Charging" },
  { value: "wifi", label: "Wi-Fi" },
  { value: "luggage_space", label: "Luggage Space" },
  { value: "toilet", label: "Toilet" },
  { value: "microphone", label: "Microphone" },
  { value: "curtains", label: "Curtains" },
  { value: "sleeper_seats", label: "Sleeper Seats" },
];

export const HIRE_SUITABLE_FOR: { value: string; label: string }[] = [
  { value: "tours", label: "Tours" },
  { value: "weddings", label: "Weddings" },
  { value: "school_trips", label: "School/University Trips" },
  { value: "corporate_events", label: "Corporate Events" },
  { value: "airport_transfers", label: "Airport Transfers" },
  { value: "sports_events", label: "Sports Events" },
  { value: "private_events", label: "Private Events" },
  { value: "other", label: "Other" },
];

/** Sri Lanka's 9 provinces, each with their districts — used for the
 * cascading Province -> District picker. */
export const HIRE_PROVINCE_DISTRICTS: { province: string; districts: string[] }[] = [
  { province: "Western", districts: ["Colombo", "Gampaha", "Kalutara"] },
  { province: "Central", districts: ["Kandy", "Matale", "Nuwara Eliya"] },
  { province: "Southern", districts: ["Galle", "Matara", "Hambantota"] },
  { province: "Northern", districts: ["Jaffna", "Kilinochchi", "Mannar", "Vavuniya", "Mullaitivu"] },
  { province: "Eastern", districts: ["Trincomalee", "Batticaloa", "Ampara"] },
  { province: "North Western", districts: ["Kurunegala", "Puttalam"] },
  { province: "North Central", districts: ["Anuradhapura", "Polonnaruwa"] },
  { province: "Uva", districts: ["Badulla", "Monaragala"] },
  { province: "Sabaragamuwa", districts: ["Ratnapura", "Kegalle"] },
];
export const HIRE_PROVINCES: string[] = HIRE_PROVINCE_DISTRICTS.map((p) => p.province);

function formatFrom(list: { value: string; label: string }[], value: string | null): string | null {
  return list.find((t) => t.value === value)?.label ?? value;
}

export const formatBusType = (v: string | null) => formatFrom(HIRE_BUS_TYPES, v);
export const formatCondition = (v: string | null) => formatFrom(HIRE_CONDITIONS, v);
export const formatPriceType = (v: string | null) => formatFrom(HIRE_PRICE_TYPES, v);
export const formatDriverIncluded = (v: string | null) => formatFrom(HIRE_DRIVER_OPTIONS, v);
export const formatContactMethod = (v: string | null) => formatFrom(HIRE_CONTACT_METHODS, v);
export const formatFeature = (v: string) => formatFrom(HIRE_FEATURES, v) ?? v;
export const formatSuitableFor = (v: string) => formatFrom(HIRE_SUITABLE_FOR, v) ?? v;

/** e.g. "LKR 15,000 / Per Day" */
export function formatPrice(amount: number, priceType: string): string {
  const formatted = `LKR ${amount.toLocaleString("en-LK")}`;
  if (priceType === "negotiable") return `${formatted} (Negotiable)`;
  return `${formatted} / ${formatPriceType(priceType) ?? priceType}`;
}

/** Which contact buttons a listing's detail page should show. No
 * preference set (older listings) keeps the old behavior of showing
 * whichever contact info exists. A preference that needs WhatsApp but has
 * no WhatsApp number on file falls back to Call rather than showing a
 * dead button. */
export function getContactVisibility(listing: {
  contact_whatsapp: string | null;
  preferred_contact_method: string | null;
}): { showCall: boolean; showWhatsapp: boolean } {
  const hasWhatsapp = !!listing.contact_whatsapp;
  switch (listing.preferred_contact_method) {
    case "call":
      return { showCall: true, showWhatsapp: false };
    case "whatsapp":
      return hasWhatsapp ? { showCall: false, showWhatsapp: true } : { showCall: true, showWhatsapp: false };
    case "both":
      return { showCall: true, showWhatsapp: hasWhatsapp };
    default:
      return { showCall: true, showWhatsapp: hasWhatsapp };
  }
}

/** Public read under RLS (0092: moderation_status = 'approved' and not
 * is_archived, or posted_by = auth.uid()) — same direct-Supabase-read
 * pattern as listLocations(). Only ever shows approved, non-archived
 * listings; a signed-out browser sees the same thing. */
export async function listHireListings(): Promise<HireListing[]> {
  try {
    const res = await fetch(`${API_BASE}/public/hire-listings`);
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("listHireListings:", (e as Error).message);
    return [];
  }
}

export async function getHireListing(id: string): Promise<HireListing | null> {
  try {
    const res = await fetch(`${API_BASE}/public/hire-listings/${id}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("getHireListing:", (e as Error).message);
    return null;
  }
}

/** The signed-in user's own listings, any status. */
export async function listMyHireListings(accessToken: string): Promise<HireListing[]> {
  try {
    const res = await fetch(`${API_BASE}/hire-listings/mine`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("listMyHireListings:", (e as Error).message);
    return [];
  }
}
