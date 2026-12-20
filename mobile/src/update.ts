import Constants from "expo-constants";
import * as PlayUpdate from "expo-in-app-updates";
import { Alert, Linking, Platform } from "react-native";

import { fmt, t } from "./i18n.ts";
import { newerVersion, shouldAsk } from "./phone/update-ask.ts";
import { loadDeclinedUpdate, saveDeclinedUpdate } from "./store.ts";

export { newerVersion };

/** This build's version, as app.json says. */
export const installed = Constants.expoConfig?.version ?? "";

const APP_STORE = "https://apps.apple.com/app/id6829282468";
/** Play shows a closed-test tester the test version on the same page. */
const PLAY = "https://play.google.com/store/apps/details?id=app.lepons.mobile";

/**
 * The App Store's current version of this app, undefined when it cannot say.
 * ponytail: iPhone only; Play publishes no version to ask, so Android just offers its page.
 */
export async function storeVersion(): Promise<string | undefined> {
  if (Platform.OS !== "ios") return undefined;
  for (const country of ["", "&country=kr"]) {
    try {
      const reply = await fetch(`https://itunes.apple.com/lookup?bundleId=app.lepons.mobile${country}`);
      const version: unknown = (await reply.json())?.results?.[0]?.version;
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

/** The store page, as settings' 업데이트 opens it: the App Store's version is asked first, to tell TestFlight from the store. */
export const openStore = () => void storeVersion().then(openUpdate);

/**
 * On open: a newer store version asks once per version, and one turned down waits for a later one. Android hands it to
 * Play's own full-screen update (Play's in-app updates); an iPhone has no such thing, so an alert offers the App Store.
 * Anything that fails (not from Play, no Play services, offline) says nothing.
 */
export async function askToUpdate(): Promise<void> {
  try {
    const declined = await loadDeclinedUpdate();
    if (Platform.OS === "android") {
      const play = await PlayUpdate.checkForUpdate();
      const code = play.storeVersion ?? undefined;
      // An update already under way must be resumed, Play says; otherwise only a version code not yet turned down.
      if (!play.updateInProgress && (!play.updateAvailable || code === undefined || code === declined)) return;
      const off = PlayUpdate.addUpdateListener("updateCancelled", () => {
        off();
        if (code !== undefined) void saveDeclinedUpdate(code);
      });
      if (!(await PlayUpdate.startUpdate(true).catch(() => false))) off();
      return;
    }
    const latest = await storeVersion();
    if (!shouldAsk(installed, latest, declined)) return;
    Alert.alert(t.updateAskTitle, fmt(t.updateAskBody, { latest }), [
      { text: t.updateAskLater, style: "cancel", onPress: () => void saveDeclinedUpdate(latest) },
      { text: t.updateAskNow, onPress: () => openUpdate(latest) },
    ]);
  } catch { /* nothing to ask */ }
}
