import { BottomSheet, RNHostView } from "@expo/ui";
import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from "react-native";

import { useConnection } from "@/connection";
import { fmt, t } from "@/i18n";
import type { PhoneSwitchChoice, PhoneSwitchKind, PhoneSwitchMenu } from "@/phone/types";
import { switchMenuOf } from "@/phone/validate";
import { Button, font, Group, Section, size, space, useTheme, Waiting } from "@/ui";

/**
 * The session header's button for its model, account and AI, and the sheet it opens: what the PC's chat chip offers
 * (GET /api/switch), read each time it opens. A pick is asked of the PC (POST) and `onSwitched` gets what to say of it.
 */
export function SwitchButton({ id, onSwitched }: { id: string; onSwitched: (note: string) => void }) {
  const { request } = useConnection();
  const { c: p } = useTheme();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<PhoneSwitchMenu>();
  const [note, setNote] = useState<string>();
  /** The pick on its way: one at a time. */
  const [busy, setBusy] = useState<string>();

  // A refusal that comes once the sheet is swiped away is said under the header instead.
  const shown = useRef(false);
  const say = (words: string) => (shown.current ? setNote(words) : onSwitched(words));
  const show = (on: boolean) => {
    shown.current = on;
    setOpen(on);
  };

  const read = async () => {
    setNote(undefined);
    try {
      const reply = await request("GET", `/api/switch?s=${encodeURIComponent(id)}`);
      const next = reply.status === 200 ? switchMenuOf(reply.body) : undefined;
      setMenu(next);
      if (!next) setNote(t.switchFailed);
    } catch {
      setMenu(undefined);
      setNote(t.switchFailed);
    }
  };

  const go = async (kind: PhoneSwitchKind, one: PhoneSwitchChoice) => {
    setBusy(`${kind}:${one.id}`);
    setNote(undefined);
    try {
      const reply = await request("POST", "/api/switch", { body: { s: id, kind, id: one.id } });
      const said = reply.body as { later?: unknown; error?: unknown } | undefined;
      if (reply.status === 200) {
        show(false);
        onSwitched(one.reset && said?.later !== true ? t.switchReset : fmt(said?.later === true ? t.switchLater : kind === "ai" ? t.switchAiDone : t.switchDone, { name: one.label }));
      } else if (reply.status === 409) {
        const why = said?.error;
        await read();
        say(why === "offline" || why === "question" || why === "working" || why === "typing" ? t[`switchBlock_${why}`] : t.switchGone);
      } else say(t.actionFailed);
    } catch {
      say(t.actionFailed);
    } finally {
      setBusy(undefined);
    }
  };

  // Another AI starts the session again with the chat handed over: asked first. A model or an account is not.
  const pick = (kind: PhoneSwitchKind, one: PhoneSwitchChoice) => {
    if (kind !== "ai") return void go(kind, one);
    Alert.alert(fmt(t.switchAiAsk, { name: one.label }), t.switchAiAskBody, [
      { text: t.cancel, style: "cancel" },
      { text: t.switchAiGo, onPress: () => void go(kind, one) },
    ]);
  };

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t.switchTitle}
        onPress={() => { setMenu(undefined); show(true); void read(); }}
        style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.5 : 1 })}
      >
        <SymbolView name={{ ios: "slider.horizontal.3", android: "tune" }} tintColor={p.text} size={22} />
      </Pressable>
      <BottomSheet isPresented={open} onDismiss={() => show(false)} snapPoints={["half", "full"]} containerColor={p.card}>
        {open ? (
          <RNHostView>
            <SwitchSheet menu={menu} note={note} busy={busy} onPick={pick} onRetry={() => void read()} onClose={() => show(false)} />
          </RNHostView>
        ) : null}
      </BottomSheet>
    </>
  );
}

function SwitchSheet({ menu, note, busy, onPick, onRetry, onClose }: {
  menu?: PhoneSwitchMenu; note?: string; busy?: string;
  onPick: (kind: PhoneSwitchKind, one: PhoneSwitchChoice) => void; onRetry: () => void; onClose: () => void;
}) {
  const { c: p, s } = useTheme();
  const part = (kind: PhoneSwitchKind, title: string, choices: PhoneSwitchChoice[], hint?: string) => {
    const why = menu?.blocked[kind];
    if (choices.length === 0 && !hint) return null;
    return (
      <Section title={title}>
        {choices.length > 0 ? (
          <Group>
            {choices.map((one) => (
              <Choice key={one.id} one={one} busy={busy === `${kind}:${one.id}`} disabled={why !== undefined || busy !== undefined || one.on === true} onPress={() => onPick(kind, one)} />
            ))}
          </Group>
        ) : null}
        {why && choices.length > 0 ? <Text style={[s.dim, { fontSize: size.footnote }]}>{t[`switchBlock_${why}`]}</Text>
          : hint ? <Text style={[s.dim, { fontSize: size.footnote }]}>{hint}</Text> : null}
      </Section>
    );
  };
  return (
    <ScrollView style={{ flex: 1 }} nestedScrollEnabled contentContainerStyle={{ gap: space.lg, paddingVertical: space.md }}>
      <View style={s.row}>
        <Text style={[s.text, font.semibold, { flex: 1 }]} accessibilityRole="header">{t.switchTitle}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.sheetClose}
          onPress={onClose}
          hitSlop={8}
          style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.5 : 1 })}
        >
          <SymbolView name={{ ios: "xmark", android: "close" }} tintColor={p.muted} size={20} />
        </Pressable>
      </View>
      {note ? <Text accessibilityLiveRegion="polite" style={s.error}>{note}</Text> : null}
      {menu ? (
        <>
          {part("model", fmt(t.switchModels, { agent: menu.agent }), menu.models, menu.models.length === 0 ? t.switchModelsNone : menu.alsoDefault ? t.switchDefaultToo : undefined)}
          {part("account", t.switchAccounts, menu.accounts)}
          {part("ai", t.switchAis, menu.ais)}
        </>
      ) : note ? <Button title={t.retry} onPress={onRetry} /> : <Waiting note={t.switchLoading} rows={4} rowHeight={48} />}
    </ScrollView>
  );
}

function Choice({ one, busy, disabled, onPress }: { one: PhoneSwitchChoice; busy: boolean; disabled: boolean; onPress: () => void }) {
  const { c: p, s } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: one.on === true, disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.row, { minHeight: 48, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md, opacity: disabled && !one.on && !busy ? 0.45 : 1 }, pressed && { backgroundColor: p.raise }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={[s.text, one.on && font.semibold]}>{one.label}</Text>
        {one.terminal || one.detail ? <Text style={[s.dim, { fontSize: size.footnote }]}>{one.terminal ? t.switchTerminal : one.detail}</Text> : null}
      </View>
      {busy ? <ActivityIndicator color={p.muted} /> : one.on ? <Text style={[s.dim, { fontSize: size.footnote }]}>{t.switchNow}</Text> : null}
    </Pressable>
  );
}
