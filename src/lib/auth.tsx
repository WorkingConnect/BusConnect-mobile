import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, InteractionManager } from "react-native";
import { supabase, type Session } from "./supabase";
import { registerForPushNotifications, unregisterCurrentPushToken } from "./push-notifications";

interface AuthContextValue {
  session: Session | null;
  /** Undetermined-yet vs. genuinely signed-out — lets screens show a
   *  loading state instead of flashing a "sign in" prompt on launch. */
  loading: boolean;
  /** True for a brief window around sign-out/account-deletion — lets a
   *  single global overlay (see SplashTransition in the root layout) cover
   *  the redirect to /login, instead of each screen racing its own
   *  timeout against the tabs layout's immediate auth-gate redirect. */
  signingOut: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const pushRegisteredForUser = useRef<string | null>(null);

  useEffect(() => {
    // No .catch() here used to leave `loading` stuck true forever on any
    // rejection (e.g. a SecureStore/Keychain read failure) — invisible
    // before, since no signed-out screen depended on `loading` resolving
    // until guest browsing was allowed past the tab layout's auth gate.
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .catch(() => setSession(null))
      .finally(() => setLoading(false));
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((newSession) => {
      setSession(newSession);
    });

    // Our own JWTs have no proactive background refresh timer (unlike
    // supabase-js's internal one, which also didn't survive backgrounding —
    // see the old startAutoRefresh/stopAutoRefresh AppState handler this
    // replaces). Re-checking on every foreground instead means a session
    // that silently expired while backgrounded gets transparently refreshed
    // (or the user signed out) the moment the app is actually used again,
    // rather than surfacing as a generic "Invalid or expired token" from
    // the API on the next request.
    const appStateSub = AppState.addEventListener("change", (state) => {
      if (state === "active") void supabase.auth.refreshIfNeeded();
    });

    return () => {
      subscription.unsubscribe();
      appStateSub.remove();
    };
  }, []);

  // Register the device's push token once per signed-in user — not on every
  // token refresh (onAuthStateChange fires repeatedly for the same user).
  // Deferred past the current navigation transition: this fires the instant
  // sign-in succeeds, which is the exact same moment login.tsx's goNext()
  // does router.replace() back to wherever the user was headed — presenting
  // the native "Allow Notifications" permission dialog while a full
  // navigation-stack transition is still animating is a known source of
  // native crashes on iOS.
  useEffect(() => {
    if (!session || pushRegisteredForUser.current === session.user.id) return;
    pushRegisteredForUser.current = session.user.id;
    const task = InteractionManager.runAfterInteractions(() => {
      void registerForPushNotifications(session.access_token);
    });
    return () => task.cancel();
  }, [session]);

  async function signOut() {
    setSigningOut(true);
    if (session) await unregisterCurrentPushToken(session.access_token);
    pushRegisteredForUser.current = null;
    await supabase.auth.signOut();
    // Hold the overlay a beat after the auth state flips so the redirect to
    // /login resolves underneath it, instead of appearing as an abrupt cut.
    await new Promise((resolve) => setTimeout(resolve, 550));
    setSigningOut(false);
  }

  return (
    <AuthContext.Provider value={{ session, loading, signingOut, signOut }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
