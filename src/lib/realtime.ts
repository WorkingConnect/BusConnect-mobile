import { io, type Socket } from "socket.io-client";

const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";
// The API mounts REST routes under /api but the Socket.IO gateway is a
// separate namespace off the bare origin — strip the /api suffix.
const SOCKET_ORIGIN = API_BASE.replace(/\/api\/?$/, "");

let socket: Socket | null = null;

/** Lazily-created, shared Socket.IO connection to BusConnect-api's realtime
 *  gateway — replaces the old Supabase Realtime client. */
function getSocket(): Socket {
  if (!socket) {
    socket = io(`${SOCKET_ORIGIN}/realtime`, { transports: ["websocket"] });
  }
  return socket;
}

/** Subscribes to `event` on `room` for the lifetime of the caller's effect —
 *  joins on mount, leaves + unsubscribes on cleanup. Room names match the
 *  old Supabase channel names 1:1 (e.g. `seat_holds:${tripId}`). */
export function subscribeToRoom(room: string, event: string, onEvent: () => void): () => void {
  const s = getSocket();
  s.emit("join", room);
  s.on(event, onEvent);
  return () => {
    s.off(event, onEvent);
    s.emit("leave", room);
  };
}
