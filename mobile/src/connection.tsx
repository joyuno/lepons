import { getRandomBytes } from "expo-crypto";
import { router } from "expo-router";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState, Platform } from "react-native";

import type { PhoneCaller, PhoneEvents, UrlFor } from "../../cockpit/src/phone/contract.ts";
import { createDemo, type Demo } from "./demo.ts";
import { t } from "./i18n";
import { canAskOf, inFront, RECLAIM_AFTER_MS, reclaims } from "./phone/link.ts";
import { waitUntil } from "./phone/outbox.ts";
import { pushBody } from "./phone/push-body.ts";
import type { PhoneState } from "./phone/types.ts";
import { stateOf } from "./phone/validate.ts";
import { forgetOpened } from "./open-file.ts";
import { expoPushToken } from "./push.ts";
import { RelayClient, type RelaySocket, type RelayStatus, type Reply } from "./relay/client.ts";
import { bytesToHex, DEFAULT_SERVER, type QrPayload } from "./relay/protocol.ts";
import * as store from "./store.ts";
import { updateWidget, updateWidgetLink } from "./widget";

/** Pickers this app has open (camera, photos, files); while one is up, going to the background keeps the link. */
let picking = 0;

/** Runs a system picker with the link kept open across it; see the AppState handler below. */
export async function whilePicking<T>(work: () => Promise<T>): Promise<T> {
  picking++;
  try {
    return await work();
  } finally {
    picking--;
  }
}

export interface Connection {
  loaded: boolean;
  /** The PC in use: the paired PC this link, sign-in and screens are for. */
  pairing: store.Pc | undefined;
  /** Every PC paired here, each a Lepons install; one is in use at a time. */
  pcs: store.Pc[];
  /** Moves the link, sign-in and screens to another paired PC. */
  switchPc(id: string): Promise<void>;
  /** A name for a paired PC here; empty goes back to none. */
  renamePc(id: string, name: string): Promise<void>;
  server: string;
  status: RelayStatus;
  signedIn: boolean;
  /** Starts a first pairing from a scanned QR; the status turns "confirm" with the digits. */
  pair(qr: QrPayload): Promise<void>;
  /** Gives up an unfinished pairing and goes back to the saved PC, if any. */
  cancelPairing(): void;
  reconnect(): void;
  request: PhoneCaller<Reply>;
  setServer(server: string): Promise<void>;
  /** Forgets the PC in use, which forgets this phone too; the next paired PC, if any, takes its place. */
  unpair(): Promise<void>;
  signOut(): Promise<void>;
  /** The pretend PC (demo.ts) in place of a real one, until stopDemo. */
  demo: boolean;
  startDemo(): void;
  stopDemo(): void;
  /** The PC's sessions and PCs, from the live stream; undefined until the first "state". */
  phone: PhoneState | undefined;
  /** Whether the PC can be asked anything now: a live, signed-in link (or the demo). Saved copies never make it true. */
  canAsk: boolean;
  /** When the `phone` on screen was received, live or (as the saved copy) from disk; undefined with nothing on screen, and in the demo. */
  savedAt: number | undefined;
  /** Since when the phone has been dialing the relay without reaching it; undefined otherwise. */
  dialingSince: number | undefined;
  /** Deletes every saved copy; what is on screen stays until the next update. */
  clearSaved(): Promise<void>;
  /** Which session's screen the live stream carries (one per link); undefined: just the list. */
  watch(session: string | undefined): void;
  /** Stops watching this session, unless another screen has taken the stream already. */
  unwatch(session: string): void;
  /** Asks for the stream again: the list and the watched screen come back fresh. */
  refresh(): void;
  /** "입력 대기 알림": on unless turned off in settings. */
  push: boolean;
  /** Off tells the PC to forget this phone's push token; on asks for permission and sends it again. */
  setPush(on: boolean): Promise<boolean>;
  /** "완료 요약 알림": the quiet "all done" push, on unless turned off. */
  done: boolean;
  /** Tells the PC with the token (when the push is on), kept here either way. */
  setDone(on: boolean): Promise<void>;
  /** The session screen's terminal text size, this phone only. */
  termSize: store.TermSize;
  setTermSize(size: store.TermSize): void;
  /** Events the PC pushes: "screen", "output" and "flow" for the watched session. Returns the unsubscribe. */
  on(name: keyof PhoneEvents, listener: (data: unknown) => void): () => void;
}

const Context = createContext<Connection | undefined>(undefined);

export function useConnection(): Connection {
  const value = useContext(Context);
  if (!value) throw new Error("no ConnectionProvider");
  return value;
}

const TermSizeContext = createContext<store.TermSize>("medium");

/** On its own: every PC update makes a new Connection, and a chat row reading it redraws whatever memo says. */
export const useTermSize = () => useContext(TermSizeContext);

/** Statuses after which nothing dials again until the user asks (replaced: or the app comes back, once). */
/** The PC's own word for itself (cockpit machine.thisComputer): no name to take. */
const THIS_COMPUTER = new Set(["이 PC", "This computer", "本机"]);

/** What a paired PC is called here: its name, else its key's first bytes, enough to tell two apart. */
export const pcLabel = (pc: store.Pc) => pc.name ?? `PC ${pc.id.slice(0, 8).toUpperCase()}`;

export const halted = (status: RelayStatus) => ["off", "replaced", "error", "refused", "unpaired"].includes(status.kind);

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  const [pcs, setPcs] = useState<store.Pc[]>([]);
  const [active, setActiveState] = useState<string>();
  /** The PC in use as of now, for a reply that comes back to an older render's closure. */
  const activeNow = useRef<string | undefined>(undefined);
  const setActive = (id: string | undefined) => {
    activeNow.current = id;
    setActiveState(id);
  };
  const pairing = pcs.find((pc) => pc.id === active);
  /** Which PC the live client was opened for: a pairing in progress is another one's. */
  const clientFor = useRef<string | undefined>(undefined);
  const [server, setServerState] = useState(DEFAULT_SERVER);
  const [status, setStatusState] = useState<RelayStatus>({ kind: "off" });
  const [dialingSince, setDialingSince] = useState<number>();
  /** Dial and backoff are one wait for the relay, timed from its start; the handshake means the relay answered. */
  const setStatus = (s: RelayStatus) => {
    setStatusState(s);
    setDialingSince((since) => (s.kind === "connecting" && s.phase !== "handshake" ? since ?? Date.now() : undefined));
  };
  const [token, setToken] = useState<string>();
  /** The sign-in as of now, for a reply that ends it from an older render; emptied at once, so several replies tell once. */
  const tokenNow = useRef<string | undefined>(undefined);
  tokenNow.current = token;
  const client = useRef<RelayClient | undefined>(undefined);
  /** A 4000 was taken back since the app last came to the front (reclaims): once, so two phones in front cannot trade the seat for good. */
  const reclaimed = useRef(false);
  const [demo, setDemo] = useState(false);
  const demoRef = useRef<Demo | undefined>(undefined);
  const [phone, setPhone] = useState<PhoneState>();
  /** When the `phone` on screen came, and whether it is the saved copy (`disk`): the widget is never given one. */
  const [received, setReceived] = useState<{ at: number; disk: boolean }>();
  const [pushOff, setPushOff] = useState(true);
  const [doneOff, setDoneOff] = useState(false);
  const [termSize, setTermSizeState] = useState<store.TermSize>("medium");
  /** The sign-in the push token was last sent under: once per sign-in is enough. */
  const pushSent = useRef<string | undefined>(undefined);
  const watching = useRef<string | undefined>(undefined);
  const listeners = useRef(new Map<string, Set<(data: unknown) => void>>());
  /** Bumped by every open, cancel and unpair: an open whose wait was overtaken builds nothing. */
  const openGen = useRef(0);

  /** Every client's (and the demo's) events, to whoever listens now. */
  const emit = (name: string, data: unknown) => {
    if (name === "state") {
      const next = stateOf(data);
      if (next) {
        setPhone(next);
        setReceived({ at: Date.now(), disk: false });
        // Signed in only: a list still arriving after a sign-out or unpair would put back the folder they deleted.
        if (!demoRef.current && activeNow.current && tokenNow.current !== undefined) store.saved.saveState(activeNow.current, next);
      }
    } else if (name === "end") {
      // The PC ended the stream (sign-in over, or "끊기"): ask again; a 401 then signs out.
      stream();
    }
    for (const listener of listeners.current.get(name) ?? []) listener(data);
  };

  /** The PC ended a sign-in that was in use (a day, or it was withdrawn): without a word the phone just lands on the sign-in page. */
  const tellExpired = () => {
    if (tokenNow.current === undefined) return;
    tokenNow.current = undefined;
    Alert.alert(t.signInExpired, t.signInExpiredBody);
  };

  const signedOutHere = () => {
    tokenNow.current = undefined;
    setToken(undefined);
    setPhone(undefined);
    setReceived(undefined);
    store.chats.clear();
    forgetOpened();
    if (activeNow.current) {
      void store.saveToken(activeNow.current, "");
      // What it showed goes with the sign-in: the next person at this phone signs in to see it.
      store.saved.forgetPc(activeNow.current);
    }
  };

  /** The PC's last saved list, until a live one comes; only for a PC still in use when it is read, never in the demo. */
  const showSaved = async (pc: string) => {
    const copy = await store.saved.loadState(pc);
    if (!copy || activeNow.current !== pc || demoRef.current) return;
    setPhone(copy.state);
    setReceived({ at: copy.at, disk: true });
  };

  /** One request, to the demo or over the link; a 401 means the PC forgot this sign-in. */
  const request: Connection["request"] = async (method: string, path: string, opts?: { body?: unknown; bin?: Uint8Array; timeoutMs?: number }) => {
    if (demoRef.current) return demoRef.current.request(method, path, opts);
    // A send in the seconds a link takes to come back goes out when it does, not "couldn't send". Nothing waits on a link that won't return by itself.
    // An upload too: on Android the photo and file pickers are another app's screen, so the link was closed while one was open.
    if (path === "/api/input" || path.startsWith("/api/upload?")) {
      await waitUntil(() => {
        const now = client.current?.status;
        return now !== undefined && (now.kind === "connected" || halted(now));
      });
    }
    const c = client.current;
    if (!c) throw new Error("offline");
    const reply = await c.request(method, path, opts);
    if (reply.status === 401) {
      tellExpired();
      signedOutHere();
    }
    return reply;
  };

  /** (Re)opens the link's one live stream, for the watched session if any. */
  const stream = () => {
    const s = watching.current;
    const path: UrlFor<"GET"> = s === undefined ? "/api/events" : `/api/events?s=${encodeURIComponent(s)}&live=1`;
    if (demoRef.current || (client.current?.status.kind === "connected" && client.current.token)) {
      void request("GET", path).catch(() => undefined);
    }
  };

  const open = (opts: { server: string; pairing: store.Pairing & { id: string }; secret?: Uint8Array; token?: string | undefined; onPaired?: () => void }) => {
    client.current?.stop();
    client.current = undefined;
    setStatus({ kind: "connecting" });
    const gen = ++openGen.current;
    return store.phoneKey().then((phoneStatic) => {
      if (gen !== openGen.current) return;
      const next = new RelayClient({
        server: opts.server,
        roomId: opts.pairing.roomId,
        pcStaticPub: opts.pairing.pcStaticPub,
        phoneStatic,
        pairingSecret: opts.secret,
        token: opts.token,
        label: Platform.OS === "ios" ? "iPhone" : "Android",
        connect: (url) => new WebSocket(url) as unknown as RelaySocket,
        random: getRandomBytes,
        status: (s) => {
          if (client.current !== next) return;
          setStatus(s);
          if (!reclaims(s, AppState.currentState, reclaimed.current)) return;
          reclaimed.current = true;
          setTimeout(() => {
            if (client.current === next && next.status.kind === "replaced" && inFront(AppState.currentState)) next.start();
          }, RECLAIM_AFTER_MS);
        },
        paired: opts.onPaired,
        tokenChanged: (value) => {
          // Only the PC's answer to this phone's own sign-out empties it: no notice, and none for a request caught in that sign-out.
          if (!value) tokenNow.current = undefined;
          setToken(value || undefined);
          void store.saveToken(opts.pairing.id, value);
        },
      });
      for (const name of ["state", "screen", "output", "flow", "end"] satisfies Array<keyof PhoneEvents | "end">) {
        next.on(name, (data) => {
          if (client.current === next && !demoRef.current) emit(name, data);
        });
      }
      client.current = next;
      clientFor.current = opts.pairing.id;
      next.start();
    });
  };

  // Load what is saved and connect to the paired PC.
  useEffect(() => {
    void (async () => {
      const [paired, savedServer, savedPushOff, savedDoneOff, savedTermSize] = await Promise.all([
        store.loadPcs(), store.loadServer(), store.loadPushOff(), store.loadDoneOff(), store.loadTermSize(),
      ]);
      const saved = paired.pcs.find((pc) => pc.id === paired.active);
      const savedToken = saved ? await store.loadToken(saved.id) : undefined;
      setPushOff(savedPushOff);
      setDoneOff(savedDoneOff);
      setTermSizeState(savedTermSize);
      setPcs(paired.pcs);
      setActive(saved?.id);
      setServerState(saved?.server ?? savedServer);
      setToken(savedToken);
      // Before the link opens, so a live list can only come after it; signed out, there is nothing to show.
      if (saved && savedToken) await showSaved(saved.id);
      setLoaded(true);
      if (saved) await open({ server: saved.server, pairing: saved, token: savedToken });
      await heardByWidget().catch(() => undefined);
    })();
    return () => {
      client.current?.stop();
      demoRef.current?.stop();
    };
  }, []);

  // A link that came up signed in, or a sign-in on a live link: start the stream.
  useEffect(() => {
    if (status.kind === "connected" && token !== undefined) stream();
  }, [status.kind, token]);

  /**
   * Asks for notifications and hands the PC the Expo push token; false when there is none to give, sent anyway with
   * holds (pushBody): that is what shows this phone the PC's held questions. Rejects, sending nothing, when getting the
   * token failed (not a "no"): the PC keeps the token it has, and the caller tries again on the next link.
   */
  const sendPushToken = async (done = !doneOff): Promise<boolean> => {
    const pushToken = await expoPushToken().then((one) => one ?? null, () => undefined);
    const body = pushBody(pushToken, done);
    if (!body) throw new Error("no push token");
    const reply = await request("POST", "/api/push-token", { body });
    return pushToken !== null && reply.status === 200;
  };

  // Signed in to a PC (never the demo): the waiting push goes to this phone, or, turned off, the PC is told to forget it --
  // a PC paired here while the switch was on elsewhere keeps pushing otherwise.
  useEffect(() => {
    if (demo || status.kind !== "connected" || token === undefined) return;
    const mark = `${pushOff ? "off" : "on"}:${token}`;
    if (pushSent.current === mark) return;
    pushSent.current = mark;
    // A "no" to the permission stands for this sign-in; only a failed send is tried again. holds: this app answers the
    // questions the PC holds for Claude (a form `hook-…`), pushes or not.
    const sent = pushOff ? request("POST", "/api/push-token", { body: { token: null, prefs: { holds: true } } }) : sendPushToken();
    void sent.catch(() => {
      pushSent.current = undefined;
    });
  }, [demo, pushOff, status.kind, token]);

  // Close the socket cleanly in the background; dial again on return. After a 4000 too, once per return and no loop: the device that took the place may be gone. Not after an error or a refusal.
  // A 4000 in front is taken back once by itself (reclaims, above), most often from this phone's own widget.
  // Not while a picker this app opened is up (whilePicking): on Android the camera, gallery and file pickers are other
  // apps' screens, so the app went to the background, the link closed, and the upload right after it found none.
  useEffect(() => {
    let resume = false;
    const sub = AppState.addEventListener("change", (state) => {
      // Saves wait up to 15 s; the OS may end a background app before then.
      if (state === "background") void store.saved.flush();
      const c = client.current;
      if (!c) return;
      if (state === "background" && picking > 0) return;
      if (state === "background") {
        reclaimed.current = false;
        if (c.status.kind === "replaced") resume = true;
        else if (!halted(c.status)) {
          resume = true;
          c.stop();
        }
      } else if (state === "active" && resume) {
        resume = false;
        c.start();
      }
      if (state === "active") void heardByWidget().catch(() => undefined);
    });
    return () => sub.remove();
  }, []);

  /** Everything one PC showed goes when another takes its place; its sign-in is read before anything changes. */
  const useOne = async (next: store.Pc | undefined, list: store.Pc[]) => {
    const nextToken = next ? await store.loadToken(next.id) : undefined;
    const gen = ++openGen.current;
    client.current?.stop();
    client.current = undefined;
    watching.current = undefined;
    pushSent.current = undefined;
    store.chats.clear();
    forgetOpened();
    setPcs(list);
    setActive(next?.id);
    setPhone(undefined);
    setReceived(undefined);
    tokenNow.current = nextToken;
    setToken(nextToken);
    setStatus({ kind: "off" });
    if (next) setServerState(next.server);
    // The next PC's own copy, never the last one's; switching keeps both on disk.
    if (next && nextToken) await showSaved(next.id);
    // A newer switch went ahead during that read: it alone saves and opens.
    if (gen !== openGen.current) return;
    await store.savePcs(list, next?.id);
    if (next) await open({ server: next.server, pairing: next, token: nextToken });
  };

  /** This phone's half of an unpair: the PC, its sign-in and saved copies go; the next paired PC, if any, takes its place. */
  const forgetHere = async (pc: store.Pc) => {
    const list = pcs.filter((one) => one.id !== pc.id);
    // Signed out from here on, before its folder goes: a list the old link still brings is not saved again.
    tokenNow.current = undefined;
    setToken(undefined);
    await store.forgetPc(pc.id, list.length === 0);
    await useOne(list[0], list);
  };

  // The owner unpaired this phone on the PC: forget it here too, asking nothing of a PC that already let go.
  // Then to the start, as an unpair from the phone ends (pcs.tsx, settings.tsx): pairing with none left, else the next
  // PC's home or sign-in. One navigation, which overtakes ToSignInWhenSignedOut's sign-in page; told even when a store throws.
  useEffect(() => {
    if (status.kind !== "unpaired" || !pairing || clientFor.current !== pairing.id) return;
    void forgetHere(pairing).catch(() => undefined).then(() => {
      if (router.canDismiss()) router.dismissAll();
      router.replace("/");
      Alert.alert(t.unpaired, t.unpairedBody);
    });
  }, [status.kind]);

  /** The widget's own link heard the unpair (android-widget.tsx): the PC in use is let go as if this link had. */
  const heardByWidget = async () => {
    const pc = activeNow.current;
    if (!pc || (await store.takeUnpaired()) !== pc) return;
    if (clientFor.current === pc) client.current?.stop({ kind: "unpaired" });
  };

  // The home-screen widget shows the PC in use while this app has it (widget.ts); signed out, nothing.
  // Not the saved copy: the widget would show yesterday's list as just received, and keep it for 10 minutes.
  const fromDisk = received?.disk === true;
  useEffect(() => {
    if (demo || fromDisk) return;
    updateWidget(pairing && token !== undefined && phone ? pcLabel(pairing) : undefined, phone?.sessions);
  }, [demo, fromDisk, phone, pairing?.id, pairing?.name, token]);

  // And what the widget needs to answer by itself, for the same PC and sign-in.
  useEffect(() => {
    if (demo) return;
    if (!pairing || token === undefined) {
      void updateWidgetLink(undefined);
      return;
    }
    const pc = pairing;
    void store.phoneKey().then((key) => updateWidgetLink({
      key: bytesToHex(key.privateKey), room: pc.roomId, pc: bytesToHex(pc.pcStaticPub), server: pc.server, token,
    }));
  }, [demo, pairing?.id, pairing?.server, token]);

  // A PC with no name here takes the one its owner gave it on the PC, if any.
  // ponytail: the PC lists itself first (its local node leads its node list); a reorder there only costs a wrong default name.
  const pcName = phone?.pcs[0]?.label;
  useEffect(() => {
    if (!pairing || pairing.name || !pcName || THIS_COMPUTER.has(pcName)) return;
    const list = pcs.map((pc) => (pc.id === pairing.id ? { ...pc, name: pcName } : pc));
    setPcs(list);
    void store.savePcs(list, active);
  }, [pcName, pairing?.id]);

  const value: Connection = {
    loaded,
    pairing,
    pcs,
    async switchPc(id) {
      const next = pcs.find((pc) => pc.id === id);
      if (!next || (id === active && client.current)) return;
      await useOne(next, pcs);
    },
    async renamePc(id, name) {
      const list = pcs.map((pc) => {
        if (pc.id !== id) return pc;
        const { name: _old, ...rest } = pc;
        return name.trim() ? { ...rest, name: name.trim().slice(0, 40) } : rest;
      });
      setPcs(list);
      await store.savePcs(list, active);
    },
    server,
    status: demo ? { kind: "connected" } : status,
    signedIn: demo || token !== undefined,
    demo,
    phone,
    canAsk: canAskOf(status, token !== undefined, demo),
    savedAt: demo ? undefined : received?.at,
    dialingSince: demo ? undefined : dialingSince,
    async clearSaved() {
      store.saved.clearAll();
    },
    async pair(qr) {
      const id = store.pcIdOf(qr.pcStaticPub);
      const known = pcs.find((pc) => pc.id === id);
      // Scanning a PC again (it refused or replaced this phone) keeps its place and name; another one joins the list.
      const next: store.Pc = { id, roomId: qr.roomId, pcStaticPub: qr.pcStaticPub, server: qr.server, ...(known?.name ? { name: known.name } : {}) };
      const list = known ? pcs.map((pc) => (pc.id === id ? next : pc)) : [...pcs, next];
      await open({
        server: qr.server,
        pairing: next,
        secret: qr.pairingSecret,
        onPaired: () => {
          // A new pairing: the old sign-in means nothing to it.
          pushSent.current = undefined;
          watching.current = undefined;
          setPcs(list);
          setActive(id);
          setServerState(qr.server);
          setToken(undefined);
          setPhone(undefined);
          setReceived(undefined);
          store.chats.clear();
          forgetOpened();
          void Promise.all([store.savePcs(list, id), store.saveToken(id, "")]);
        },
      });
    },
    cancelPairing() {
      openGen.current++;
      client.current?.stop();
      client.current = undefined;
      setStatus({ kind: "off" });
      if (pairing) void open({ server, pairing, token });
    },
    reconnect() {
      if (client.current && clientFor.current === pairing?.id) client.current.start();
      else if (pairing) void open({ server, pairing, token });
    },
    request,
    async setServer(next) {
      await store.saveServer(next);
      setServerState(next);
      if (!pairing) return;
      const list = pcs.map((pc) => (pc.id === pairing.id ? { ...pc, server: next } : pc));
      setPcs(list);
      await store.savePcs(list, active);
      await open({ server: next, pairing, token });
    },
    async unpair() {
      // The PC forgets this phone's push token and sign-in before the link goes.
      if (token !== undefined) {
        await request("POST", "/api/push-token", { body: { token: null } }).catch(() => undefined);
        await request("POST", "/api/logout", { body: {} }).catch(() => undefined);
      }
      if (pairing) await forgetHere(pairing);
    },
    async signOut() {
      await request("POST", "/api/logout", { body: {} }).catch(() => undefined);
      // Signed out here whatever the PC answered.
      signedOutHere();
    },
    startDemo() {
      demoRef.current?.stop();
      demoRef.current = createDemo(emit);
      store.chats.clear();
      watching.current = undefined;
      setPhone(undefined);
      setReceived(undefined);
      setDemo(true);
      stream();
    },
    stopDemo() {
      demoRef.current?.stop();
      demoRef.current = undefined;
      store.chats.clear();
      watching.current = undefined;
      setPhone(undefined);
      setReceived(undefined);
      setDemo(false);
      stream();
    },
    watch(session) {
      if (watching.current === session) return;
      watching.current = session;
      stream();
    },
    unwatch(session) {
      if (watching.current !== session) return;
      watching.current = undefined;
      stream();
    },
    refresh: stream,
    push: !pushOff,
    async setPush(on) {
      await store.savePushOff(!on);
      setPushOff(!on);
      if (demo || token === undefined) return true;
      if (!on) {
        pushSent.current = `off:${token}`;
        await request("POST", "/api/push-token", { body: { token: null, prefs: { holds: true } } }).catch(() => undefined);
        return true;
      }
      pushSent.current = `on:${token}`;
      const ok = await sendPushToken().catch(() => false);
      if (!ok) {
        pushSent.current = undefined;
        await store.savePushOff(true);
        setPushOff(true);
      }
      return ok;
    },
    done: !doneOff,
    async setDone(on) {
      await store.saveDoneOff(!on);
      setDoneOff(!on);
      if (demo || pushOff || token === undefined) return;
      await sendPushToken(on).catch(() => {
        pushSent.current = undefined;
      });
    },
    termSize,
    setTermSize(size) {
      setTermSizeState(size);
      void store.saveTermSize(size);
    },
    on(name, listener) {
      const set = listeners.current.get(name) ?? new Set();
      set.add(listener);
      listeners.current.set(name, set);
      return () => set.delete(listener);
    },
  };

  return <Context.Provider value={value}><TermSizeContext.Provider value={termSize}>{children}</TermSizeContext.Provider></Context.Provider>;
}
