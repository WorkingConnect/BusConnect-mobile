import { useState } from "react";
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
import { router } from "expo-router";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/lib/auth";
import { topupWallet, ApiError, type DialogCheckoutSession } from "@/lib/api";
import { BrandFonts, Spacing } from "@/constants/theme";

const PRESET_AMOUNTS = [500, 1000, 1500, 2000, 5000];
const MIN_AMOUNT = 500;

/**
 * Pins the viewport and defeats WebKit's auto-zoom-on-input-focus behaviour
 * (triggered by any focused field under 16px, regardless of viewport
 * settings) on whatever page is currently loaded in the checkout WebView —
 * Dialog's own hosted page. A no-op if run more than once, so it's safe to
 * inject on every navigation. See checkout/[id].tsx for the same fix.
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

type Stage = "amount" | "starting" | "checkout";

export default function WalletTopupScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const [stage, setStage] = useState<Stage>("amount");
  const [amountText, setAmountText] = useState(String(PRESET_AMOUNTS[0]));
  const [checkout, setCheckout] = useState<DialogCheckoutSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  const amount = Number(amountText);
  const validAmount = amount >= MIN_AMOUNT;

  function startCheckout() {
    if (!session || !validAmount) return;
    setError(null);
    setStage("starting");
    topupWallet(session.access_token, amount)
      .then((c) => {
        setCheckout(c);
        setStage("checkout");
      })
      .catch((e) => {
        console.log(
          "[wallet topup] startCheckout failed:",
          e instanceof ApiError ? `ApiError status=${e.status} message=${e.message}` : String(e),
        );
        setError(e instanceof ApiError ? e.message : "Could not start top-up.");
        setStage("amount");
      });
  }

  // Dialog's redirectUrl resolves through our API to
  // `${webBaseUrl}/wallet?...` — once the WebView reaches that, hand off to
  // the native wallet screen. Must NOT match our own API's intermediate
  // return endpoint (`/api/wallet/dialog/return`), which also contains
  // "/wallet" — matching it there blocks the WebView from ever loading that
  // URL via onShouldStartLoadWithRequest, so the backend confirmation
  // handler that credits the balance, logs the transaction, and sends SMS
  // never runs.
  function isFinalWalletPage(url: string) {
    return url.includes("/wallet") && !url.includes("/api/");
  }
  function backToWallet() {
    router.replace("/wallet");
  }

  function onNavigate(nav: WebViewNavigation) {
    if (isFinalWalletPage(nav.url)) backToWallet();
  }

  // Dialog's hosted page is loaded directly (no SDK, no postMessage bridge)
  // — a load failure here means the page itself didn't load, not a decline
  // (declines/cancels still land on the redirect URL above).
  function onLoadError(_event: WebViewErrorEvent) {
    setError("Payment could not start. Please try again.");
    setStage("amount");
  }

  const hero = (
    <SafeAreaView
      edges={["top"]}
      style={[styles.hero, { backgroundColor: theme.brand }]}
    >
      <View style={styles.heroTopRow}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </Pressable>
        <Text style={styles.heroTitle}>Top Up Wallet</Text>
        <View style={styles.backButton} />
      </View>
      <Text style={styles.heroSubtitle}>Recharge Your Wallet</Text>
    </SafeAreaView>
  );

  // Cancelling out of the sheet mid-checkout just drops back to the amount
  // screen — the hold on Dialog's side simply expires on its own TTL, nothing
  // to clean up here.
  function closeCheckoutSheet() {
    setStage("amount");
  }

  const checkoutSheet = (
    <Modal
      visible={stage === "starting" || stage === "checkout"}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={closeCheckoutSheet}
    >
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeCheckoutSheet} />
        <KeyboardAvoidingView
          style={[
            styles.sheetCard,
            { backgroundColor: theme.background },
          ]}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
          <Pressable
            onPress={closeCheckoutSheet}
            hitSlop={10}
            style={styles.sheetCloseFab}
          >
            <Ionicons name="close" size={18} color="#fff" />
          </Pressable>

          {stage === "starting" && (
            <View style={styles.center}>
              <ActivityIndicator color={theme.brand} />
              <Text style={{ color: theme.textSecondary, marginTop: 12 }}>
                Redirecting to secure checkout…
              </Text>
            </View>
          )}

          {stage === "checkout" && checkout && (
            <WebView
              style={[styles.sheetWebview, { marginBottom: insets.bottom || Spacing.four }]}
              // Load Dialog's hosted checkout page directly — see checkout/[id].tsx
              // for why this no longer needs an HTML bootstrap shell.
              source={{ uri: checkout.url }}
              onNavigationStateChange={onNavigate}
              onError={onLoadError}
              onShouldStartLoadWithRequest={(req) => {
                if (isFinalWalletPage(req.url)) {
                  backToWallet();
                  return false;
                }
                return true;
              }}
              // injectedJavaScriptBeforeContentLoaded runs on every navigation,
              // so it reaches Dialog's real hosted page too — see PIN_ZOOM_SCRIPT
              // above for why this is needed (not just a viewport meta tag).
              injectedJavaScriptBeforeContentLoaded={PIN_ZOOM_SCRIPT}
              startInLoadingState
              renderLoading={() => (
                <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: theme.background }]}>
                  <ActivityIndicator color={theme.brand} />
                </View>
              )}
            />
          )}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {hero}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
          Amount{" "}
          {validAmount ? "" : `(Minimum top-up amount is LKR ${MIN_AMOUNT}.)`}
        </Text>
        <View
          style={[
            styles.amountInputWrap,
            {
              borderColor: theme.border,
              backgroundColor: theme.backgroundElement,
            },
          ]}
        >
          <Text
            style={{
              fontFamily: BrandFonts.uiRegular,
              color: theme.textSecondary,
              fontSize: 16,
              marginRight: 6,
            }}
          >
            LKR
          </Text>
          <TextInput
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="number-pad"
            style={[styles.amountInput, { color: theme.text }]}
          />
        </View>

        <View style={styles.presetRow}>
          {PRESET_AMOUNTS.map((v) => {
            const active = amount === v;
            return (
              <Pressable
                key={v}
                onPress={() => setAmountText(String(v))}
                style={[
                  styles.presetChip,
                  {
                    borderColor: active ? theme.brand : theme.border,
                    backgroundColor: active
                      ? theme.backgroundSelected
                      : "transparent",
                  },
                ]}
              >
                <Text
                  style={{
                    fontFamily: BrandFonts.uiSemiBold,
                    color: active ? theme.brand : theme.text,
                    fontWeight: "700",
                    fontSize: 13,
                  }}
                >
                  LKR {v.toLocaleString("en-LK")}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {error && (
          <Text
            style={{ color: "#dc2626", fontSize: 13, marginTop: Spacing.five }}
          >
            {error}
          </Text>
        )}

        <Pressable
          onPress={startCheckout}
          disabled={!validAmount}
          style={[
            styles.submitButton,
            { backgroundColor: theme.brand, opacity: validAmount ? 1 : 0.5 },
          ]}
        >
          <Text style={styles.submitButtonText}>Top Up Wallet</Text>
        </Pressable>
        <Image
          source={require("../../assets/images/payment.jpeg")}
          style={styles.cardLogos}
          resizeMode="contain"
        />
      </ScrollView>
      {checkoutSheet}
    </View>
  );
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
  scrollContent: { padding: Spacing.four, paddingBottom: Spacing.six },
  sectionLabel: {
    fontFamily: BrandFonts.headingSemiBold,
    fontSize: 12,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  amountInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    marginTop: Spacing.two,
  },
  amountInput: {
    fontFamily: BrandFonts.uiSemiBold,
    flex: 1,
    fontSize: 20,
    fontWeight: "700",
    paddingVertical: Spacing.two,
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.two,
    marginTop: Spacing.three,
  },
  presetChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: Spacing.three,
    paddingVertical: 8,
  },
  submitButton: {
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: "center",
    marginTop: Spacing.five,
  },
  submitButtonText: {
    fontFamily: BrandFonts.uiSemiBold,
    color: "#fff",
    fontWeight: "700",
    fontSize: 16,
  },
  cardLogos: {
    width: 240,
    height: 42,
    alignSelf: "center",
    marginTop: Spacing.four,
  },
});
