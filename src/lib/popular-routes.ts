const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

export interface PopularRoute {
  routeCardId: string | null;
  routeId: string;
  name: string;
  durationMinutes: number | null;
  tripCount: number;
  todayCount: number;
  nextDateIso: string | null;
  imageUrl: string | null;
  minFare: number | null;
}

/**
 * "Popular routes" for the homepage — ranking/grouping now computed
 * server-side by BusConnect-api's PublicService (popular_route_card_activity,
 * 0062) via /public/popular-routes, replacing the three separate
 * direct-Supabase reads this used to do on-device.
 */
export async function listPopularRoutes(limit?: number): Promise<PopularRoute[]> {
  try {
    const qs = limit != null ? `?limit=${limit}` : "";
    const res = await fetch(`${API_BASE}/public/popular-routes${qs}`);
    if (!res.ok) throw new Error(res.statusText);
    return await res.json();
  } catch (e) {
    console.error("listPopularRoutes: could not load popular routes —", (e as Error).message);
    return [];
  }
}

export function formatDuration(minutes: number | null): string {
  if (minutes == null) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
