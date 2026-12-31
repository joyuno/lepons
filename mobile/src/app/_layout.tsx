import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef } from "react";
import { Appearance, AppState } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { ConnectionProvider, useConnection } from "@/connection";
import { t } from "@/i18n";
import { loadScheme } from "@/store";
import { font, useTheme } from "@/ui";
import { askToUpdate } from "@/update";

// Before the first draw, so a dark pick never shows light. useColorScheme, the map, alerts and the keyboard all follow it. The web demo has no such call.
const picked = loadScheme();
if (picked) Appearance.setColorScheme?.(picked);
// expo-system-ui puts Android back to the system's choice when only the Activity is rebuilt.
AppState.addEventListener("change", (state) => {
  const scheme = state === "active" ? loadScheme() : undefined;
  if (scheme) Appearance.setColorScheme?.(scheme);
});

/**
 * A sign-in that ends (expired, withdrawn or signed out) goes straight to the
 * sign-in page from whatever screen is open, with nothing left under it to
 * go back to. Unpairing clears the pairing too and goes to the start instead.
 */
function ToSignInWhenSignedOut() {
  const c = useConnection();
  const signedIn = c.signedIn && !c.demo;
  const was = useRef(signedIn);
  useEffect(() => {
    if (was.current && !signedIn && c.pairing) {
      if (router.canDismiss()) router.dismissAll();
      router.replace("/login");
      void askToUpdate(true);
    }
    was.current = signedIn;
  }, [signedIn, c.pairing]);
  return null;
}

export default function Layout() {
  const { c } = useTheme();
  // On open, and on a return a day later: a newer store version asks (update.ts).
  useEffect(() => {
    void askToUpdate();
    const listener = AppState.addEventListener("change", (state) => { if (state === "active") void askToUpdate(); });
    return () => listener.remove();
  }, []);
  return (
    // The gesture handler's root: the 봇 tab's empty group leans with a drag (bot-group.tsx).
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ConnectionProvider>
        <ToSignInWhenSignedOut />
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: c.bg },
            headerTintColor: c.text,
            headerTitleStyle: font.bold,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: c.bg },
          }}
        >
          <Stack.Screen name="index" options={{ title: "Lepons" }} />
          {/* Its title is the back button on screens pushed over the tabs (else the group name, "(tabs)"). */}
          <Stack.Screen name="(tabs)" options={{ headerShown: false, title: t.back }} />
          <Stack.Screen name="pair" options={{ title: t.pairStart }} />
          <Stack.Screen name="login" options={{ title: t.login }} />
          <Stack.Screen name="settings" options={{ title: t.settings }} />
          <Stack.Screen name="accounts" options={{ title: t.accounts }} />
          <Stack.Screen name="pcs" options={{ title: t.pcSwitch, presentation: "modal" }} />
          <Stack.Screen name="licenses" options={{ title: t.licenses }} />
          <Stack.Screen name="session/[id]" options={{ title: "", headerShown: false }} />
          {/* The 봇 tab's list and a bot's info: sheets over the chat they were opened from. */}
          <Stack.Screen name="bot/list" options={{ title: t.botsList, headerShown: false, presentation: "formSheet", sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, sheetCornerRadius: 22, contentStyle: { backgroundColor: c.bg } }} />
          <Stack.Screen name="bot/[id]" options={{ title: "", headerShown: false, presentation: "formSheet", sheetAllowedDetents: [0.75, 1], sheetGrabberVisible: true, sheetCornerRadius: 22, contentStyle: { backgroundColor: c.bg } }} />
          <Stack.Screen name="bot/new" options={{ title: t.botNewTitle }} />
          <Stack.Screen name="doc" options={{ title: t.docs }} />
        </Stack>
      </ConnectionProvider>
    </GestureHandlerRootView>
  );
}
