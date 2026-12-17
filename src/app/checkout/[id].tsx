import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { Text } from "@/components/ui/text";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  WebView,
  type WebViewNavigation,
} from "react-native-webview";
import type { WebViewErrorEvent } from "react-native-webview/lib/WebViewTypes";
import { useLocalSearchParams, router } from "expo-router";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/lib/auth";
import { TurnstileWebView } from "@/components/turnstile-webview";
import {
  checkoutBooking,
  cancelBooking,
  getBooking,
  getWallet,
  payBookingFromWallet,
  applyBookingOffer,
  removeBookingOffer,
  ApiError,
  type Booking,
  type DialogCheckoutSession,
  type Wallet,
} from "@/lib/api";
import { BrandFonts, Spacing } from "@/constants/theme";

function formatLkr(amount: number) {
  return `LKR ${amount.toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCountdown(totalSeconds: number) {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}


/**
 * Pins the viewport and defeats WebKit's auto-zoom-on-input-focus behaviour
 * (triggered by any focused field under 16px, regardless of viewport
 * settings) on whatever page is currently loaded in the checkout WebView —
 * Dialog's own hosted page. A no-op if run more than once (setting the same
 * meta content / re-appending an already-present <style id="..."> tag is
 * harmless), so it's safe to inject on every navigation.
 */
const PIN_ZOOM_SCRIPT = `
  (function () {
    var meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'viewport';
      document.head && document.head.appendChild(meta);
    }
    meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no';

    if (document.head && !document.getElementById('busconnect-pin-zoom-style')) {
      var style = document.createElement('style');
      style.id = 'busconnect-pin-zoom-style';
      style.textContent = 'input, select, textarea, button { font-size: 16px !important; }';
      document.head.appendChild(style);
    }
  })();
  true;
`;

type Stage = "loading" | "choose" | "wallet-confirm" | "wallet-paying" | "card";

const TURNSTILE_ENABLED = !!process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY;

/** Server validates + applies the code atomically (see applyBookingOffer's
 *  doc comment) — this is just the input + applied/remove chip; `onChanged`
 *  re-fetches the booking so discount_amount/offer reflect the server's
 *  own math rather than anything computed here. */
function PromoCodeField({
  bookingId,
  appliedOffer,
  onChanged,
}: {
  bookingId: string;
  appliedOffer?: { title: string; code: string } | null;
  onChanged: () => void;
}) {
  const theme = useTheme();
  const { session } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    if (!code.trim() || !session) return;
    setError(null);
    setBusy(true);
    try {
      await applyBookingOffer(session.access_token, bookingId, code.trim());
      setCode("");
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not apply that code.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!session) return;
    setError(null);
    setBusy(true);
    try {
      await removeBookingOffer(session.access_token, bookingId);
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not remove the code.");
    } finally {
      setBusy(false);
    }
  }

  if (appliedOffer) {
    return (
      <View>
        <View style={styles.promoAppliedRow}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            <Ionicons name="pricetag" size={13} color="#047857" />
            <Text style={{ color: "#047857", fontSize: 13 }}>
              <Text style={{ fontWeight: "700" }}>{appliedOffer.code}</Text> applied
            </Text>
          </View>
          <Pressable onPress={remove} disabled={busy} hitSlop={8}>
            {busy ? (
              <ActivityIndicator size="small" color="#047857" />
            ) : (
              <Text style={{ color: "#047857", fontWeight: "700", fontSize: 13 }}>Remove</Text>
            )}
          </Pressable>
        </View>
        {error && <Text style={styles.promoError}>{error}</Text>}
      </View>
    );
  }

  return (
    <View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <TextInput
          value={code}
          onChangeText={setCode}
          placeholder="Have a promo code?"
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="characters"
          autoCorrect={false}
          editable={!busy}
          style={[styles.promoInput, { borderColor: theme.border, color: theme.text }]}
        />
        <Pressable
          onPress={apply}
          disabled={busy || !code.trim()}
          style={[
            styles.promoApplyButton,
            { borderColor: theme.border, opacity: busy || !code.trim() ? 0.5 : 1 },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={theme.text} />
          ) : (
            <Text style={{ color: theme.text, fontWeight: "700", fontSize: 13 }}>Apply</Text>
          )}
        </Pressable>
      </View>
      {error && <Text style={styles.promoError}>{error}</Text>}
    </View>
  );
}

export default function CheckoutScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [stage, setStage] = useState<Stage>("loading");
  const [booking, setBooking] = useState<Booking | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [checkout, setCheckout] = useState<DialogCheckoutSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  // Bumped on a failed checkout attempt to force-remount TurnstileWebView —
  // a Turnstile token is single-use server-side (Cloudflare's siteverify
  // rejects an already-verified token), so a retry after any failure needs
  // a fresh one rather than resending the spent one.
  const [turnstileKey, setTurnstileKey] = useState(0);
  const amount = booking?.amount ?? null;
  const expiresAt = booking?.holds?.[0]?.expires_at ?? null;
  // Shared across every stage below — a payer can sit on the wallet-confirm
  // screen long enough for the hold to lapse after already passing the
  // "choose" stage's own expiry guard, so every pay action re-checks this
  // rather than just the first one.
  const expired = secondsLeft === 0;
  // The operator's own rate — every operator has one (default 2%), server-
  // computed the same way on both charging paths (dialog.service.ts,
  // pay_booking_from_wallet()). Falls back to 2 only if it's ever missing.
  const convenienceFeePct = booking?.trip?.bus?.operator?.convenience_fee_pct ?? 2;
  const discountAmount = Number(booking?.discount_amount ?? 0);
  const subtotalAfterDiscount = amount !== null ? amount - discountAmount : null;
  const totalWithFee =
    subtotalAfterDiscount !== null ? subtotalAfterDiscount * (1 + convenienceFeePct / 100) : null;

  async function refreshBooking() {
    if (!id || !session) return;
    try {
      setBooking(await getBooking(session.access_token, id));
    } catch {
      // best-effort — PromoCodeField already shows its own apply/remove error
    }
  }

  // The seat hold behind this booking runs out ~8 minutes after the seats
  // were first selected on the seat map (create_booking() links the same
  // seat_holds rows, it doesn't reset their TTL) — count it down here so the
  // payer knows the seats can be given back to someone else.
  useEffect(() => {
    if (!expiresAt) {
      setSecondsLeft(null);
      return;
    }
    function tick() {
      const remaining = Math.max(
        0,
        Math.round((new Date(expiresAt as string).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(remaining);
    }
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [expiresAt]);

  // Backing out of checkout to the seat map should give the seats back
  // immediately rather than making everyone else wait out the full TTL.
  function goBack() {
    if (id && session && booking?.status === "pending") {
      void cancelBooking(session.access_token, id).catch(() => {
        // Best-effort — expire_holds() (pg_cron) frees the seats anyway once
        // the TTL lapses, so a failed release here isn't user-facing.
      });
    }
    router.back();
  }

  useEffect(() => {
    if (!id || !session) return;
    Promise.all([
      getBooking(session.access_token, id),
      getWallet(session.access_token),
    ])
      .then(([b, w]) => {
        setBooking(b);
        setWallet(w);
        setStage("choose");
      })
      .catch((e) =>
        setError(
          e instanceof ApiError ? e.message : "Could not load this booking.",
        ),
      );
  }, [id, session]);

  // Turnstile has no RN SDK — TurnstileWebView mounts as soon as the booking
  // loads (well before the payer reaches this screen's card step), so a
  // token is normally already sitting in state by the time payWithCard()
  // runs. This effect is what actually starts checkout once both the
  // "card" stage is active AND (when Turnstile is configured) a token
  // exists — it re-runs as the token arrives if payWithCard() happened to
  // fire first.
  useEffect(() => {
    if (stage !== "card" || checkout || !id || !session) return;
    if (TURNSTILE_ENABLED && !turnstileToken) return;
    checkoutBooking(session.access_token, id, turnstileToken ?? undefined)
      .then(setCheckout)
      .catch((e) => {
        setError(
          e instanceof ApiError ? e.message : "Could not start payment.",
        );
        setStage("choose");
        setTurnstileToken(null);
        setTurnstileKey((k) => k + 1);
      });
  }, [stage, checkout, id, session, turnstileToken]);

  function payWithCard() {
    if (!id || !session) return;
    setError(null);
    setStage("card");
  }

  // Cancelling out of the sheet just drops back to the payment-method
  // picker — the pending Dialog transaction simply expires on its own TTL.
  function closeCardSheet() {
    setCheckout(null);
    setStage("choose");
  }

  // "Pay from wallet" no longer pays immediately — it opens a confirmation
  // step (wallet balance + booking details) with an explicit pay action.
  function reviewWalletPayment() {
    setError(null);
    setStage("wallet-confirm");
  }

  function confirmWalletPayment() {
    if (!id || !session) return;
    setStage("wallet-paying");
    payBookingFromWallet(session.access_token, id)
      .then(() =>
        router.replace({ pathname: "/bookings/[id]", params: { id } }),
      )
      .catch((e) => {
        setError(
          e instanceof ApiError ? e.message : "Could not pay from wallet.",
        );
        setStage("wallet-confirm");
      });
  }

  function onNavigate(nav: WebViewNavigation) {
    // Dialog's redirectUrl resolves through our API to
    // `${webBaseUrl}/bookings/{id}?...` — once the WebView reaches that,
    // hand off to the native ticket screen instead of rendering the web page.
    if (id && nav.url.includes(`/bookings/${id}`)) {
      router.replace({ pathname: "/bookings/[id]", params: { id } });
    }
  }

  // Dialog's hosted page is loaded directly (no SDK, no postMessage bridge)
  // — a load failure here means the page itself didn't load, not a payment
  // decline (declines/cancels still land on the redirect URL above).
  function onLoadError(_event: WebViewErrorEvent) {
    setError("Payment could not start. Please try again.");
    setStage("choose");
  }

  const hero = (
    <SafeAreaView
      edges={["top"]}
      style={[styles.hero, { backgroundColor: theme.brand }]}
    >
      <View style={styles.heroTopRow}>
        <Pressable onPress={goBack} hitSlop={8} style={styles.backButton}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </Pressable>
        <Text style={styles.heroTitle}>Payment</Text>
        <View style={styles.backButton} />
      </View>
      <Text style={styles.heroSubtitle}>Choose how you&apos;d like to pay</Text>
    </SafeAreaView>
  );

  if (error && stage !== "choose" && stage !== "wallet-confirm" && stage !== "card") {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        {hero}
        <View style={styles.center}>
          <Text style={{ color: theme.textSecondary }}>{error}</Text>
        </View>
      </View>
    );
  }

  if (stage === "loading") {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        {hero}
        <View style={styles.center}>
          <ActivityIndicator color={theme.brand} />
          <Text style={{ color: theme.textSecondary, marginTop: 12 }}>Loading…</Text>
        </View>
      </View>
    );
  }

  if (stage === "wallet-paying") {
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        {hero}
        <View style={styles.center}>
          <ActivityIndicator color={theme.brand} />
          <Text style={{ color: theme.textSecondary, marginTop: 12 }}>
            Paying from your wallet…
          </Text>
        </View>
      </View>
    );
  }

  if (stage === "choose" || stage === "card") {
    const insufficientWallet =
      wallet !== null && totalWithFee !== null && wallet.balance < totalWithFee;
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        {/* Mounted as soon as this stage renders (well before "Pay with
            card" is tapped) so a token is usually already in state by the
            time payWithCard()'s effect needs one. */}
        <TurnstileWebView key={turnstileKey} onToken={setTurnstileToken} />
        {hero}
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={styles.chooseContainer} keyboardShouldPersistTaps="handled">
            {booking && (
              <View
                style={[
                  styles.summaryCard,
                  { backgroundColor: theme.backgroundElement, borderColor: theme.border },
                ]}
              >
                {booking.trip?.bus?.operator?.name && (
                  <View style={styles.operatorRow}>
                    {booking.trip.bus.operator.logo_url ? (
                      <Image
                        source={{ uri: booking.trip.bus.operator.logo_url }}
                        style={styles.operatorLogo}
                      />
                    ) : (
                      <View style={[styles.operatorLogo, styles.operatorLogoFallback, { backgroundColor: theme.brand }]}>
                        <Ionicons name="bus" size={16} color="#fff" />
                      </View>
                    )}
                    <Text style={[styles.operatorName, { color: theme.text }]}>
                      {booking.trip.bus.operator.name}
                    </Text>
                  </View>
                )}

                <View style={styles.routeRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.routeLabel, { color: theme.textSecondary }]}>
                      From
                    </Text>
                    <Text style={[styles.routeValue, { color: theme.text }]}>
                      {booking.from_stop?.location?.name_en ?? "-"}
                    </Text>
                  </View>
                  <View style={styles.routeLine}>
                    <View style={[styles.routeDash, { borderColor: theme.border }]} />
                    <Ionicons name="arrow-forward" size={14} color={theme.brand} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[styles.routeLabel, { color: theme.textSecondary, textAlign: "right" }]}
                    >
                      To
                    </Text>
                    <Text style={[styles.routeValue, { color: theme.text, textAlign: "right" }]}>
                      {booking.to_stop?.location?.name_en ?? "-"}
                    </Text>
                  </View>
                </View>

                <View style={[styles.dashedDivider, { borderColor: theme.border }]} />

                <View style={styles.detailsGrid}>
                  <View style={styles.detailsRow}>
                    <View style={styles.detailCell}>
                      <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
                        Date
                      </Text>
                      <Text style={[styles.detailValue, { color: theme.text }]}>
                        {booking.trip?.depart_at
                          ? new Date(booking.trip.depart_at).toLocaleDateString("en-LK", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })
                          : "-"}
                      </Text>
                    </View>
                    <View style={styles.detailCell}>
                      <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
                        Time
                      </Text>
                      <Text style={[styles.detailValue, { color: theme.text }]}>
                        {booking.trip?.depart_at
                          ? new Date(booking.trip.depart_at).toLocaleTimeString("en-LK", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "-"}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.detailsRow}>
                    <View style={styles.detailCell}>
                      <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
                        Passenger
                      </Text>
                      <Text style={[styles.detailValue, { color: theme.text }]}>
                        {booking.seats.length}
                      </Text>
                    </View>
                    <View style={styles.detailCell}>
                      <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
                        Seat no.
                      </Text>
                      <Text style={[styles.detailValue, { color: theme.text }]}>
                        {booking.seats.join(", ")}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={[styles.dashedDivider, { borderColor: theme.border }]} />

                <View style={styles.summaryRow}>
                  <Text style={{ color: theme.textSecondary, fontSize: 14 }}>Subtotal</Text>
                  <Text style={{ color: theme.text, fontSize: 14 }}>
                    {formatLkr(booking.amount)}
                  </Text>
                </View>
                {discountAmount > 0 && (
                  <View style={styles.summaryRow}>
                    <Text style={{ color: theme.textSecondary, fontSize: 14 }}>
                      Discount{booking.offer?.code ? ` (${booking.offer.code})` : ""}
                    </Text>
                    <Text style={{ color: "#059669", fontSize: 14 }}>-{formatLkr(discountAmount)}</Text>
                  </View>
                )}
                <View style={styles.summaryRow}>
                  <Text style={{ color: theme.textSecondary, fontSize: 14 }}>
                    Convenience fee
                  </Text>
                  <Text style={{ color: theme.text, fontSize: 14 }}>
                    {formatLkr((subtotalAfterDiscount ?? 0) * (convenienceFeePct / 100))}
                  </Text>
                </View>

                <View style={[styles.dashedDivider, { borderColor: theme.border }]} />

                <View style={styles.summaryRow}>
                  <Text
                    style={{
                      fontFamily: BrandFonts.headingSemiBold,
                      color: theme.text,
                      fontWeight: "800",
                      fontSize: 16,
                    }}
                  >
                    Amount due
                  </Text>
                  <Text
                    style={{
                      fontFamily: BrandFonts.headingSemiBold,
                      color: theme.brand,
                      fontWeight: "800",
                      fontSize: 16,
                    }}
                  >
                    {formatLkr(totalWithFee ?? 0)}
                  </Text>
                </View>
              </View>
            )}

            {secondsLeft !== null && (
              <View style={styles.holdTimerRow}>
                <Ionicons
                  name="time-outline"
                  size={14}
                  color={expired ? "#dc2626" : theme.textSecondary}
                />
                <Text
                  style={[
                    styles.holdTimerText,
                    { color: expired ? "#dc2626" : theme.textSecondary },
                  ]}
                >
                  {expired
                    ? "Seat hold expired"
                    : `Seats held for ${formatCountdown(secondsLeft)}`}
                </Text>
              </View>
            )}

            {expired && (
              <Text style={[styles.expiredHint, { color: theme.textSecondary }]}>
                These seats may have been given to someone else. Go back and
                select seats again.
              </Text>
            )}

            {booking && (
              <View style={{ marginBottom: Spacing.four }}>
                <PromoCodeField bookingId={booking.id} appliedOffer={booking.offer} onChanged={refreshBooking} />
              </View>
            )}

            {error && (
              <Text
                style={{ color: "#dc2626", fontSize: 13, marginTop: Spacing.two }}
              >
                {error}
              </Text>
            )}

            <Pressable
              onPress={reviewWalletPayment}
              disabled={insufficientWallet || expired}
              style={[
                styles.methodButton,
                {
                  borderColor: theme.border,
                  opacity: insufficientWallet || expired ? 0.5 : 1,
                },
              ]}
            >
              <Ionicons name="wallet-outline" size={20} color={theme.brand} />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontFamily: BrandFonts.uiSemiBold,
                    color: theme.text,
                    fontWeight: "700",
                    fontSize: 15,
                  }}
                >
                  Pay from wallet
                </Text>
                <Text
                  style={{
                    color: theme.textSecondary,
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  Balance: {formatLkr(wallet?.balance ?? 0)}
                  {insufficientWallet ? " · Insufficient balance" : ""}
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textSecondary}
              />
            </Pressable>

            <Pressable
              onPress={payWithCard}
              disabled={expired}
              style={[
                styles.methodButton,
                { borderColor: theme.border, opacity: expired ? 0.5 : 1 },
              ]}
            >
              <Ionicons name="card-outline" size={20} color={theme.brand} />
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontFamily: BrandFonts.uiSemiBold,
                    color: theme.text,
                    fontWeight: "700",
                    fontSize: 15,
                  }}
                >
                  Pay with card
                </Text>
                <Text
                  style={{
                    color: theme.textSecondary,
                    fontSize: 12,
                    marginTop: 2,
                  }}
                >
                  Secure checkout
                </Text>
              </View>
              <Image
                source={require("../../../assets/images/payment.jpeg")}
                style={styles.cardLogos}
                resizeMode="contain"
              />
              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textSecondary}
              />
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>

        <Modal
          visible={stage === "card"}
          transparent
          animationType="slide"
          statusBarTranslucent
          onRequestClose={closeCardSheet}
        >
          <View style={styles.sheetBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={closeCardSheet} />
            <KeyboardAvoidingView
              style={[
                styles.sheetCard,
                { backgroundColor: theme.background },
              ]}
              behavior={Platform.OS === "ios" ? "padding" : undefined}
            >
              <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
              <Pressable
                onPress={closeCardSheet}
                hitSlop={10}
                style={styles.sheetCloseFab}
              >
                <Ionicons name="close" size={18} color="#fff" />
              </Pressable>

              {!checkout && (
                <View style={styles.center}>
                  <ActivityIndicator color={theme.brand} />
                  <Text style={{ color: theme.textSecondary, marginTop: 12 }}>
                    Redirecting to secure checkout…
                  </Text>
                </View>
              )}

              {checkout && (
                <WebView
                  style={[styles.sheetWebview, { marginBottom: insets.bottom || Spacing.four }]}
                  // Load Dialog's hosted checkout page directly — unlike MPGS's
                  // checkout.min.js SDK (which needed a bootstrap HTML shell with a
                  // real baseUrl origin to avoid an anti-embedding script error),
                  // Dialog's Connect API hands back a ready-to-use URL with nothing to
                  // configure client-side.
                  source={{ uri: checkout.url }}
                  onNavigationStateChange={onNavigate}
                  onError={onLoadError}
                  onShouldStartLoadWithRequest={(req) => {
                    if (id && req.url.includes(`/bookings/${id}`)) {
                      router.replace({ pathname: "/bookings/[id]", params: { id } });
                      return false;
                    }
                    return true;
                  }}
                  // injectedJavaScriptBeforeContentLoaded runs on every navigation in
                  // this WebView, so it reaches Dialog's real hosted page (not just an
                  // initial bootstrap document) — needed to fix two separate issues
                  // that caused the screen to zoom in and never settle while entering
                  // card details:
                  //  1. A correct, explicit no-zoom viewport (maximum-scale=1 AND
                  //     user-scalable=no — Android WebView respects the former,
                  //     iOS WKWebView the latter).
                  //  2. A <style> rule forcing every form field to 16px+. This is the
                  //     actual root cause, independent of the viewport setup entirely:
                  //     WebKit auto-zooms the whole page on focus for any input whose
                  //     font-size is under 16px, to keep the text legible — a
                  //     documented iOS Safari/WKWebView behaviour, not a bug in our
                  //     viewport setup. A <style> tag (vs. setting each input's style
                  //     once) keeps working even for fields rendered after this script
                  //     runs.
                  injectedJavaScriptBeforeContentLoaded={PIN_ZOOM_SCRIPT}
                  startInLoadingState
                  renderLoading={() => (
                    <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: theme.background }]}>
                      <ActivityIndicator color={theme.brand} />
                    </View>
                  )}
                />
              )}
            </KeyboardAvoidingView>
          </View>
        </Modal>
      </View>
    );
  }

  if (stage === "wallet-confirm" && booking) {
    const total = totalWithFee ?? 0;
    const insufficientWallet = wallet !== null && wallet.balance < total;
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        {hero}
        <ScrollView contentContainerStyle={styles.chooseContainer}>
          <View
            style={[
              styles.summaryCard,
              { backgroundColor: theme.backgroundElement, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              Wallet balance
            </Text>
            <Text style={[styles.summaryValue, { color: theme.text }]}>
              {formatLkr(wallet?.balance ?? 0)}
            </Text>

            <View style={[styles.dashedDivider, { borderColor: theme.border }]} />

            <View style={styles.summaryRow}>
              <Text style={{ color: theme.textSecondary }}>Amount to pay</Text>
              <Text
                style={{
                  fontFamily: BrandFonts.headingSemiBold,
                  color: theme.brand,
                  fontWeight: "800",
                }}
              >
                {formatLkr(total)}
              </Text>
            </View>
          </View>

          {expired && (
            <Text style={[styles.expiredHint, { color: theme.textSecondary }]}>
              Your seat hold expired while you were reviewing this. Go back and
              select seats again.
            </Text>
          )}

          {error && (
            <Text style={{ color: "#dc2626", fontSize: 13, marginTop: Spacing.three }}>
              {error}
            </Text>
          )}

          <Pressable
            onPress={confirmWalletPayment}
            disabled={insufficientWallet || expired}
            style={[
              styles.payButton,
              { backgroundColor: theme.brand, opacity: insufficientWallet || expired ? 0.5 : 1 },
            ]}
          >
            <Text style={styles.payButtonLabel}>
              {expired
                ? "Seat hold expired"
                : insufficientWallet
                  ? "Insufficient balance"
                  : `Pay ${formatLkr(total)}`}
            </Text>
          </Pressable>

          <Pressable onPress={() => setStage("choose")} style={styles.backLink}>
            <Text
              style={{
                fontFamily: BrandFonts.uiSemiBold,
                color: theme.textSecondary,
                fontWeight: "600",
              }}
            >
              Choose a different payment method
            </Text>
          </Pressable>
        </ScrollView>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  sheetCard: {
    height: "92%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: Spacing.two,
    marginBottom: Spacing.two,
    opacity: 0.6,
  },
  sheetCloseFab: {
    position: "absolute",
    top: Spacing.three,
    right: Spacing.three,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  sheetWebview: { flex: 1 },
  promoInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: Spacing.three,
    paddingVertical: 10,
    fontSize: 14,
    textTransform: "uppercase",
  },
  promoApplyButton: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: Spacing.four,
    justifyContent: "center",
    alignItems: "center",
  },
  promoAppliedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Spacing.three,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#a7f3d0",
    backgroundColor: "#ecfdf5",
    paddingHorizontal: Spacing.three,
    paddingVertical: 10,
  },
  promoError: { color: "#dc2626", fontSize: 12, marginTop: 6 },
  hero: {
    alignItems: "center",
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.four,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
  },
  backButton: { width: 32 },
  heroTitle: {
    fontFamily: BrandFonts.headingSemiBold,
    fontSize: 18,
    fontWeight: "800",
    color: "#fff",
    letterSpacing: -0.3,
  },
  heroSubtitle: {
    fontSize: 13,
    color: "rgba(255,255,255,0.85)",
    marginTop: Spacing.one,
  },
  chooseContainer: {
    padding: Spacing.four,
    paddingBottom: Spacing.six,
    flexGrow: 1,
  },
  amountLabel: { fontFamily: BrandFonts.uiRegular, fontSize: 13, textAlign: "center" },
  amountValue: {
    fontFamily: BrandFonts.headingSemiBold,
    fontSize: 32,
    fontWeight: "800",
    textAlign: "center",
    marginTop: 4,
    marginBottom: Spacing.five,
  },
  methodButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.three,
    borderWidth: 1,
    borderRadius: 16,
    padding: Spacing.four,
    marginBottom: Spacing.three,
  },
  cardLogos: { width: 92, height: 32 },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: Spacing.four,
    marginBottom: Spacing.four,
  },
  summaryTitle: {
    fontFamily: BrandFonts.headingSemiBold,
    fontSize: 16,
    fontWeight: "800",
    marginBottom: Spacing.three,
  },
  operatorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    marginBottom: Spacing.three,
  },
  operatorLogo: { width: 32, height: 32, borderRadius: 8 },
  operatorLogoFallback: { alignItems: "center", justifyContent: "center" },
  operatorName: { fontSize: 15, fontWeight: "700" },
  routeRow: { flexDirection: "row", alignItems: "center", gap: Spacing.three },
  routeLabel: { fontFamily: BrandFonts.uiRegular, fontSize: 11, marginBottom: 2 },
  routeValue: { fontSize: 14, fontWeight: "700" },
  routeLine: { flexDirection: "row", alignItems: "center", width: 40 },
  routeDash: { flex: 1, borderTopWidth: 1, borderStyle: "dashed" },
  chipRow: { flexDirection: "row", gap: Spacing.two, marginTop: Spacing.three },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 10,
    paddingHorizontal: Spacing.two,
    paddingVertical: 6,
  },
  chipText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 12, fontWeight: "600" },
  detailsGrid: { marginTop: Spacing.one, gap: Spacing.three },
  detailsRow: { flexDirection: "row" },
  detailCell: { flex: 1, gap: 2 },
  detailLabel: { fontFamily: BrandFonts.uiRegular, fontSize: 11 },
  detailValue: { fontSize: 14, fontWeight: "700" },
  summaryLabel: { fontFamily: BrandFonts.uiRegular, fontSize: 12 },
  summaryValue: {
    fontFamily: BrandFonts.headingSemiBold,
    fontSize: 26,
    fontWeight: "800",
    marginTop: 2,
  },
  dashedDivider: {
    borderTopWidth: 1,
    borderStyle: "dashed",
    marginVertical: Spacing.three,
  },
  summaryRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6 },
  payButton: {
    alignItems: "center",
    borderRadius: 14,
    paddingVertical: Spacing.four,
  },
  payButtonLabel: {
    fontFamily: BrandFonts.uiSemiBold,
    color: "#fff",
    fontWeight: "800",
    fontSize: 16,
  },
  backLink: { alignItems: "center", paddingVertical: Spacing.three, marginTop: Spacing.two },
  holdTimerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: Spacing.three,
  },
  holdTimerText: { fontSize: 13, fontWeight: "600" },
  expiredHint: {
    fontSize: 12,
    textAlign: "center",
    marginBottom: Spacing.three,
  },
});
