import { router } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Choices, FormButton, JobEditor, jobReady, jobWhen, problemText, useBots, type DraftJob } from "@/bots-ui";
import { useConnection } from "@/connection";
import { fmt, t } from "@/i18n";
import { makeReply, pickOf } from "@/phone/bots";
import { folderName } from "@/phone/types";
import { Group, Section, space, useTheme, Waiting } from "@/ui";

const newJob = (): DraftJob => ({ when: "", instructions: "", pick: pickOf(undefined) });

/**
 * 봇 만들기: a bot made on the phone (POST /api/bots/new) in a folder the PC lists, asked about here first, as the
 * PC's own form would not ask again. The 봇 tab reads the list again on coming back.
 */
export default function NewBot() {
  const c = useConnection();
  const { c: p, s } = useTheme();
  const { bots, places, executors, status } = useBots();
  const [folder, setFolder] = useState<string>();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [executor, setExecutor] = useState<string>();
  const [jobs, setJobs] = useState<DraftJob[]>(() => [newJob()]);
  const [busy, setBusy] = useState(false);
  const place = places?.find((one) => one.id === folder) ?? (places?.length === 1 ? places[0] : undefined);
  const ai = executor ?? executors?.[0]?.kind;
  const ready = !!place && !!ai && name.trim() !== "" && role.trim() !== "" && jobs.every(jobReady);

  const send = async () => {
    if (!place || !ai) return;
    setBusy(true);
    const body = { f: place.id, name: name.trim(), role, executor: ai, jobs: jobs.map((job) => ({ when: jobWhen(job)!, instructions: job.instructions })) };
    const reply = await c.request("POST", "/api/bots/new", { body }).catch(() => undefined);
    setBusy(false);
    const got = makeReply(reply);
    if (got === "ok") {
      if (router.canGoBack()) router.back();
      else router.replace("/bots");
    } else {
      Alert.alert(problemText(got, reply !== undefined, t.botNewFailed));
    }
  };
  const confirm = () => {
    if (!place) return;
    Alert.alert(t.botNewConfirmTitle, fmt(t.botNewConfirm, { pc: place.pc }), [
      { text: t.cancel, style: "cancel" },
      { text: t.botMake, onPress: () => void send() },
    ]);
  };

  return (
    <SafeAreaView style={s.safe} edges={["bottom", "left", "right"]}>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {c.demo ? <Text style={[s.dim, { color: p.live }]}>{t.demoBanner}</Text> : null}
        {/* An older PC lists its bots but no places: it cannot make one from here. */}
        {status === "old" || (bots && !places) ? <Text style={s.empty}>{t.botNewOld}</Text>
          : !places ? status === "failed" ? <Text style={s.empty}>{t.botsFailed}</Text> : <Waiting note={t.loadingList} rows={3} />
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
                        style={({ pressed }) => [s.row, { minHeight: 48, paddingHorizontal: space.lg, paddingVertical: space.md }, pressed && { backgroundColor: p.raise }]}>
                        <Text style={[s.text, { flex: 1 }]} numberOfLines={2}>{`${one.pc} · ${folderName(one)}`}</Text>
                        {on ? <SymbolView name={{ ios: "checkmark", android: "check" }} tintColor={p.link} size={18} /> : null}
                      </Pressable>
                    );
                  })}
                </Group>
              </Section>
              <Section title={t.botName}>
                <TextInput style={s.input} value={name} onChangeText={setName} maxLength={100} placeholder={t.botNamePlaceholder} placeholderTextColor={p.muted} accessibilityLabel={t.botName} />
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
              {jobs.map((job, i) => (
                <JobEditor key={i} job={job} n={i + 1} onChange={(next) => setJobs((was) => was.map((one, j) => (j === i ? next : one)))}
                  onRemove={jobs.length > 1 ? () => setJobs((was) => was.filter((_, j) => j !== i)) : undefined} />
              ))}
              {jobs.length < 20 ? <FormButton title={t.botJobAdd} onPress={() => setJobs((was) => [...was, newJob()])} /> : null}
              <View style={{ paddingTop: space.sm }}>
                <FormButton title={t.botMake} strong busy={busy} off={!ready || !c.canAsk} onPress={confirm} />
              </View>
            </>
          )}
      </ScrollView>
    </SafeAreaView>
  );
}

export { ScreenFailed as ErrorBoundary } from "@/screen-failed";
