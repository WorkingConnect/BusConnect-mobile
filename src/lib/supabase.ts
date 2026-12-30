import * as SecureStore from "expo-secure-store";
import { decodeTokenUnsafe, isExpired } from "./jwt";

const ACCESS_KEY = "bc-access-token";
const REFRESH_KEY = "bc-refresh-token";
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api";

export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  user_metadata: Record<string, unknown>;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  user: AuthUser;
}

function sessionFromTokens(accessToken: string, refreshToken: string): Session {
  const claims = decodeTokenUnsafe(accessToken);
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    user: { id: claims?.sub ?? "", email: null, phone: null, user_metadata: {} },
  };
}

interface ApiResult<T> {
  data: T | null;
  error: { message: string } | null;
}

async function apiPost<T>(path: string, body: unknown, accessToken?: string): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { data: null, error: { message: json.message ?? res.statusText } };
    return { data: json as T, error: null };
  } catch (e) {
    return { data: null, error: { message: (e as Error).message } };
  }
}

type AuthChangeListener = (session: Session | null) => void;
const listeners = new Set<AuthChangeListener>();
function broadcastAuthChange(session: Session | null): void {
  for (const l of listeners) l(session);
}

async function persist(accessToken: string, refreshToken: string): Promise<Session> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEY, accessToken),
    SecureStore.setItemAsync(REFRESH_KEY, refreshToken),
  ]);
  const session = sessionFromTokens(accessToken, refreshToken);
  broadcastAuthChange(session);
  return session;
}

async function clear(): Promise<void> {
  await Promise.all([SecureStore.deleteItemAsync(ACCESS_KEY), SecureStore.deleteItemAsync(REFRESH_KEY)]);
  broadcastAuthChange(null);
}

/**
 * Replaces the @supabase/supabase-js client's `.auth` surface with one
 * backed by BusConnect-api's own JWT endpoints (see AuthController) — same
 * method names/shapes every screen already calls, so this file is the only
 * one that needed to change for most of them. Session tokens are small
 * enough (just a JWT header+claims each) that SecureStore's 2048-byte
 * per-key limit never comes close — the old ChunkedSecureStoreAdapter
 * existed only because a full Supabase session (nested user object +
 * provider tokens) could exceed it; not needed here.
 */
export const supabase = {
  auth: {
    async getSession(): Promise<{ data: { session: Session | null } }> {
      const [accessToken, refreshToken] = await Promise.all([
        SecureStore.getItemAsync(ACCESS_KEY),
        SecureStore.getItemAsync(REFRESH_KEY),
      ]);
      if (!accessToken || !refreshToken) return { data: { session: null } };

      const claims = decodeTokenUnsafe(accessToken);
      if (claims && !isExpired(claims)) {
        return { data: { session: sessionFromTokens(accessToken, refreshToken) } };
      }

      const { data } = await apiPost<{ accessToken: string; refreshToken: string }>("/auth/refresh", {
        refreshToken,
      });
      if (!data) {
        await clear();
        return { data: { session: null } };
      }
      await persist(data.accessToken, data.refreshToken);
      return { data: { session: sessionFromTokens(data.accessToken, data.refreshToken) } };
    },

    async getUser(): Promise<{ data: { user: AuthUser | null } }> {
      const { data } = await supabase.auth.getSession();
      return { data: { user: data.session?.user ?? null } };
    },

    async signInWithPassword({ phone, password }: { phone: string; password: string }) {
      const { data, error } = await apiPost<{ accessToken: string; refreshToken: string }>("/auth/login", {
        phone,
        password,
      });
      if (!data) return { data: { session: null, user: null }, error };
      const session = sessionFromTokens(data.accessToken, data.refreshToken);
      await persist(data.accessToken, data.refreshToken);
      return { data: { session, user: session.user }, error: null };
    },

    /** Re-verification OTP for an ALREADY-authenticated caller (delete
     *  account) — see AuthController#sendIdentityOtp. */
    async signInWithOtp({ phone: _phone }: { phone: string }) {
      const accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
      if (!accessToken) return { data: {}, error: { message: "Not signed in." } };
      const { error } = await apiPost<{ ok: true }>("/auth/identity/send-otp", {}, accessToken);
      return { data: {}, error };
    },

    async verifyOtp(params: { phone?: string; token?: string; type?: string }) {
      const code = params.token ?? "";
      const accessToken = await SecureStore.getItemAsync(ACCESS_KEY);
      if (accessToken) {
        const { error } = await apiPost<{ ok: true }>("/auth/identity/verify-otp", { otp: code }, accessToken);
        return { data: {}, error };
      }
      const { data, error } = await apiPost<{ accessToken: string; refreshToken: string; userId: string }>(
        "/auth/signup/verify",
        { phone: params.phone, otp: code },
      );
      if (!data) return { data: { session: null }, error };
      const session = sessionFromTokens(data.accessToken, data.refreshToken);
      await persist(data.accessToken, data.refreshToken);
      return { data: { session, user: session.user }, error: null };
    },

    async signUp({
      phone,
      password,
      options,
    }: {
      phone: string;
      password: string;
      options?: { data?: { full_name?: string; name?: string } };
    }) {
      const name = options?.data?.full_name ?? options?.data?.name ?? "";
      const { error } = await apiPost<{ userId: string }>("/auth/signup", { name, phone, password });
      return { data: {}, error };
    },

    async signOut() {
      await clear();
      return { error: null };
    },

    onAuthStateChange(cb: AuthChangeListener) {
      listeners.add(cb);
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
    },

    /** Not part of Supabase's shape — used by auth.tsx's AppState-triggered
     *  refresh. getSession() already refreshes transparently when read, so
     *  this just forces that read without the caller needing the session back. */
    async refreshIfNeeded(): Promise<void> {
      await supabase.auth.getSession();
    },
  },
};
