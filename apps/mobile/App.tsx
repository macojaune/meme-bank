import { useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

const origin = "https://dev-memebank.marvinl.com";
const home = { uri: origin + "/gallery" };
const tabs = [
  { label: "Galerie", path: "/gallery" },
  { label: "Ajouter", path: "/upload" },
  { label: "Mon compte", path: "/dashboard" },
] as const;

function openExternal(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" && !url.username && !url.password)
      void Linking.openURL(url.href).catch(() => {});
  } catch {
    /* Unknown schemes and invalid URLs stay outside the member session. */
  }
}

export default function App() {
  const web = useRef<WebView>(null);
  const canGoBack = useRef(false);
  const [path, setPath] = useState("/gallery");
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dark = useColorScheme() === "dark";
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!canGoBack.current || !web.current) return false;
      web.current.goBack();
      return true;
    });
    return () => listener.remove();
  }, []);
  const barColor = dark ? "#242529" : "#fff8e7";
  const ink = dark ? "#f7f5ee" : "#121212";
  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.screen, { backgroundColor: barColor }]}>
        {error ? (
          <View style={styles.error}>
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: ink }]}
            >
              MemeBank est inaccessible.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setError(false);
                setAttempt((a) => a + 1);
              }}
              style={styles.retry}
            >
              <Text style={styles.action}>Réessayer</Text>
            </Pressable>
          </View>
        ) : (
          <WebView
            key={attempt}
            ref={web}
            source={home}
            style={styles.screen}
            originWhitelist={["*"]}
            allowFileAccess={false}
            mixedContentMode="never"
            thirdPartyCookiesEnabled={false}
            allowsInlineMediaPlayback
            allowsBackForwardNavigationGestures
            onError={() => setError(true)}
            onHttpError={(event) => {
              if (
                event.nativeEvent.statusCode >= 500 &&
                event.nativeEvent.url === home.uri
              )
                setError(true);
            }}
            onNavigationStateChange={(state) => {
              canGoBack.current = state.canGoBack;
              try {
                setPath(new URL(state.url).pathname);
              } catch {}
            }}
            onShouldStartLoadWithRequest={(request) => {
              try {
                if (new URL(request.url).origin === origin) return true;
                if (request.navigationType === "click")
                  openExternal(request.url);
              } catch {}
              return false;
            }}
            onOpenWindow={(event) => openExternal(event.nativeEvent.targetUrl)}
          />
        )}
        {!error &&
          ![
            "/login",
            "/register",
            "/forgot-password",
            "/reset-password",
          ].includes(path) && (
            <View style={[styles.bar, { borderColor: ink }]}>
              {tabs.map((tab) => (
                <Pressable
                  key={tab.path}
                  accessibilityRole="button"
                  accessibilityState={{ selected: path === tab.path }}
                  onPress={() => {
                    web.current?.injectJavaScript(
                      "window.location.assign(" +
                        JSON.stringify(origin + tab.path) +
                        ");true;",
                    );
                  }}
                  style={[styles.tab, path === tab.path && styles.selected]}
                >
                  <Text
                    style={[
                      styles.action,
                      { color: path === tab.path ? "#121212" : ink },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  bar: { flexDirection: "row", borderTopWidth: 2 },
  tab: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  selected: { backgroundColor: "#ffd600" },
  action: { fontSize: 16, fontWeight: "700", color: "#121212" },
  error: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 20,
    padding: 20,
  },
  title: { fontSize: 22, fontWeight: "800" },
  retry: {
    backgroundColor: "#ffd600",
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
});
