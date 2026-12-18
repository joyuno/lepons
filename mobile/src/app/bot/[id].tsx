import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BotNote, BotPicture, Chip, FormButton, MissedBox, timeWords, useBotActions, useBotColor, useBotMemory, useBots } from "@/bots-ui";
import { useConnection } from "@/connection";
import { fmt, t } from "@/i18n";
import { LinkNotice, useStillLoading } from "@/link-notice";
import { openPrinted } from "@/open-file";
import { memoryParts, whenText } from "@/phone/bots";
import { font, Group, Section, size, space, useTheme, Waiting } from "@/ui";

/**
 * One bot, as a sheet: where it works, its role and memory (read-only), a missed run to settle, and its schedules with
 * run now and pause. Editing and deleting stay on the PC. Opened from the bot's own chat (its title, `from` "chat") it
 * has no 대화 열기: that chat is under it. From elsewhere (내가 볼 것, the map) 대화 열기 opens it in the sheet's place.
 * No pull to refresh (in a sheet it moves the sheet): read on opening, 다시 받기 after a failed read.
 */
export default function BotScreen() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const c = useConnection();
  const { c: p, s } = useTheme();
  const { bots, status, savedAt, reading, refresh } = useBots();
  const act = useBotActions(refresh);
  const loading = useStillLoading() || reading;
  const bot = bots?.find((one) => one.id === id);
  const [opening, setOpening] = useState(false);
  const memory = useBotMemory(id ?? "");
  const color = useBotColor();
  const navigation = useNavigation();
  const here = () => navigation.isFocused();
  const close = (
    <Pressable accessibilityRole="button" accessibilityLabel={t.sheetClose} hitSlop={4} onPress={() => router.back()}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", marginEnd: -space.sm, alignSelf: "flex-start", opacity: pressed ? 0.5 : 1 })}>
      <SymbolView name={{ ios: "xmark", android: "close" }} tintColor={p.muted} size={18} />
    </Pressable>
  );
  const failed = status === "failed" && (bots || c.canAsk);

  const openProfile = async () => {
    if (!bot?.profilePath || !bot.sessionId) return;
    setOpening(true);
    const opened = await openPrinted(c.request, bot.sessionId, undefined, bot.profilePath).catch(() => false);
    setOpening(false);
    if (!opened) Alert.alert(t.botProfileFailed);
  };

  return (
    <SafeAreaView style={s.safe} edges={["bottom", "left", "right"]}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.xl, paddingTop: space.xl, paddingBottom: space.xl, gap: space.md + 2 }}>
        <LinkNotice after={space.md + 2} savedAt={savedAt} />

        {!bot ? (
          <>
            <View style={{ alignItems: "flex-end" }}>{close}</View>
            {status !== "old" && !failed && !bots && loading ? <Waiting note={t.loadingList} rows={2} rowHeight={80} />
              : <Text style={s.empty}>{status === "old" ? t.botsOld : failed ? t.botsFailed : bots ? t.botGone : t.noSavedYet}</Text>}
            {failed ? <FormButton title={t.reload} onPress={() => void refresh()} /> : null}
          </>
        ) : (
          <>
            {/* The bot: its picture, name and @handle in its colour. */}
            <View style={[s.row, { gap: space.md }]}>
              <BotPicture picture={bot.picture} size={52} />
              <View style={{ flex: 1, gap: space.xxs }}>
                <Text style={{ ...font.bold, fontSize: size.title, color: p.text }} numberOfLines={1} accessibilityRole="header">{bot.name}</Text>
                {bot.handle ? <Text style={{ ...font.semibold, fontSize: size.sub, color: color(bot.picture) ?? p.muted }} numberOfLines={1}>{`@${bot.handle}`}</Text> : null}
              </View>
              {close}
            </View>
            <Text style={s.dim}>{`${bot.pc} · ${bot.folder} · ${bot.executor}`}</Text>

            {from === "chat" ? null : <FormButton title={t.botOpenChat} strong busy={act.busy === `${bot.id}:open`} off={act.off} onPress={() => void act.open(bot, here)} />}
            {act.note?.id === bot.id ? <BotNote note={act.note} off={act.off} /> : null}

            <MissedBox bot={bot} row busy={act.busy} off={act.off} onRun={() => void act.missed(bot, true)} onSkip={() => void act.missed(bot, false)} />

            {(memory.status === "ok" ? memory.role : bot.role) ? (
              <Section title={t.botRole}>
                <Text style={s.text} selectable>{memory.status === "ok" ? memory.role : bot.role}</Text>
              </Section>
            ) : null}

            <Section title={t.botInfoMemory}>
              {memory.status === "ok" ? (
                (
                  <>
                    {(({ recent, lasting }) => [
                      { title: t.botMemoryRecent, empty: t.botMemoryRecentEmpty, rows: recent },
                      { title: t.botMemoryLasting, empty: t.botMemoryEmpty, rows: lasting.map((text) => ({ date: "", text })) },
                    ])(memoryParts(memory.memory)).map((g) => (
                      <View key={g.title} style={{ gap: space.sm }}>
                        <Text style={s.h2} accessibilityRole="header">{g.title} {g.rows.length}</Text>
                        {g.rows.length === 0 ? <Text style={s.dim}>{g.empty}</Text> : (
                          <Group>
                            {g.rows.map((row, i) => (
                              <View key={i} style={{ paddingHorizontal: space.md + 2, paddingVertical: space.md, minHeight: 44, justifyContent: "center" }}>
                                {row.date ? <Text style={[s.dim, { fontSize: size.caption }]}>{row.date}</Text> : null}
                                <Text style={{ ...font.regular, fontSize: size.callout, color: p.text }} selectable>{row.text}</Text>
                              </View>
                            ))}
                          </Group>
                        )}
                      </View>
                    ))}
                  </>
                )
              ) : memory.status === "old" ? (
                <>
                  <Text style={s.dim}>{t.botMemoryOld}</Text>
                  {/* Only where the phone's file viewer would open it: through the bot's open session, with the PC's hidden folders shown. */}
                  {bot.profilePath && bot.sessionId ? (
                    <Pressable accessibilityRole="link" accessibilityState={{ busy: opening }} disabled={opening} onPress={() => void openProfile()}
                      style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", opacity: pressed || opening ? 0.5 : 1 })}>
                      <Text style={{ ...font.regular, fontSize: size.sub, color: p.link }}>{fmt(t.botProfile, { path: bot.profilePath })}</Text>
                    </Pressable>
                  ) : null}
                </>
              ) : memory.status === "failed" ? (
                <View style={[s.row, { gap: space.sm }]}>
                  <Text style={[s.dim, { flex: 1 }]}>{t.botMemoryFailed}</Text>
                  <FormButton title={t.reload} off={!c.canAsk} onPress={() => void memory.ask()} />
                </View>
              )
                : memory.status === "gone" ? <Text style={s.dim}>{t.botGone}</Text> : <Waiting note={t.loadingList} rows={1} rowHeight={44} />}
            </Section>

            <Section title={t.botInfoSchedules}>
              {bot.jobs.length === 0 ? <Text style={s.dim}>{t.botNoSchedules}</Text> : (
                <Group>
                  {bot.jobs.map((job) => {
                    const off = bot.paused || act.off || act.busy === `${bot.id}:run`;
                    return (
                      <View key={job.id} style={[s.row, { gap: space.md - 2, paddingHorizontal: space.md + 2, paddingVertical: space.sm, minHeight: 48 }]}>
                        <View accessible style={{ flex: 1, gap: space.xxs }}>
                          <Text style={{ ...font.regular, fontSize: size.footnote, color: p.muted }}>{whenText(job.when, timeWords)}</Text>
                          <Text style={{ ...font.regular, fontSize: size.callout, color: p.text }} numberOfLines={2}>{job.text}</Text>
                        </View>
                        {job.paused ? <Chip text={t.botChip_paused} color={p.muted} /> : null}
                        <FormButton title={t.botRunNow} label={`${t.botRunNow}, ${job.text}`} off={off} onPress={() => void act.run(bot, job.id)} />
                      </View>
                    );
                  })}
                </Group>
              )}
              <FormButton title={bot.paused ? t.botResumeRuns : t.botPauseRuns} busy={act.busy === `${bot.id}:pause`} off={act.off} onPress={() => void act.pause(bot)} />
              <Text style={s.dim}>{t.botPauseNote}</Text>
            </Section>

            <Text style={s.dim}>{t.botEditOnPc}</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

export { ScreenFailed as ErrorBoundary } from "@/screen-failed";
