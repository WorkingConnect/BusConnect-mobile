const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

export interface Location {
  id: string;
  name_en: string;
  name_si: string | null;
  name_ta: string | null;
}

/**
 * The bookable location catalog, via BusConnect-api's /public/locations
 * (list_bookable_locations(), 0084) — replaces the old direct-Supabase
 * read, so the From/To pickers only ever offer stops that are actually on
 * a route with a currently bookable trip.
 */
export async function listLocations(): Promise<Location[]> {
  try {
    const res = await fetch(`${API_BASE}/public/locations`);
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("listLocations:", (e as Error).message);
    return [];
  }
}
