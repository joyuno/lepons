import Constants from "expo-constants";
import * as PlayUpdate from "expo-in-app-updates";
import { Alert, Linking, Platform } from "react-native";

import { fmt, t } from "./i18n.ts";
import { newerVersion, playVersion, shouldAsk } from "./phone/update-ask.ts";
import { loadDeclinedPlay, loadDeclinedUpdate, saveDeclinedPlay, saveDeclinedUpdate } from "./store.ts";

export { newerVersion };

/** This build's version, as app.json says. */
export const installed = Constants.expoConfig?.version ?? "";

const APP_STORE = "https://apps.apple.com/app/id6829282468";
/** Play shows a closed-test tester the test version on the same page. */
const PLAY = "https://play.google.com/store/apps/details?id=app.lepons.mobile";

/** A page's words, given up on after 10 s: React Native itself may wait without end. */
async function read(url: string): Promise<string> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10_000);
  try {
    return await (await fetch(url, { signal: stop.signal })).text();
  } finally {
    clearTimeout(timer);
  }
}

/** The store's current version of this app, undefined when it cannot say. `at`: Apple lets its answer be reused for a day, which would hide a new version that long. */
export async function storeVersion(): Promise<string | undefined> {
  const at = Date.now();
  if (Platform.OS === "android") {
    try {
      return playVersion(await read(`${PLAY}&hl=en&at=${at}`));
    } catch {
      return undefined;
    }
  }
  if (Platform.OS !== "ios") return undefined;
  for (const country of ["", "&country=kr"]) {
    try {
      const version: unknown = JSON.parse(await read(`https://itunes.apple.com/lookup?bundleId=app.lepons.mobile${country}&at=${at}`))?.results?.[0]?.version;
      if (typeof version === "string") return version;
    } catch { /* offline: nothing to compare */ }
  }
  return undefined;
}

/**
 * Where this copy updates. A store app cannot replace itself, so this opens the place that can: Play (testers
 * included), and on an iPhone the App Store -- or TestFlight when this build is newer than the store's or the store
 * has none, which only a TestFlight build can be.
 */
export function openUpdate(latest: string | undefined): void {
  if (Platform.OS === "android") {
    void Linking.openURL(PLAY);
    return;
  }
  const testflight = latest === undefined || newerVersion(installed, latest);
  if (testflight) void Linking.openURL("itms-beta://").catch(() => Linking.openURL(APP_STORE));
  else void Linking.openURL(APP_STORE);
}

/** The store page, as settings' 업데이트 opens it: an iPhone asks the App Store's version first, to tell TestFlight from the store. */
export const openStore = () => (Platform.OS === "ios" ? void storeVersion().then(openUpdate) : openUpdate(undefined));

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
let asking = false;
let asked = 0;
/** The version the alert is or was up for since the app started: not one over another. */
let shown: string | undefined;

/**
 * On open, when a sign-in ends (`now`), and on the first return a day after the last look: a phone keeps an app for days
 * without opening it anew. Never on a timer. A newer store version asks once per version, and one turned down waits for
 * a later one. Android hands it to Play's own full-screen update (Play's in-app updates); an iPhone, or an Android whose
 * Play has not heard of it yet or cannot update this copy, gets an alert that opens the store. Offline says nothing.
 */
export async function askToUpdate(now = false): Promise<void> {
  if (asking) return;
  asking = true;
  try {
    const play = Platform.OS === "android" ? await PlayUpdate.checkForUpdate().catch(() => undefined) : undefined;
    // An update already under way must be resumed on every return, Play says.
    if (play?.updateInProgress) return void (await PlayUpdate.startUpdate(true).catch(() => false));
    if (!now && Date.now() - asked < DAY) return;
    const [latest, declined, declinedCode] = await Promise.all([storeVersion(), loadDeclinedUpdate(), loadDeclinedPlay()]);
    // No answer (offline): an hour, not a day.
    asked = Date.now() - (latest !== undefined || play?.updateAvailable ? 0 : DAY - HOUR);
    if (play?.updateAvailable) {
      const code = play.storeVersion ?? undefined;
      // Turned down here or in the alert: the same release either way.
      if ((code !== undefined && code === declinedCode) || (latest !== undefined && latest === declined)) return;
      const off = PlayUpdate.addUpdateListener("updateCancelled", () => {
        off();
        if (code !== undefined) void saveDeclinedPlay(code);
        if (latest !== undefined) void saveDeclinedUpdate(latest);
      });
      if (await PlayUpdate.startUpdate(true).catch(() => false)) return;
      off();
    }
    if (!shouldAsk(installed, latest, declined) || latest === shown) return;
    shown = latest;
    Alert.alert(t.updateAskTitle, fmt(t.updateAskBody, { latest }), [
      { text: t.updateAskLater, style: "cancel", onPress: () => void saveDeclinedUpdate(latest) },
      { text: t.updateAskNow, onPress: () => openUpdate(latest) },
    ]);
  } catch { /* nothing to ask */ } finally {
    asking = false;
  }
}
