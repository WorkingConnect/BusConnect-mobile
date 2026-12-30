const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

export type OfferTheme = "amber" | "yellow" | "pink" | "blue" | "green";

export interface Offer {
  id: string;
  title: string;
  code: string;
  validTill: string;
  terms: string[];
  theme: OfferTheme;
  imageUrl: string | null;
}

/**
 * Offers for the home screen's "Offers for you" carousel — via
 * BusConnect-api's /public/offers, replacing the old direct-Supabase read.
 * Display-only: copying a code doesn't validate or apply a discount
 * anywhere in the booking flow on its own.
 */
export async function listOffers(): Promise<Offer[]> {
  try {
    const res = await fetch(`${API_BASE}/public/offers`);
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("listOffers: could not load offers —", (e as Error).message);
    return [];
  }
}

export function formatValidTill(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { day: "numeric", month: "short" });
}
