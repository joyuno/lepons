import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";

import { useConnection } from "@/connection";
import { fmt, t } from "@/i18n";
import { botReply, clockOf, dayTime, makeReply, pickOf, runTone, whenText, whenWords, wordsWhen, type TimePick, type TimeWords } from "@/phone/bots";
import type { PhoneApproval, PhoneApprovalAnswer, PhoneBot, PhoneExecutor, PhoneFolder, When } from "@/phone/types";
import { botPlacesOf, botsOf } from "@/phone/validate";
import { saved } from "@/store";
import { font, Group, radius, Section, Segments, size, space, useTheme } from "@/ui";

export const timeWords: TimeWords = {
  today: t.botToday, tomorrow: t.botTomorrow, yesterday: t.botYesterday, hourly: t.botHourly, daily: t.botDaily, weekdays: t.botWeekdays.split(","),
};
export const when = (iso: string) => dayTime(iso, new Date(), timeWords);

/** Where a bot may be made and which AIs it may run (GET /api/bots); absent from an older PC, and from what was saved on disk. */
type Places = { places?: PhoneFolder[]; executors?: PhoneExecutor[] };

/** What was read last, per PC: the other bot screen shows it at once, then reads again. `savedAt`: when it was received, live or from disk. */
let kept: ({ pc: string; bots: PhoneBot[]; savedAt?: number } & Places) | undefined;

/**
 * The PC's bots (GET /api/bots), read on coming into view and every 30 s while in view. "old": a PC without the
 * route; "failed": not read, what was read before stays.
 */
export function useBots() {
  const c = useConnection();
  const now = useRef(c);
  now.current = c;
  const pc = c.demo ? "demo" : c.pairing?.id ?? "";
  const [read, setRead] = useState<{ pc: string; bots?: PhoneBot[]; status: "loading" | "ok" | "old" | "failed"; savedAt?: number } & Places>(() =>
    kept?.pc === pc ? { ...kept, status: "ok" } : { pc, status: "loading" });
  const refresh = useCallback(async () => {
    const reply = await now.current.request("GET", "/api/bots").catch(() => undefined);
    const bots = reply?.status === 200 ? botsOf(reply.body) : undefined;
    const error = typeof reply?.body === "object" && reply.body !== null ? (reply.body as { error?: unknown }).error : undefined;
    const at = Date.now();
    const more = bots ? botPlacesOf(reply?.body) : {};
    if (bots) {
      kept = { pc, bots, savedAt: at, ...more };
      // Signed in only: a read after a sign-out or unpair must not put back the folder they deleted.
      if (pc !== "demo" && pc && now.current.signedIn) saved.saveBots(pc, bots);
    }
    setRead((was) => bots ? { pc, bots, status: "ok", savedAt: at, ...more } : {
      pc, bots: was.pc === pc ? was.bots : undefined, savedAt: was.pc === pc ? was.savedAt : undefined,
      ...(was.pc === pc ? { places: was.places, executors: was.executors } : {}),
      status: reply?.status === 404 && error === "not found" ? "old" : "failed",
    });
  }, [pc]);
  /** Which PC's saved list the disk has answered for: until then "nothing saved" would flash before it shows. */
  const [readFor, setReadFor] = useState<string>();
  // Nothing read since the app started: the PC's saved list, until a live read takes its place.
  useEffect(() => {
    if (pc === "demo" || !pc || kept?.pc === pc) return;
    void saved.loadBots(pc).then((got) => {
      setReadFor(pc);
      if (!got || kept?.pc === pc) return;
      kept = { pc, bots: got.bots, savedAt: got.at };
      setRead((was) => (was.pc === pc && (was.bots || was.status === "old") ? was : { pc, bots: got.bots, status: "ok", savedAt: got.at }));
    });
  }, [pc]);
  // Also when the PC can be asked again, while in view: the saved copy goes at once, not up to 30 s after the notice closed.
  const canAsk = c.canAsk;
  useFocusEffect(useCallback(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh, canAsk]));
  const shown: typeof read = read.pc === pc ? read : { pc, status: "loading" };
  const reading = pc !== "demo" && pc !== "" && kept?.pc !== pc && readFor !== pc;
  return { bots: shown.bots, status: shown.status, savedAt: shown.savedAt, reading, refresh, places: shown.places, executors: shown.executors };
}

/**
 * A bot's buttons (POST /api/bots/*), each read again after; the note says how it went, for a few seconds. `busy`: the
 * button asked, which is off until the PC answers.
 */
export function useBotActions(refresh: () => Promise<void>) {
  const c = useConnection();
  const [busy, setBusy] = useState<string>();
  const [note, setNote] = useState<{ id: string; text: string; retry?: () => void }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const act = async (id: string, button: string, ask: () => Promise<{ status: number; body?: unknown }>, done: string) => {
    setBusy(`${id}:${button}`);
    // A request the PC did not answer in time (20 s) rejects, and comes here as "failed" too.
    const answer = botReply(await ask().catch(() => undefined));
    setBusy(undefined);
    clearTimeout(timer.current);
    if (answer === "failed") {
      // Stays with its 다시 하기 until the next press: a button that went away by itself could not be pressed.
      setNote({ id, text: t.pcNoAnswer, retry: () => void act(id, button, ask, done) });
    } else {
      setNote({ id, text: answer === "ok" ? done : answer === "busy" ? t.botBusy : answer === "paused" ? t.botChip_paused : t.botGone });
      timer.current = setTimeout(() => setNote(undefined), 4000);
    }
    void refresh();
  };
  return {
    busy,
    note,
    /** Every button here asks the PC: shown, but off while it cannot be reached. */
    off: !c.canAsk,
    run: (bot: PhoneBot) => act(bot.id, "run", () => c.request("POST", "/api/bots/run", { body: { id: bot.id } }), t.botStarted),
    pause: (bot: PhoneBot) => act(bot.id, "pause", () => c.request("POST", "/api/bots/pause", { body: { id: bot.id, paused: !bot.paused } }), bot.paused ? t.botResumedNote : t.botPausedNote),
    missed: (bot: PhoneBot, run: boolean) => act(bot.id, run ? "missedRun" : "missedSkip", () => c.request("POST", "/api/bots/missed", { body: { id: bot.id, run } }), run ? t.botStarted : t.botSkippedNote),
    /** 대화 열기: the PC opens the bot's session if it is not running, and the chat shows as it starts. */
    open: async (bot: PhoneBot) => {
      setBusy(`${bot.id}:open`);
      const reply = await c.request("POST", "/api/bots/open", { body: { id: bot.id } }).catch(() => undefined);
      setBusy(undefined);
      const id = reply?.status === 200 && typeof reply.body === "object" && reply.body !== null ? (reply.body as { sessionId?: unknown }).sessionId : undefined;
      if (typeof id === "string") router.push({ pathname: "/session/[id]", params: { id, opening: "1" } });
      else setNote({ id: bot.id, text: botReply(reply) === "gone" ? t.botGone : t.openFolderFailed });
    },
  };
}

/** A small grey pill on a bot card: its next time, how its last run went. */
export function Chip({ text, color }: { text: string; color: string }) {
  const { c: p } = useTheme();
  return (
    <View style={{ paddingHorizontal: space.sm, paddingVertical: space.xxs + 1, borderRadius: radius.sm, borderCurve: "continuous", backgroundColor: p.raise }}>
      <Text style={{ ...font.regular, fontSize: size.footnote, color }} numberOfLines={1}>{text}</Text>
    </View>
  );
}

/** A small button of the missed box: amber for running it, plain for letting it go. */
function MissedButton({ title, strong, busy, off, onPress }: { title: string; strong?: boolean; busy: boolean; off?: boolean; onPress: () => void }) {
  const { c: p } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ busy, disabled: busy || !!off }} disabled={busy || off} onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: space.md + 2, borderRadius: radius.md - 2, borderCurve: "continuous", justifyContent: "center",
        ...(strong ? { backgroundColor: p.live } : { borderWidth: 1, borderColor: p.line }), opacity: off ? 0.4 : pressed || busy ? 0.55 : 1,
      })}>
      <Text style={{ ...(strong ? font.semibold : font.regular), fontSize: size.sub, color: strong ? p.onLive : p.text }}>{title}</Text>
    </Pressable>
  );
}

/**
 * A due time that passed while the PC or Lepons was off: run it once, or let it go. Paused, running it would only be
 * called off, so only letting it go is offered (as on the PC). `row`: the detail page's one-line form.
 */
export function MissedBox({ bot, row, busy, off, onRun, onSkip }: { bot: PhoneBot; row?: boolean; busy: string | undefined; off?: boolean; onRun: () => void; onSkip: () => void }) {
  const { c: p } = useTheme();
  if (!bot.missed) return null;
  const text = fmt(row ? t.botMissedShort : t.botMissedCard, { count: bot.missed.count, when: when(bot.missed.at) });
  const buttons = (
    <>
      {bot.paused ? null : <MissedButton title={row ? t.botMissedRunShort : t.botMissedRun} strong busy={busy === `${bot.id}:missedRun`} off={off} onPress={onRun} />}
      <MissedButton title={t.botMissedSkip} busy={busy === `${bot.id}:missedSkip`} off={off} onPress={onSkip} />
    </>
  );
  return (
    <View style={{ borderWidth: 1, borderColor: p.liveDim, backgroundColor: `${p.live}14`, borderRadius: radius.md, borderCurve: "continuous", paddingHorizontal: space.md, paddingVertical: space.sm + 2, gap: space.sm, ...(row ? { flexDirection: "row", alignItems: "center" } : {}) }}>
      <Text style={{ ...font.regular, fontSize: size.sub, color: p.live, ...(row ? { flex: 1 } : {}) }}>{text}</Text>
      {row ? buttons : <View style={{ flexDirection: "row", gap: space.sm }}>{buttons}</View>}
    </View>
  );
}

/** How a bot's last button went, under it; a request the PC did not answer offers 다시 하기 beside the words. */
export function BotNote({ note, off }: { note: { text: string; retry?: () => void }; off: boolean }) {
  const { c: p, s } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <Text style={[s.dim, { flex: 1 }]} accessibilityLiveRegion="polite">{note.text}</Text>
      {note.retry ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t.retry} accessibilityState={{ disabled: off }} disabled={off} hitSlop={4} onPress={note.retry}
          style={({ pressed }) => ({ minHeight: 44, minWidth: 44, justifyContent: "center", opacity: off ? 0.4 : pressed ? 0.5 : 1 })}>
          <Text style={{ ...font.semibold, fontSize: size.footnote, color: p.link }}>{t.retry}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const reasons = ["busy", "unreachable", "timeout", "open_failed", "paused", "interrupted", "no_folder", "edited", "error"] as const;

/** A bot's recent runs, newest first: when, its job, how it ended and why it was skipped (the PC sends no answers). */
export function BotRuns({ runs }: { runs: PhoneBot["runs"] }) {
  const { c: p, s } = useTheme();
  if (runs.length === 0) return <Text style={s.dim}>{t.botNoRuns}</Text>;
  return (
    <Group>
      {runs.map((run, i) => {
        const color = p[runTone(run.status)];
        const why = run.status === "skipped" && (reasons as readonly string[]).includes(run.reason ?? "") ? ` · ${t[`botWhy_${run.reason as (typeof reasons)[number]}`]}` : "";
        return (
          <View key={`${run.at}-${i}`} accessible style={[s.row, { gap: space.md - 2, paddingHorizontal: space.md + 2, paddingVertical: space.md - 1, minHeight: 44 }]}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
            <Text style={{ ...font.regular, fontSize: size.sub, color: p.text, flex: 1 }} numberOfLines={1}>{run.jobText ? `${when(run.at)} · ${run.jobText}` : when(run.at)}</Text>
            <Text style={{ ...font.regular, fontSize: size.footnote, color }}>{`${t[`botRun_${run.status}`]}${why}`}</Text>
          </View>
        );
      })}
    </Group>
  );
}

/** A few choices as pills that wrap, one chosen: an AI, a day of the week. */
export function Choices<K extends string>({ items, value, onChange, label }: { items: readonly (readonly [K, string])[]; value: K | undefined; onChange: (key: K) => void; label: string }) {
  const { c: p } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
      {items.map(([key, text]) => {
        const on = key === value;
        return (
          <Pressable key={key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange(key)}
            style={({ pressed }) => ({
              minHeight: 44, paddingHorizontal: space.md + 2, borderRadius: radius.md - 2, borderCurve: "continuous", justifyContent: "center",
              ...(on ? { backgroundColor: p.ink } : { borderWidth: 1, borderColor: p.line, backgroundColor: p.card }), opacity: pressed ? 0.6 : 1,
            })}>
            <Text style={{ ...(on ? font.semibold : font.regular), fontSize: size.sub, color: on ? p.onInk : p.text }}>{text}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A full-width button of a form or the request card: amber for the main answer, red words for 거절. */
export function FormButton({ title, onPress, busy, off, strong, danger }: { title: string; onPress: () => void; busy?: boolean; off?: boolean; strong?: boolean; danger?: boolean }) {
  const { c: p } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ busy: !!busy, disabled: !!busy || !!off }} disabled={busy || off} onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48, paddingHorizontal: space.lg, borderRadius: radius.md, borderCurve: "continuous", alignItems: "center", justifyContent: "center",
        ...(strong ? { backgroundColor: p.live } : { backgroundColor: p.card, borderWidth: 1, borderColor: p.line }),
        opacity: off ? 0.4 : pressed || busy ? 0.55 : 1,
      })}>
      {busy ? <ActivityIndicator size="small" color={strong ? p.onLive : p.muted} />
        : <Text style={{ ...(strong ? font.semibold : font.regular), fontSize: size.callout, color: strong ? p.onLive : danger ? p.stop : p.text }}>{title}</Text>}
    </Pressable>
  );
}

/** A small text button beside a title: 시간 바꾸기, 빼기. */
function LinkButton({ title, onPress, label }: { title: string; onPress: () => void; label: string }) {
  const { c: p } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={4} onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "flex-end", opacity: pressed ? 0.5 : 1 })}>
      <Text style={{ ...font.semibold, fontSize: size.footnote, color: p.link }}>{title}</Text>
    </Pressable>
  );
}

/** A job in a form: its time as it came (`when`, `at` its reading) until changed with `pick`, and its instructions. */
export type DraftJob = { id?: string; when: string; at?: When; instructions: string; pick?: TimePick };
/** What the job's time sends: the form's words once changed, else its `when` as it came; undefined while the typed time is bad. */
export const jobWhen = (job: DraftJob): string | undefined => (job.pick ? whenWords(job.pick) : job.when);
export const jobReady = (job: DraftJob) => job.instructions.trim() !== "" && jobWhen(job) !== undefined;
const jobTime = (job: DraftJob): string => {
  const words = job.pick ? whenWords(job.pick) : undefined;
  const at = job.pick ? (words === undefined ? undefined : wordsWhen(words)) : job.at;
  return at ? whenText(at, timeWords) : job.pick ? "" : job.when;
};
const everyItems = (["daily", "weekdays", "weekly", "hourly"] as const).map((every) => [every, t[`botEvery_${every}`]] as const);
/** Monday first, as a week is read here. */
const dayItems = [1, 2, 3, 4, 5, 6, 0].map((day) => [String(day), timeWords.weekdays[day]!] as const);

/** One job of a form: its time, worded, with 시간 바꾸기 for the simple choices (매일, 평일, 매주, 매시간 and a time), and what to do. */
export function JobEditor({ job, n, onChange, onRemove }: { job: DraftJob; n: number; onChange: (job: DraftJob) => void; onRemove?: () => void }) {
  const { c: p, s } = useTheme();
  const pick = job.pick;
  const setPick = (patch: Partial<TimePick>) => onChange({ ...job, pick: { ...(pick ?? pickOf(job.at)), ...patch } });
  const bad = pick !== undefined && pick.every !== "hourly" && clockOf(pick.time) === undefined;
  const title = fmt(t.botJobN, { n });
  return (
    <View style={{ borderWidth: 1, borderColor: p.line, borderRadius: radius.md, borderCurve: "continuous", padding: space.md, gap: space.md - 2 }}>
      <View style={[s.row, { gap: space.sm }]}>
        <Text style={{ ...font.semibold, fontSize: size.sub, color: p.text, flex: 1 }}>{`${title} · ${jobTime(job)}`}</Text>
        {pick ? null : <LinkButton title={t.botTimeChange} label={`${title}, ${t.botTimeChange}`} onPress={() => setPick({})} />}
        {onRemove ? <LinkButton title={t.botJobRemove} label={`${title}, ${t.botJobRemove}`} onPress={onRemove} /> : null}
      </View>
      {pick ? (
        <>
          <Segments role="radio" items={everyItems} value={pick.every} onChange={(every) => setPick({ every })} />
          {pick.every === "weekly" ? <Choices label={t.botEvery_weekly} items={dayItems} value={String(pick.day)} onChange={(day) => setPick({ day: Number(day) })} /> : null}
          {pick.every === "hourly" ? null : (
            <TextInput style={[s.input, bad ? { borderColor: p.stop } : null]} value={pick.time} onChangeText={(time) => setPick({ time })} placeholder="09:00" placeholderTextColor={p.muted}
              keyboardType="numbers-and-punctuation" maxLength={5} accessibilityLabel={`${title}, ${t.botTime}`} />
          )}
          {bad ? <Text style={s.error}>{t.botTimeBad}</Text> : null}
        </>
      ) : null}
      <TextInput style={[s.input, { minHeight: 88, textAlignVertical: "top" }]} multiline value={job.instructions} onChangeText={(instructions) => onChange({ ...job, instructions })}
        placeholder={t.botJobPlaceholder} placeholderTextColor={p.muted} maxLength={4000} accessibilityLabel={title} />
    </View>
  );
}

/** Words for how POST /api/bots/new or /api/approval went wrong: the PC's reason where the phone has words for it, else `fallback`. */
export function problemText(got: ReturnType<typeof makeReply>, reached: boolean, fallback: string): string {
  if (got === "old") return t.botNewOld;
  if (got === "ok" || got === "gone" || got === "failed") return reached ? fallback : t.pcNoAnswer;
  return t[`botProblem_${got}`];
}

/**
 * The AI's request waiting on the PC (GET /api/state `approval`), answered here as on the PC: the first answer counts.
 * One answered here leaves the view at once, with a line on how it went, while the PC's next state catches up.
 */
export function Approval({ approval, refresh }: { approval: PhoneApproval | undefined; refresh: () => Promise<void> }) {
  const { s } = useTheme();
  const [answered, setAnswered] = useState<string[]>([]);
  const [note, setNote] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const done = (id: string, text: string) => {
    setAnswered((was) => [...was, id]);
    setNote(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(undefined), 6000);
    void refresh();
  };
  return (
    <>
      {note ? <Text style={s.dim} accessibilityLiveRegion="polite">{note}</Text> : null}
      {approval && !answered.includes(approval.id) ? <ApprovalCard key={approval.id} approval={approval} onDone={(text) => done(approval.id, text)} /> : null}
    </>
  );
}

const clockAt = (ms: number) => new Date(ms).toTimeString().slice(0, 5);

function ApprovalCard({ approval: a, onDone }: { approval: PhoneApproval; onDone: (text: string) => void }) {
  const c = useConnection();
  const { c: p, s } = useTheme();
  const [draft, setDraft] = useState(() => ({ name: a.name, executor: a.executor, role: a.role, jobs: a.jobs.map((job): DraftJob => ({ ...job })) }));
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const request = useRef(c.request);
  useEffect(() => {
    request.current = c.request;
  });
  const seenAt = useRef(0);
  /** The PC keeps waiting while the phone looks: told on coming into view and as editing goes on, at most every 30 s. */
  const seen = useCallback(() => {
    if (Date.now() - seenAt.current < 30_000) return;
    seenAt.current = Date.now();
    void request.current("POST", "/api/approval/seen", { body: { id: a.id } }).catch(() => undefined);
  }, [a.id]);
  useEffect(seen, [seen]);
  const edit = (patch: Partial<typeof draft>) => {
    seen();
    setDraft((was) => ({ ...was, ...patch }));
  };
  const send = async (key: string, body: PhoneApprovalAnswer, doneText: string) => {
    setBusy(key);
    setProblem(undefined);
    const reply = await c.request("POST", "/api/approval", { body }).catch(() => undefined);
    setBusy(undefined);
    const got = makeReply(reply);
    if (got === "ok" || got === "gone") onDone(got === "ok" ? doneText : t.approvalGone);
    else setProblem(problemText(got, reply !== undefined, t.approvalFailed));
  };
  const allow = (as: "bot" | "schedule" | "schedules", doneText: string) => void send(as, {
    id: a.id, answer: "allowed", as, name: draft.name.trim(), executor: draft.executor, role: draft.role,
    jobs: draft.jobs.map((job) => ({ ...(job.id === undefined ? {} : { id: job.id }), when: jobWhen(job)!, instructions: job.instructions })),
  }, doneText);
  const jobsOk = draft.name.trim() !== "" && draft.jobs.every(jobReady);
  const botOk = jobsOk && draft.role.trim() !== "";
  const off = !c.canAsk || busy !== undefined;
  // A schedule that may become a bot needs a role then.
  const asBot = a.kind === "bot" || a.canBot;
  const executors = a.executors.some((one) => one.kind === draft.executor) ? a.executors : [{ kind: draft.executor, label: draft.executor }, ...a.executors];
  const title = t[`approvalTitle_${a.kind === "schedule" ? "schedule" : a.editing ? "edit" : "bot"}`];
  return (
    <View style={[s.card, s.strong, { gap: space.md }]}>
      <View style={{ gap: space.xxs }}>
        <Text style={{ ...font.semibold, fontSize: size.headline, color: p.text }} accessibilityRole="header">{title}</Text>
        <Text style={{ ...font.regular, fontSize: size.footnote, color: p.muted }}>{`${a.pc} · ${a.folder} · ${fmt(t.approvalFrom, { source: a.source })}`}</Text>
        <Text style={{ ...font.regular, fontSize: size.footnote, color: p.muted }}>{fmt(t.approvalUntil, { time: clockAt(a.until) })}</Text>
      </View>
      <Section title={t.botName}>
        {a.editing ? <Text style={s.text}>{draft.name}</Text> : (
          <TextInput style={s.input} value={draft.name} onChangeText={(name) => edit({ name })} maxLength={100} accessibilityLabel={t.botName} placeholderTextColor={p.muted} />
        )}
      </Section>
      {executors.length > 1 ? (
        <Section title={t.botAi}>
          <Choices label={t.botAi} items={executors.map((one) => [one.kind, one.label] as const)} value={draft.executor} onChange={(executor) => edit({ executor })} />
        </Section>
      ) : null}
      {asBot ? (
        <Section title={t.botRole}>
          <TextInput style={[s.input, { minHeight: 88, textAlignVertical: "top" }]} multiline value={draft.role} onChangeText={(role) => edit({ role })} maxLength={4000}
            placeholder={t.botRolePlaceholder} placeholderTextColor={p.muted} accessibilityLabel={t.botRole} />
        </Section>
      ) : null}
      {draft.jobs.map((job, i) => (
        <JobEditor key={job.id ?? i} job={job} n={i + 1} onChange={(next) => edit({ jobs: draft.jobs.map((one, j) => (j === i ? next : one)) })} />
      ))}
      {a.notes.map((line, i) => <Text key={i} style={s.dim}>{line}</Text>)}
      <Text style={{ ...font.regular, fontSize: size.sub, lineHeight: 20, color: p.live }}>{t.approvalWarn}</Text>
      {problem ? <Text style={s.error} accessibilityLiveRegion="polite">{problem}</Text> : null}
      <View style={{ gap: space.sm }}>
        {a.kind === "bot" ? (
          <>
            <FormButton title={a.editing ? t.approvalFixBot : t.approvalMakeBot} strong busy={busy === "bot"} off={off || !botOk} onPress={() => allow("bot", a.editing ? t.approvalDoneFix : t.approvalDoneBot)} />
            {a.canSchedule ? <FormButton title={t.approvalAsSchedules} busy={busy === "schedules"} off={off || !jobsOk} onPress={() => allow("schedules", t.approvalDoneSchedule)} /> : null}
          </>
        ) : (
          <>
            <FormButton title={t.approvalSchedule} strong busy={busy === "schedule"} off={off || !jobsOk} onPress={() => allow("schedule", t.approvalDoneSchedule)} />
            {a.canBot ? <FormButton title={t.approvalAsBot} busy={busy === "bot"} off={off || !botOk} onPress={() => allow("bot", t.approvalDoneBot)} /> : null}
          </>
        )}
        <FormButton title={t.approvalRefuse} danger busy={busy === "refused"} off={off} onPress={() => void send("refused", { id: a.id, answer: "refused" }, t.approvalRefused)} />
      </View>
    </View>
  );
}

/** On a session's chat: an AI's request waits on the 봇 tab. */
export function ApprovalBanner({ approval }: { approval: PhoneApproval }) {
  const { c: p } = useTheme();
  const text = t[`approvalBanner_${approval.kind}`];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${text}, ${t.approvalOpen}`} onPress={() => router.navigate("/bots")}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 44, borderWidth: 1, borderColor: p.liveDim, backgroundColor: `${p.live}14`,
        borderRadius: radius.md, borderCurve: "continuous", paddingHorizontal: space.md, paddingVertical: space.sm, opacity: pressed ? 0.6 : 1,
      })}>
      <Text style={{ ...font.regular, fontSize: size.sub, color: p.live, flex: 1 }}>{text}</Text>
      <Text style={{ ...font.semibold, fontSize: size.footnote, color: p.link }}>{t.approvalOpen}</Text>
    </Pressable>
  );
}
