import { router, useFocusEffect, useNavigation } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Animated, FlatList, KeyboardAvoidingView, Pressable, Text, View, type TextInputInstance } from "react-native";

import { BotGroup } from "@/bot-group";
import { ApprovalBanner, BotNote, BotPicture, knownBots, pcOf, useBotActions, useBotColor, useBots, WaitBanner } from "@/bots-ui";
import { AnswerActions, AnswerCard, ChatInput, ComposerBar, ComposerNote, InputCard, LeponsLine, SendButton, SuggestionList, UserBubble, useKeyboardUp } from "@/chat-parts";
import { useConnection } from "@/connection";
import { fmt, t } from "@/i18n";
import { Appear, ms, TypingDots, useLive } from "@/motion";
import { botMentions, mentionRuns } from "@/phone/mention";
import { badgePops, isFresh, POP_PEAK, thereAndBack } from "@/phone/motion";
import type { PhoneRoomItem } from "@/phone/types";
import { roomOf } from "@/phone/validate";
import { font, size, space, useTheme } from "@/ui";

const hhmm = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * 봇: the all-bots chat, straight away. What was said to the bots and what they said back (GET /api/bots/room, read
 * again every 3 s while in view), and a box that sends a line to the PC's own routing (리더, else each @이름); an @ in
 * the box offers the bots. ≡ in the header opens the list sheet (bot/list.tsx: 내가 볼 것, the bots, 봇 만들기), with how
 * much waits on it; a line over the chat only while something waits. Drawn with the session chat's own parts.
 * Drawn anew for each PC: the tab stays mounted across a switch, and one PC's room must never show (or be typed into) on another's.
 */
export default function BotsTab() {
  const c = useConnection();
  return <Bots key={pcOf(c)} />;
}

function Bots() {
  const c = useConnection();
  const now = useRef(c);
  now.current = c;
  const { c: p, s } = useTheme();
  const navigation = useNavigation();
  const headerHeight = useHeaderHeight();
  const live = useLive();
  const [items, setItems] = useState<PhoneRoomItem[]>();
  const [state, setState] = useState<"ok" | "old" | "none" | "failed">("ok");
  /** The newest line of the first read: lines after it are new here, and rise in. */
  const [seen, setSeen] = useState<number>();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0); // reads started
  const applied = useRef(0); // the newest read whose answer was used
  const list = useRef<FlatList<PhoneRoomItem>>(null);
  const nearEnd = useRef(true);
  const [text, setText] = useState("");
  const [note, setNote] = useState<string>();
  const input = useRef<TextInputInstance>(null);
  const keyboard = useKeyboardUp();
  const color = useBotColor();
  const { bots: read, feed, refresh } = useBots();
  const act = useBotActions(refresh);
  // Straight into the tab nothing may have read the list yet: the saved copy until the read answers.
  const bots = read ?? knownBots(pcOf(c));

  const readRoom = useCallback(async () => {
    const n = ++asked.current;
    const reply = await now.current.request("GET", "/api/bots/room").catch(() => undefined);
    if (n < applied.current) return; // an older answer than one already shown
    applied.current = n;
    const got = reply?.status === 200 ? roomOf(reply.body) : undefined;
    const error = typeof reply?.body === "object" && reply.body !== null ? (reply.body as { error?: unknown }).error : undefined;
    if (got) {
      setItems(got);
      setState("ok");
      setSeen((was) => was ?? Math.max(0, ...got.map((item) => item.at)));
    } else if (reply?.status === 404 && error === "not found") setState("old"); // a PC without the route
    else if (reply?.status === 404 && error === "room") { setItems([]); setState("none"); } // the PC has no bots or room
    else setState("failed"); // what was read before stays
  }, []);
  useFocusEffect(useCallback(() => {
    void readRoom();
    const timer = setInterval(() => void readRoom(), 3000);
    return () => clearInterval(timer);
  }, [readRoom]));

  // ≡ and its count: 내가 볼 것 and an AI's request.
  const waiting = (feed?.length ?? 0) + (c.phone?.approval ? 1 : 0);
  useLayoutEffect(() => {
    navigation.setOptions({ headerLeft: () => <ListButton count={waiting} live={live} /> });
  }, [navigation, waiting, live]);

  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote(undefined);
    const sent = text;
    try {
      const reply = await c.request("POST", "/api/bots/room", { body: { text: sent } }).catch(() => undefined);
      if (reply?.status === 200) {
        setText((now) => (now === sent ? "" : now)); // not what was typed during the send
        nearEnd.current = true;
        void readRoom();
        return;
      }
      const error = typeof reply?.body === "object" && reply.body !== null ? (reply.body as { error?: unknown }).error : undefined;
      setNote(error === "no_target" ? t.roomNoTarget : error === "chief_paused" || error === "paused" ? t.roomChiefPaused : t.sendFailedKept);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const sessions = c.phone?.sessions ?? [];
  const sessionOf = (bot: (typeof bots)[number]) => (bot.sessionId === null ? undefined : sessions.find((one) => one.id === bot.sessionId));
  const chief = bots.find((one) => one.chief);
  // The 리더 waits on the person (a question its start could not answer by itself, say): answered in its own chat.
  const chiefWaits = chief && sessionOf(chief)?.mood === "waiting" ? chief : undefined;
  // Who is on the last line sent, while none has answered: the bots it named (else the 리더), each while it works.
  const last = items?.at(-1);
  const named = last?.kind === "you" ? mentionRuns(last.text, bots.flatMap((one) => (one.handle ? [one.handle] : []))).flatMap((piece) => (piece.handle ? [piece.handle] : [])) : [];
  const thinking = last?.kind !== "you" ? [] : (named.length ? bots.filter((one) => one.handle && named.includes(one.handle)) : chief ? [chief] : [])
    .filter((one) => sessionOf(one)?.mood === "working" || one.state === "running");

  // Keys without the index: the PC sends its last 50 lines, so a new one shifts every index, and the rows would all be drawn anew.
  const keys = useMemo(() => {
    const count = new Map<string, number>();
    return (items ?? []).map((item) => {
      const base = `${item.at}-${item.kind}-${"from" in item ? item.from : ""}`;
      const n = count.get(base) ?? 0;
      count.set(base, n + 1);
      return n ? `${base}-${n}` : base;
    });
  }, [items]);
  const lastSent = items?.findLast((item) => item.kind === "you")?.at;

  const typed = /(?:^|\s)@([^\s@]*)$/.exec(text)?.[1];
  const mentions = typed === undefined ? [] : botMentions(bots, typed, text);
  const off = !c.canAsk || busy || state === "none" || text.trim() === "";
  const row = (item: PhoneRoomItem) => {
    const fresh = isFresh(item.at, seen);
    if (item.kind === "you") {
      return (
        <Appear skip={!fresh} rise={18}>
          <View style={{ gap: space.xxs }}>
            <UserBubble text={item.text} flash={fresh && item.at === lastSent} />
            <Text style={[s.dim, { fontSize: size.caption, alignSelf: "flex-end" }]}>{hhmm(item.at)}</Text>
          </View>
        </Appear>
      );
    }
    // A tap opens the chat of the bot it went to.
    if (item.kind === "handoff") return <LeponsLine words={`@${item.from} → @${item.to} · ${item.text}`} from={item.to} />;
    const bot = bots.find((one) => one.handle === item.from);
    const why = item.reason ? (t as Record<string, string>)[`botWhy_${item.reason}`] : undefined;
    return (
      <View style={{ gap: space.xs }}>
        <View style={[s.row, { gap: space.sm }]}>
          <BotPicture picture={bot?.picture} size={28} />
          <Text style={{ ...font.bold, fontSize: size.sub, color: color(bot?.picture) ?? p.text, flexShrink: 1 }} numberOfLines={1}>{bot?.name ?? `@${item.from}`}</Text>
          <Text style={[s.dim, { fontSize: size.caption }]}>{hhmm(item.at)}</Text>
        </View>
        {/* Copy and share as under a session answer; no PathOpen here, so no path buttons. */}
        {item.text ? <><AnswerCard text={item.text} fresh={fresh} /><AnswerActions text={item.text} /></> : why ? <Text style={s.dim}>{why}</Text> : null}
      </View>
    );
  };

  return (
    // The tab's header is above this view: the keyboard is measured from the window's top.
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
      {c.phone?.approval || chiefWaits || act.note ? (
        <View style={{ paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.sm }}>
          {c.phone?.approval ? <Appear><ApprovalBanner approval={c.phone.approval} /></Appear> : null}
          {chiefWaits ? <Appear><WaitBanner text={`${chiefWaits.name} · ${t.botBadge_turn}`} onPress={() => void act.open(chiefWaits)} /></Appear> : null}
          {act.note ? <BotNote note={act.note} off={act.off} /> : null}
        </View>
      ) : null}
      {state === "old" && !items ? <Text style={s.empty}>{t.roomOld}</Text> : state === "none" ? <Text style={s.empty}>{t.roomNone}</Text> : (
        <FlatList
          ref={list}
          style={{ flex: 1 }}
          onScroll={(e) => { const m = e.nativeEvent; nearEnd.current = m.contentSize.height - m.contentOffset.y - m.layoutMeasurement.height < 80; }}
          scrollEventThrottle={100}
          onContentSizeChange={() => { if (nearEnd.current) list.current?.scrollToEnd({ animated: false }); }}
          contentContainerStyle={{ padding: space.md, gap: space.md, flexGrow: 1 }}
          data={items ?? []}
          keyExtractor={(_, i) => keys[i]!}
          renderItem={({ item }) => row(item)}
          ListEmptyComponent={items ? (
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.sm + 2, paddingHorizontal: space.xxl + space.md }}>
              <BotGroup />
              <Appear delay={550}><Text style={{ ...font.bold, fontSize: size.headline, color: p.text, textAlign: "center" }}>{t.roomEmptyTitle}</Text></Appear>
              <Appear delay={550}><Text style={{ ...font.regular, fontSize: size.sub, lineHeight: 20, color: p.muted, textAlign: "center" }}>{chief ? t.roomEmptyChief : t.roomEmptyAt}</Text></Appear>
            </View>
          ) : undefined}
          ListFooterComponent={thinking.length || state === "failed" ? (
            <View style={{ gap: space.md }}>
              {thinking.map((bot) => (
                <Appear key={bot.id}>
                  <View style={[s.row, { gap: space.sm }]} accessible accessibilityLabel={`${bot.name}, ${t.botBadge_working}`}>
                    <BotPicture picture={bot.picture} size={28} />
                    <Text style={{ ...font.bold, fontSize: size.sub, color: color(bot.picture) ?? p.text, flexShrink: 1 }} numberOfLines={1}>{bot.name}</Text>
                    <View style={{ backgroundColor: p.card, borderRadius: 12, paddingHorizontal: space.sm + 2, paddingVertical: space.sm - 2 }}><TypingDots color={p.muted} /></View>
                  </View>
                </Appear>
              ))}
              {state === "failed" ? <Text style={[s.empty, { paddingVertical: space.sm }]}>{t.roomFailed}</Text> : null}
            </View>
          ) : undefined}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
        />
      )}
      {/* Above the tab bar, which fills the home-indicator strip; the tab bar hides while the keyboard is up. */}
      <ComposerBar keyboard={keyboard} edge={false}>
        <SuggestionList
          rows={mentions}
          onPick={(row) => {
            setText(row.insert);
            input.current?.focus();
          }}
        />
        <View style={[s.row, { gap: space.sm, alignItems: "flex-end" }]}>
          <InputCard>
            <ChatInput ref={input} value={text} onChangeText={setText} maxLength={4000}
              placeholder={chief ? t.roomPlaceholder : t.roomPlaceholderAt} accessibilityLabel={chief ? t.roomPlaceholder : t.roomPlaceholderAt} editable={state !== "none" && (state !== "old" || !!items)} />
          </InputCard>
          <SendButton disabled={off} faded={off} busy={busy} hint={c.canAsk ? undefined : t.sendNeedsPc} onPress={() => void send()} />
        </View>
        {note ? <ComposerNote text={note} bad /> : null}
        {c.canAsk ? null : <ComposerNote text={t.sendNeedsPc} />}
      </ComposerBar>
    </KeyboardAvoidingView>
  );
}

/** ≡ before the title: opens the list sheet. Its orange count is what waits there, and pops once when it grows, as the tab badge does. */
function ListButton({ count, live }: { count: number; live: boolean }) {
  const { c: p } = useTheme();
  const [pop] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => pop.interpolate({ inputRange: [0, 1], outputRange: [1, POP_PEAK] }));
  const before = useRef(count);
  const tapped = useRef(0);
  useEffect(() => {
    if (live && badgePops(before.current, count)) {
      pop.setValue(0);
      // A native timing ends on toValue, not on its curve's last frame, so the there-and-back curve would leave it at its peak.
      Animated.timing(pop, { toValue: 1, duration: ms.slow, easing: thereAndBack, useNativeDriver: true }).start(({ finished }) => {
        if (finished) pop.setValue(0);
      });
    }
    before.current = count;
  }, [count, live, pop]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? `${t.botsList}, ${fmt(t.botsInbox, { n: count })}` : t.botsList}
      hitSlop={{ top: 8, bottom: 8, left: 8 }}
      onPress={() => {
        // A second tap while the sheet is coming up would open it twice.
        if (Date.now() - tapped.current < 1000) return;
        tapped.current = Date.now();
        router.push("/bot/list");
      }}
      style={({ pressed }) => ({ width: 44, height: 44, marginStart: space.sm, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.5 : 1 })}
    >
      <SymbolView name={{ ios: "line.3.horizontal", android: "menu" }} tintColor={p.text} size={24} />
      {count ? (
        <Animated.View style={{ position: "absolute", top: 3, right: -2, minWidth: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: p.bg, backgroundColor: p.live, paddingHorizontal: space.xs, alignItems: "center", justifyContent: "center", transform: [{ scale }] }}>
          <Text style={{ ...font.bold, fontSize: size.caption, color: p.onLive }}>{count}</Text>
        </Animated.View>
      ) : null}
    </Pressable>
  );
}

export { ScreenFailed as ErrorBoundary } from "@/screen-failed";
