import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BotPicture, Choices, FormButton, openBotChat, problemText, useBots } from "@/bots-ui";
import { useConnection } from "@/connection";
import { fmt, t } from "@/i18n";
import { handleFrom, madeBot, makeReply, templateBrowses } from "@/phone/bots";
import { folderName } from "@/phone/types";
import { botsOf } from "@/phone/validate";
import { font, Group, Section, size, space, useTheme, Waiting } from "@/ui";

/**
 * 봇 만들기: in a folder the PC lists, from a template, with the 도우미, or blank (POST /api/bots/new, asked about here
 * first, as the PC's own form would not ask again). A bot made opens its chat; the phone makes no schedule.
 */
export default function NewBot() {
  const c = useConnection();
  const { c: p, s } = useTheme();
  const { bots, places, executors, templates, status, refresh } = useBots();
  const [folder, setFolder] = useState<string>();
  const [step, setStep] = useState<"pick" | "form">("pick");
  const [name, setName] = useState("");
  /** Typed or from a template; until then it follows the name. */
  const [typedHandle, setHandle] = useState<string>();
  const [role, setRole] = useState("");
  const [template, setTemplate] = useState<string>();
  const [executor, setExecutor] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** A create or helper start in flight: a second tap (or a second confirm stacked by a double tap) sends nothing. */
  const sending = useRef(false);
  const place = places?.find((one) => one.id === folder) ?? (places?.length === 1 ? places[0] : undefined);
  const ai = executor ?? executors?.[0]?.kind;
  const handle = typedHandle ?? (name.trim() ? handleFrom(name) : "");
  const ready = !!place && !!ai && name.trim() !== "" && role.trim() !== "";

  const open = (from?: { id: string; name: string; handle: string; role: string }) => {
    setName(from?.name ?? "");
    setHandle(from?.handle);
    setRole(from?.role ?? "");
    setTemplate(from?.id);
    setStep("form");
  };
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/bots"));
  const helper = async () => {
    if (!place || sending.current) return;
    sending.current = true;
    setBusy(true);
    const reply = await c.request("POST", "/api/bots/helper", { body: { f: place.id } }).catch(() => undefined);
    setBusy(false);
    const id = reply?.status === 200 && typeof reply.body === "object" && reply.body !== null ? (reply.body as { sessionId?: unknown }).sessionId : undefined;
    if (typeof id === "string") router.replace({ pathname: "/session/[id]", params: { id, opening: "1" } });
    else {
      sending.current = false;
      Alert.alert(problemText(makeReply(reply), reply !== undefined, t.botNewFailed));
    }
  };
  const send = async () => {
    if (!place || !ai || sending.current) return;
    sending.current = true;
    setBusy(true);
    const body = { f: place.id, name: name.trim(), handle, role, executor: ai, jobs: [], ...(template ? { template } : {}) };
    const reply = await c.request("POST", "/api/bots/new", { body }).catch(() => undefined);
    const got = makeReply(reply);
    if (got !== "ok") {
      sending.current = false;
      setBusy(false);
      Alert.alert(problemText(got, reply !== undefined, t.botNewFailed));
      return;
    }
    // Its chat, once the list read again has it; else back to the 봇 tab, which reads the list again.
    const list = await c.request("GET", "/api/bots").catch(() => undefined);
    const made = list?.status === 200 ? madeBot(botsOf(list.body) ?? [], place, name, handle) : undefined;
    const id = made ? await openBotChat(c.request, made.id) : undefined;
    setBusy(false);
    if (id) router.replace({ pathname: "/session/[id]", params: { id, opening: "1" } });
    else leave();
  };
  const confirm = () => {
    if (!place) return;
    const text = fmt(t.botNewConfirm, { pc: place.pc });
    Alert.alert(t.botNewConfirmTitle, templateBrowses(template) ? `${text} ${t.botNewConfirmBrowser}` : text, [
      { text: t.cancel, style: "cancel" },
      { text: t.botMake, onPress: () => void send() },
    ]);
  };
  const row = [s.row, { minHeight: 48, paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md }];
  const line = { ...font.regular, fontSize: size.footnote, color: p.muted };

  return (
    <SafeAreaView style={s.safe} edges={["bottom", "left", "right"]}>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {c.demo ? <Text style={[s.dim, { color: p.live }]}>{t.demoBanner}</Text> : null}
        {/* An older PC lists its bots but no places: it cannot make one from here. */}
        {status === "old" || (bots && !places) ? <Text style={s.empty}>{t.botNewOld}</Text>
          : !places ? status === "failed" ? (
            <>
              <Text style={s.empty}>{t.botsFailed}</Text>
              <FormButton title={t.reload} onPress={() => void refresh()} />
            </>
          ) : <Waiting note={t.loadingList} rows={3} />
          : places.length === 0 ? <Text style={s.empty}>{t.botNoPlaces}</Text>
          : (
            <>
              <Text style={s.dim}>{t.botNewHint}</Text>
              <Section title={t.botFolder}>
                <Group>
                  {places.map((one) => {
                    const on = one.id === place?.id;
                    return (
                      <Pressable key={one.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setFolder(one.id)}
                        style={({ pressed }) => [...row, pressed && { backgroundColor: p.raise }]}>
                        <Text style={[s.text, { flex: 1 }]} numberOfLines={2}>{`${one.pc} · ${folderName(one)}`}</Text>
                        {on ? <SymbolView name={{ ios: "checkmark", android: "check" }} tintColor={p.link} size={18} /> : null}
                      </Pressable>
                    );
                  })}
                </Group>
              </Section>
              {step === "pick" ? (
                <>
                  {templates?.length ? (
                    <Section title={t.botStartTemplate}>
                      <Group>
                        {templates.map((one) => (
                          <Pressable key={one.id} accessibilityRole="button" accessibilityLabel={`${one.name}, ${one.line}`} onPress={() => open(one)}
                            style={({ pressed }) => [...row, pressed && { backgroundColor: p.raise }]}>
                            <BotPicture picture={one.picture} size={36} />
                            <View style={{ flex: 1, gap: space.xxs }}>
                              <Text style={s.text} numberOfLines={1}>{one.name}</Text>
                              <Text style={line} numberOfLines={2}>{one.line}</Text>
                            </View>
                          </Pressable>
                        ))}
                      </Group>
                    </Section>
                  ) : null}
                  <Group>
                    {/* The helper is a new PC's: one that sends templates. */}
                    {templates ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={`${t.botStartHelper}, ${t.botStartHelperLine}`} accessibilityState={{ busy, disabled: busy || !place || !c.canAsk }}
                        disabled={busy || !place || !c.canAsk} onPress={() => void helper()}
                        style={({ pressed }) => [...row, { opacity: !place || !c.canAsk ? 0.4 : busy ? 0.55 : 1 }, pressed && { backgroundColor: p.raise }]}>
                        <View style={{ flex: 1, gap: space.xxs }}>
                          <Text style={s.text}>{t.botStartHelper}</Text>
                          <Text style={line}>{t.botStartHelperLine}</Text>
                        </View>
                      </Pressable>
                    ) : null}
                    <Pressable accessibilityRole="button" accessibilityLabel={t.botStartBlank} onPress={() => open()}
                      style={({ pressed }) => [...row, pressed && { backgroundColor: p.raise }]}>
                      <Text style={[s.text, { flex: 1 }]}>{t.botStartBlank}</Text>
                    </Pressable>
                  </Group>
                </>
              ) : (
                <>
                  <Pressable accessibilityRole="button" accessibilityLabel={t.botStartOther} hitSlop={4} onPress={() => setStep("pick")}
                    style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", alignSelf: "flex-start", opacity: pressed ? 0.5 : 1 })}>
                    <Text style={{ ...font.semibold, fontSize: size.sub, color: p.link }}>{t.botStartOther}</Text>
                  </Pressable>
                  <Section title={t.botName}>
                    <TextInput style={s.input} value={name} onChangeText={setName} maxLength={100} placeholder={t.botNamePlaceholder} placeholderTextColor={p.muted} accessibilityLabel={t.botName} />
                  </Section>
                  <Section title={t.botHandle}>
                    <TextInput style={s.input} value={handle} onChangeText={setHandle} maxLength={40} autoCapitalize="none" autoCorrect={false}
                      placeholderTextColor={p.muted} accessibilityLabel={t.botHandle} accessibilityHint={t.botHandleHint} />
                    <Text style={s.dim}>{t.botHandleHint}</Text>
                  </Section>
                  <Section title={t.botRole}>
                    <TextInput style={[s.input, { minHeight: 88, textAlignVertical: "top" }]} multiline value={role} onChangeText={setRole} maxLength={4000}
                      placeholder={t.botRolePlaceholder} placeholderTextColor={p.muted} accessibilityLabel={t.botRole} />
                  </Section>
                  {executors && executors.length > 1 ? (
                    <Section title={t.botAi}>
                      <Choices label={t.botAi} items={executors.map((one) => [one.kind, one.label] as const)} value={ai} onChange={setExecutor} />
                    </Section>
                  ) : null}
                  <View style={{ paddingTop: space.sm }}>
                    <FormButton title={t.botMake} strong busy={busy} off={!ready || !c.canAsk} onPress={confirm} />
                  </View>
                </>
              )}
            </>
          )}
      </ScrollView>
    </SafeAreaView>
  );
}

export { ScreenFailed as ErrorBoundary } from "@/screen-failed";
