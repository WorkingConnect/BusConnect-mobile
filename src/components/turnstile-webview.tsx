import { StyleSheet, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

const SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY;

/**
 * Cloudflare Turnstile has no React Native SDK, so it's hosted in an
 * invisible WebView loading a minimal inline HTML page, and the resulting
 * token is bridged back out via window.ReactNativeWebView.postMessage -
 * the standard pattern for embedding a web-only widget in RN. Sized at
 * 1x1 (not 0x0 or display:none - some WebView implementations pause JS
 * execution in a zero-size or hidden view) - Turnstile's own widget stays
 * invisible in "managed" mode regardless, so there's nothing to actually
 * show the user even at 1px.
 *
 * Renders nothing (parent never gets a token, same as the web widget
 * rendering null) when EXPO_PUBLIC_TURNSTILE_SITE_KEY is unset - mirrors
 * the backend's progressive-rollout design.
 */
export function TurnstileWebView({ onToken }: { onToken: (token: string) => void }) {
  if (!SITE_KEY) return null;

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
      </head>
      <body style="margin:0;padding:0;">
        <div
          class="cf-turnstile"
          data-sitekey="${SITE_KEY}"
          data-callback="onTurnstileToken"
        ></div>
        <script>
          function onTurnstileToken(token) {
            window.ReactNativeWebView.postMessage(token);
          }
        </script>
      </body>
    </html>
  `;

  function handleMessage(event: WebViewMessageEvent) {
    const token = event.nativeEvent.data;
    if (token) onToken(token);
  }

  return (
    <View style={styles.hidden} pointerEvents="none">
      <WebView
        source={{ html }}
        onMessage={handleMessage}
        originWhitelist={["*"]}
        javaScriptEnabled
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { width: 1, height: 1, overflow: "hidden" },
});
