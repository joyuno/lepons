import { router, useNavigation } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { Approval, BotNote, BotPicture, Chip, FormButton, useBotActions, useBotColor, useBots } from "@/bots-ui";
import { useConnection } from "@/connection";
import { ago, fmt, t } from "@/i18n";
import { LinkNotice, useStillLoading } from "@/link-notice";
import { Appear } from "@/motion";
import { botRows } from "@/phone/bots";
import type { PhoneFeedItem } from "@/phone/types";
import { font, Screen, size, Skeleton, space, useTheme } from "@/ui";

const row = { flexDirection: "row", alignItems: "center", gap: space.md } as const;
/** Each part rises in once the sheet is up, one after another. */
const after = (i: number) => 400 + Math.min(i, 8) * 30;

/**
 * The 봇 tab's list, a sheet over the all-bots chat (≡). 내가 볼 것 on top (an AI's request to make a bot or a schedule,
 * answered here; a bot's question, answered in its chat), then each bot with its picture, name, @이름 in its colour and
 * what it is doing; paused ones dimmed, last. A tap opens that bot's chat; 봇 만들기 at the top right. Schedules are
 * edited and bots deleted on the PC. What opens from here takes the sheet's place (replace), so nothing races its closing.
 * No pull to refresh: in a sheet that pull moves the sheet; it reads on opening, and 다시 받기 after a failed read.
 */
export default function BotList() {
  const c = useConnection();
  const { c: p, s } = useTheme();
  const { bots, status, savedAt, reading, refresh, places, feed } = useBots();
  const act = useBotActions(refresh);
  const color = useBotColor();
  const loading = useStillLoading() || reading;
  const [gone, setGone] = useState<string>();
  const navigation = useNavigation();
  const here = () => navigation.isFocused();
  const pick = (item: PhoneFeedItem) => {
    const bot = item.bot === undefined ? undefined : bots?.find((one) => one.id === item.bot);
    if (item.bot === undefined) router.dismissTo("/bots"); // the all-bots chat (under the sheet, or found below it)
    else if (!bot) setGone(item.id);
    else if (item.kind === "decision" || (item.kind === "failed" && item.reason === "needs_approval")) void act.open(bot, here);
    else router.replace({ pathname: "/bot/[id]", params: { id: bot.id } });
  };
  const why = (item: PhoneFeedItem) => (item.kind === "failed" && item.reason ? (t as Record<string, string>)[`botWhy_${item.reason}`] : undefined);
  const waiting = (feed?.length ?? 0) + (c.phone?.approval ? 1 : 0);
  const failed = status === "failed" && c.canAsk;

  return (
    <Screen>
      <LinkNotice after={space.lg} savedAt={savedAt} />
      {c.demo ? <Text style={[s.dim, { color: p.live }]}>{t.demoBanner}</Text> : null}
      <View style={[row, { gap: space.sm }]}>
        <Text style={{ ...font.bold, fontSize: size.title, color: p.text, flex: 1 }} accessibilityRole="header">{bots?.length ? fmt(t.botsCount, { n: bots.length }) : t.bots}</Text>
        {places?.length && c.canAsk ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t.botNewTitle} hitSlop={4} onPress={() => router.replace("/bot/new")}
            style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", opacity: pressed ? 0.5 : 1 })}>
            <Text style={{ ...font.semibold, fontSize: size.sub, color: p.link }}>{t.botNew}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t.sheetClose} hitSlop={4} onPress={() => router.back()}
          style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", marginEnd: -space.sm, opacity: pressed ? 0.5 : 1 })}>
          <SymbolView name={{ ios: "xmark", android: "close" }} tintColor={p.muted} size={18} />
        </Pressable>
      </View>
      {failed ? (
        <View style={[row, { gap: space.sm }]}>
          <Text style={[s.dim, { flex: 1 }]} accessibilityLiveRegion="polite">{t.botsFailed}</Text>
          <FormButton title={t.reload} onPress={() => { c.refresh(); void refresh(); }} />
        </View>
      ) : null}
      {/* An AI's request first, whatever the list's state, as before. */}
      {feed || c.phone?.approval ? <Text style={s.h2}>{fmt(t.botsInbox, { n: waiting })}</Text> : null}
      <Approval approval={c.phone?.approval} refresh={refresh} />
      {status === "old" ? <Text style={s.empty}>{t.botsOld}</Text>
        : !bots ? failed ? null : !loading ? <Text style={s.empty}>{t.noSavedYet}</Text> : (
          <View accessible accessibilityLabel={t.loadingList} style={{ gap: space.lg }}>
            <Skeleton height={96} style={{ borderRadius: 16 }} />
            <Skeleton height={120} style={{ borderRadius: 16 }} />
          </View>
        )
        : bots.length === 0 ? <Text style={s.empty}>{t.botsEmpty}</Text>
        : (
          <>
            {feed ? (
              <Appear delay={after(0)} style={{ gap: space.sm }}>
                {waiting === 0 ? <Text style={s.dim}>{t.botsInboxEmpty}</Text> : feed.map((item) => {
                  const cta = item.kind === "decision" ? t.botsInboxPick : t.approvalOpen;
                  const bot = bots.find((one) => one.id === item.bot);
                  const reason = why(item);
                  return (
                    <View key={item.id} style={[s.card, { gap: space.xs }]}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${bot?.name ?? t.botsRoom}, ${item.text}, ${cta}`} onPress={() => pick(item)}
                        style={({ pressed }) => [row, { minHeight: 44, opacity: pressed ? 0.6 : 1 }]}>
                        <BotPicture picture={bot?.picture} size={28} />
                        <View style={{ flex: 1, gap: space.xxs }}>
                          <View style={[row, { gap: space.sm }]}>
                            <Text style={{ ...font.semibold, fontSize: size.sub, color: p.text, flexShrink: 1 }} numberOfLines={1}>{bot?.name ?? t.botsRoom}</Text>
                            <Text style={{ ...font.regular, fontSize: size.footnote, color: p.muted }}>{ago(item.at)}</Text>
                          </View>
                          <Text style={{ ...font.regular, fontSize: size.sub, color: p.text }} numberOfLines={2}>{item.text}</Text>
                          {reason ? <Text style={{ ...font.regular, fontSize: size.footnote, color: p.muted }} numberOfLines={1}>{reason}</Text> : null}
                        </View>
                        <Text style={{ ...font.semibold, fontSize: size.footnote, color: p.link }}>{cta}</Text>
                      </Pressable>
                      {gone === item.id ? <Text style={s.dim} accessibilityLiveRegion="polite">{t.botGone}</Text> : null}
                    </View>
                  );
                })}
              </Appear>
            ) : null}
            <Appear delay={after(1)}><Text style={s.h2}>{t.bots}</Text></Appear>
            {botRows(bots, c.phone?.sessions ?? []).map(({ bot, preview, badge }, i) => {
              const label = badge ? t[`botBadge_${badge}`] : undefined;
              return (
                <Appear key={bot.id} delay={after(i + 2)} style={{ gap: space.xs }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={[bot.name, bot.handle ? `@${bot.handle}` : undefined, label].filter(Boolean).join(", ")}
                    accessibilityState={{ busy: act.busy === `${bot.id}:open` }} onPress={() => void act.open(bot, here)}
                    style={({ pressed }) => [row, { minHeight: 56, opacity: pressed ? 0.6 : bot.paused ? 0.55 : 1 }]}>
                    <BotPicture picture={bot.picture} size={44} />
                    <View style={{ flex: 1, gap: space.xxs }}>
                      <View style={[row, { gap: space.sm }]}>
                        <Text style={{ ...font.semibold, fontSize: size.headline, color: p.text, flexShrink: 1 }} numberOfLines={1}>{bot.name}</Text>
                        {bot.handle ? <Text style={{ ...font.regular, fontSize: size.footnote, color: color(bot.picture) ?? p.muted, flexShrink: 1 }} numberOfLines={1}>{`@${bot.handle}`}</Text> : null}
                        {bot.chief ? <Chip text={t.botChief} color={p.muted} /> : null}
                      </View>
                      {preview ? <Text style={{ ...font.regular, fontSize: size.footnote, color: p.muted }} numberOfLines={1}>{preview}</Text> : null}
                    </View>
                    {label ? <Text style={{ ...font.semibold, fontSize: size.footnote, color: badge === "turn" ? p.live : badge === "working" ? p.go : p.muted }}>{label}</Text> : null}
                  </Pressable>
                  {act.note?.id === bot.id ? <BotNote note={act.note} off={act.off} /> : null}
                </Appear>
              );
            })}
            <Text style={s.dim}>{t.botsPcOnly}</Text>
          </>
        )}
    </Screen>
  );
}

export { ScreenFailed as ErrorBoundary } from "@/screen-failed";
