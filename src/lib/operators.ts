const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

export interface OperatorSummary {
  id: string;
  name: string;
  logoUrl: string | null;
  rating: number;
  reliabilityScore: number;
}

export interface FleetGroup {
  busTypeId: string;
  name: string;
  class: string;
  seatCount: number;
  busCount: number;
  amenities: string[];
  imageUrl: string | null;
}

export interface OperatorRoute {
  routeCardId: string | null;
  routeId: string;
  name: string;
  imageUrl: string | null;
  durationMinutes: number | null;
  todayCount: number;
  nextDateIso: string | null;
  minFare: number | null;
  departureTime: string | null;
  arrivalTime: string | null;
}

export interface OperatorProfile {
  id: string;
  name: string;
  logoUrl: string | null;
  rating: number;
  reliabilityScore: number;
  fleet: FleetGroup[];
  routes: OperatorRoute[];
  citiesServed: number;
}

/**
 * Active operators for the homepage directory, and one operator's public
 * profile — both computed server-side by BusConnect-api's PublicService
 * (fleet grouping, per-route schedule stats) via /public/operators,
 * replacing the old direct-Supabase reads.
 */
export async function listActiveOperators(): Promise<OperatorSummary[]> {
  try {
    const res = await fetch(`${API_BASE}/public/operators`);
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("listActiveOperators: falling back to empty list —", (e as Error).message);
    return [];
  }
}

export async function getOperatorProfile(operatorId: string): Promise<OperatorProfile | null> {
  try {
    const res = await fetch(`${API_BASE}/public/operators/${operatorId}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("getOperatorProfile: could not load operator —", (e as Error).message);
    return null;
  }
}
