/**
 * "My tickets" — via BusConnect-api's GET /bookings (BookingsService#listMine),
 * replacing the old direct-Supabase read (RLS restricted bookings/tickets to
 * the signed-in user's own rows; that's now enforced by the endpoint itself
 * via the caller's JWT). QR codes are rendered client-side from
 * qr_signature via react-native-qrcode-svg.
 */
import { listMyBookingsRaw } from "./api";

export interface MyBooking {
  id: string;
  tripId: string;
  fromStopId: string;
  fromStopName: string | null;
  code: string;
  seats: string[];
  amount: number;
  refundedSeats: string[];
  refundedAmount: number;
  status: string;
  createdAt: string;
  departAt: string | null;
  tripStatus: string | null;
  routeName: string | null;
  operatorName: string;
  operatorLogo: string | null;
  busType: string | null;
  busClass: string | null;
  regNo: string | null;
  qrSignature: string | null;
  ticketStatus: string | null;
  locationSharing: boolean;
}

export async function listMyBookings(accessToken: string): Promise<MyBooking[]> {
  // Unpaid bookings (pending/reserved_unpaid) never surface here — a
  // booking only belongs in "my tickets" once it's confirmed or explicitly
  // cancelled (enforced by the endpoint itself).
  const rows = await listMyBookingsRaw(accessToken);

  // Arrived+boarded bookings used to be hidden here once fully scanned.
  // They now stay visible as trip history so a passenger can rate the trip
  // — see the reviews feature.
  return rows.map((b) => {
    const ticket = b.tickets?.[0];
    return {
      id: b.id,
      tripId: b.trip.id,
      fromStopId: b.from_stop_id,
      fromStopName: b.from_stop?.location?.name_en ?? null,
      code: b.id.slice(0, 6).toUpperCase(),
      seats: b.seats,
      amount: Number(b.amount),
      refundedSeats: b.refunded_seats ?? [],
      refundedAmount: Number(b.refunded_amount ?? 0),
      status: b.status,
      createdAt: b.created_at,
      departAt: b.trip?.depart_at ?? null,
      tripStatus: b.trip?.status ?? null,
      routeName: b.trip?.route?.name ?? null,
      operatorName: b.trip?.bus?.operator?.name ?? "Trip",
      operatorLogo: b.trip?.bus?.operator?.logo_url ?? null,
      busType: b.trip?.bus?.bus_type?.name ?? null,
      busClass: b.trip?.bus?.bus_type?.class ?? null,
      regNo: b.trip?.bus?.reg_no ?? null,
      qrSignature:
        b.status === "confirmed" ? (ticket?.qr_signature ?? null) : null,
      ticketStatus: ticket?.status ?? null,
      locationSharing: b.trip?.location_sharing ?? false,
    };
  });
}
