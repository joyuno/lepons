import { setStringAsync } from "expo-clipboard";
import { router, type Href } from "expo-router";
import { SymbolView } from "expo-symbols";
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Alert, Keyboard, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotPicture, knownBots, openBotChat, pcOf, useBotColor } from "@/bots-ui";
import { useConnection, useTermSize } from "@/connection";
import { fmt, t } from "@/i18n";
import { Appear, Crossfade, Press, useLive } from "@/motion";
import { shownUploads } from "@/phone/attachments";
import type { LineWords } from "@/phone/lepons-line";
import { mentionRuns } from "@/phone/mention";
import { thereAndBack } from "@/phone/motion";
import { replyBlocks, replyRuns } from "@/phone/reply";
import { DemoBadge, font, mono, monoSizes, radius, SelectableText, size, space, useTheme } from "@/ui";
import { findPaths } from "../../cockpit/src/shared/term-paths.ts";

/**
 * The session chat's own parts (session/[id].tsx), shared with the all-bots chat ((tabs)/bots.tsx) so both look and act the same:
 * the drawn header, the answer bar with its box, round send button, "/" and "@" list and note, the person's bubble,
 * the answer card with its Markdown, and the line Lepons typed.
 */

/** The theme, with terminal/mono text at the size picked in settings (this phone only). */
export function useSessionTheme() {
  const theme = useTheme();
  const termSize = useTermSize();
  return { ...theme, s: { ...theme.s, mono: [theme.s.mono, monoSizes[termSize]] } };
}

/** Opens a file path the agent printed (open-file.ts openPrinted), or a folder in the files tab; the chat's, so a tap on one goes there. */
export const PathOpen = createContext<((path: string, folder?: boolean) => void) | undefined>(undefined);
/** Between one block of a new answer and the next, and the most that can add up to. */
const BLOCK_DELAY = 40;
const BLOCK_DELAY_MAX = 160;

/**
 * A chat's header, drawn here, not by the stack: a native header centres its title on iOS. Back, a picture, the title
 * and a dim line under it (`lamp` before it). `onOpen`: what a tap on the title opens. `children`: under it (the tabs).
 */
export function ChatHeader({ title, picture, lamp, sub, onOpen, openHint, fallback, end, children }: { title: string; end?: ReactNode; picture?: ReactNode; lamp?: ReactNode; sub?: string; onOpen?: () => void; openHint?: string; fallback: Href; children?: ReactNode }) {
  const c = useConnection();
  const { c: p, s } = useSessionTheme();
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: p.line, paddingHorizontal: space.sm, paddingBottom: space.md, gap: space.md }}>
      <View style={[s.row, { gap: space.xs }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.back}
          onPress={() => (router.canGoBack() ? router.back() : router.replace(fallback))}
          style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.5 : 1 })}
        >
          <SymbolView name={{ ios: "chevron.left", android: "chevron_left" }} tintColor={p.text} size={24} />
        </Pressable>
        <Pressable
          accessibilityRole={onOpen ? "button" : undefined}
          accessibilityHint={onOpen ? openHint : undefined}
          disabled={!onOpen}
          onPress={onOpen}
          style={({ pressed }) => [s.row, { flex: 1, gap: space.sm, paddingHorizontal: space.xs, opacity: pressed ? 0.6 : 1 }]}
        >
          {picture}
          <View style={{ flex: 1 }}>
            <View style={[s.row, { gap: space.sm }]}>
              <Text style={{ ...font.bold, color: p.text, fontSize: size.headline, flexShrink: 1 }} numberOfLines={1} accessibilityRole="header">{title}</Text>
              {onOpen ? <SymbolView name={{ ios: "chevron.right", android: "chevron_right" }} tintColor={p.muted} size={13} style={{ marginStart: -space.xs }} /> : null}
              {c.demo ? <DemoBadge label={t.demo} /> : null}
            </View>
            {sub !== undefined ? (
              <View style={[s.row, { gap: space.xs + space.xxs }]}>
                {lamp}
                <Text style={{ ...font.regular, color: p.muted, fontSize: size.caption, flexShrink: 1 }} numberOfLines={1}>{sub}</Text>
              </View>
            ) : null}
          </View>
        </Pressable>
        {end}
      </View>
      {children}
    </View>
  );
}

/**
 * What the person sent, on ink at the right. A long paste folds to 10 lines so the answer under it stays in reach; a tap unfolds it, and unfolded it can be selected.
 * Each "@handle" that calls a known bot is in that bot's colour, only the "@handle". `flash`: just sent, each such "@handle"
 * glows once in its colour (the line went to that bot).
 */
export function UserBubble({ text, flash = false }: { text: string; flash?: boolean }) {
  const c = useConnection();
  const { c: p } = useSessionTheme();
  const color = useBotColor();
  const [open, setOpen] = useState(false);
  const long = text.length > 500 || text.split("\n").length > 10;
  const words = { ...font.regular, color: p.onInk, fontSize: size.callout, lineHeight: 22 };
  const bots = knownBots(pcOf(c));
  const glow = usePulse(flash);
  const shown = mentionRuns(shownUploads(text), bots.flatMap((one) => (one.handle ? [one.handle] : []))).map((piece, i) => {
    const tint = piece.handle === undefined ? undefined : color(bots.find((one) => one.handle === piece.handle)?.picture, true);
    return tint ? <Text key={i} style={{ ...font.semibold, color: tint, ...(glow > 0 ? { backgroundColor: tint.replace(/^hsl\((.*)\)$/, `hsla($1, ${(0.38 * glow).toFixed(3)})`) } : null) }}>{piece.text}</Text> : piece.text;
  });
  return (
    <View style={{ alignSelf: "flex-end", backgroundColor: p.ink, borderRadius: radius.lg, borderBottomRightRadius: radius.xs, borderCurve: "continuous", paddingHorizontal: space.md, paddingVertical: space.sm, maxWidth: "80%", gap: space.xs }}>
      {long && !open ? <Text style={words} numberOfLines={10} onPress={() => setOpen(true)}>{shown}</Text> : <SelectableText style={words}>{shown}</SelectableText>}
      {long ? <Text style={{ ...font.semibold, color: p.onInk, opacity: 0.7, fontSize: size.caption }} onPress={() => setOpen(!open)}>{open ? t.showLess : t.showMore}</Text> : null}
    </View>
  );
}

/** After a sent bubble rises in, how long its "@handle" glows. */
const FLASH_DELAY = 300;
const FLASH_MS = 600;

/**
 * 0 up to 1 and back to 0, once, on mount when `run` and the screen may move (reduce motion: stays 0). Drawn on the JS
 * side, a draw a frame for 0.6 s: a nested Text's background has no native-driven value.
 */
function usePulse(run: boolean): number {
  const live = useLive();
  const [go] = useState(() => run && live);
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!go) return;
    const began = Date.now() + FLASH_DELAY;
    let frame = requestAnimationFrame(function step() {
      const done = Math.min(1, Math.max(0, (Date.now() - began) / FLASH_MS));
      setLevel(done >= 1 ? 0 : thereAndBack(done));
      if (done < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [go]);
  return level;
}

/** The agent's words on a card the width of the page, so they read apart from the page and from what the reader sent. `fresh`: its blocks rise in. */
export function AnswerCard({ text, fresh }: { text: string; fresh?: boolean }) {
  const { c: p, s } = useSessionTheme();
  // A block added to an answer already on screen is as new as a new answer.
  const drawn = useRef(false);
  useEffect(() => {
    drawn.current = true;
  }, []);
  // Parsed again only when its text changed.
  const groups = useMemo(() => flowGroups(replyBlocks(text)), [text]);
  const body = [s.text, { fontSize: size.callout, lineHeight: 23 }];
  return (
    <View style={{ backgroundColor: p.card, borderRadius: radius.lg, borderBottomLeftRadius: radius.xs, borderCurve: "continuous", paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.sm }}>
      {/* Block by block, never letter by letter. */}
      {groups.map((group, i) => <Appear key={i} skip={!fresh && !drawn.current} delay={Math.min(i * BLOCK_DELAY, BLOCK_DELAY_MAX)}>{flows(group[0]!) ? <FlowText blocks={group} body={body} /> : <ReplyBlock block={group[0]!} body={body} />}</Appear>)}
    </View>
  );
}

/** Under an answer, at its left: copy all of it, or share it; on iOS, the files and folders it names to open. */
export function AnswerActions({ text }: { text: string }) {
  const { c: p, s } = useSessionTheme();
  const open = useContext(PathOpen);
  const paths = useMemo(() => (Platform.OS === "ios" && open ? [...new Map(findPaths(text).map((match) => [match.path, match.folder === true])).entries()].slice(0, 4) : []), [text, open]);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // 32 points and 6 of slop all round: a 44-point target that looks small.
  const button = ({ pressed }: { pressed: boolean }) => [{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" } as const, pressed && { backgroundColor: p.raise }];
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, marginLeft: space.xs }}>
      <Press
        accessibilityRole="button"
        accessibilityLabel={copied ? t.copied : t.copy}
        hitSlop={6}
        onPress={() => {
          void setStringAsync(text).then(() => {
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 1500);
          }, () => undefined);
        }}
        style={button}
      >
        <SymbolView name={copied ? { ios: "checkmark", android: "check" } : { ios: "doc.on.doc", android: "content_copy" }} tintColor={p.muted} size={16} />
      </Press>
      <Press accessibilityRole="button" accessibilityLabel={t.share} hitSlop={6} onPress={() => void Share.share({ message: text }).catch(() => undefined)} style={button}>
        <SymbolView name={{ ios: "square.and.arrow.up", android: "share" }} tintColor={p.muted} size={16} />
      </Press>
      {paths.map(([path, folder]) => (
        <Press key={path} accessibilityRole="button" accessibilityLabel={fmt(t.openPath, { name: path })} hitSlop={6} onPress={() => open!(path, folder)}
          style={({ pressed }) => [{ height: 32, maxWidth: 160, flexDirection: "row", alignItems: "center", gap: space.xxs, paddingHorizontal: space.sm, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: p.line }, pressed && { backgroundColor: p.raise }]}>
          <SymbolView name={folder ? { ios: "folder", android: "folder" } : { ios: "doc", android: "description" }} tintColor={p.muted} size={13} />
          <Text style={[s.dim, { fontSize: size.caption, flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="head">{path.slice(path.lastIndexOf("/") + 1)}</Text>
        </Press>
      ))}
    </View>
  );
}

/** Whether the keyboard is up: on iOS from when it starts to move. */
export function useKeyboardUp() {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const shown = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => setKeyboard(true));
    const hidden = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setKeyboard(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return keyboard;
}

/**
 * The answer bar under a chat. Keyboard up (useKeyboardUp): it sits on the keyboard. Down: it runs to the screen's
 * edge and fills the home-indicator strip itself, so the screen's SafeAreaView leaves out its bottom edge. `edge` false:
 * above a tab bar, which fills that strip.
 */
export function ComposerBar({ keyboard, edge = true, children }: { keyboard: boolean; edge?: boolean; children: ReactNode }) {
  const { c: p } = useSessionTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: p.line, backgroundColor: p.bg, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: keyboard ? space.sm : edge ? Math.max(space.md, insets.bottom) : space.md, gap: space.sm }}>
      {children}
    </View>
  );
}

/** A row of the "/" or "@" list: what a tap puts in the box. `bot`: a bot's row, with its picture; a paused one dimmed. */
export type SuggestRow = { insert: string; label: string; detail?: string; bot?: { picture?: string; paused?: true } };

/** The "/" and "@" list at the top of the answer bar. */
export function SuggestionList({ rows, onPick }: { rows: SuggestRow[]; onPick(row: SuggestRow): void }) {
  const { c: p, s } = useSessionTheme();
  const color = useBotColor();
  if (rows.length === 0) return null;
  return (
    <ScrollView style={{ maxHeight: 200 }} keyboardShouldPersistTaps="always">
      {rows.map((row, i) => {
        const words = (
          <>
            <Text style={[s.mono, { fontWeight: "700" }, row.bot && { color: color(row.bot.picture) ?? p.text }]} numberOfLines={1}>{row.label}</Text>
            {row.detail ? <Text style={[s.dim, { fontSize: size.caption }]} numberOfLines={1}>{row.detail}</Text> : null}
          </>
        );
        // A bot row rises in, one after another, as the @ list opens; a row already shown holds still (Appear runs on mount).
        return (
          <Appear key={`${row.bot ? "b" : "f"}:${row.label}`} skip={!row.bot} delay={i * 25}>
            <Pressable
              accessibilityRole="button"
              accessibilityHint={row.bot?.paused ? t.botChip_paused : undefined}
              onPress={() => onPick(row)}
              style={({ pressed }) => [{ paddingVertical: space.sm, paddingHorizontal: space.sm, minHeight: 44, justifyContent: "center", borderRadius: radius.sm, borderCurve: "continuous" }, row.bot && { flexDirection: "row", alignItems: "center", gap: space.sm, opacity: row.bot.paused ? 0.5 : 1 }, pressed && { backgroundColor: p.raise }]}
            >
              {row.bot ? <><BotPicture picture={row.bot.picture} size={28} /><View style={{ flex: 1 }}>{words}</View></> : words}
            </Pressable>
          </Appear>
        );
      })}
    </ScrollView>
  );
}

/** The answer box: a card holding what is attached and the text (ChatInput). */
export function InputCard({ children }: { children: ReactNode }) {
  const { c: p } = useSessionTheme();
  return <View style={{ flex: 1, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, borderRadius: radius.lg, borderCurve: "continuous", overflow: "hidden" }}>{children}</View>;
}

/** The answer box's text. No fixed height: a multiline input grows with its lines up to maxHeight, then scrolls. Return is a line break. */
export function ChatInput(props: ComponentProps<typeof TextInput>) {
  const { c: p, s } = useSessionTheme();
  return (
    <TextInput
      {...props}
      style={[s.input, { minHeight: 44, maxHeight: 240, borderWidth: 0, backgroundColor: "transparent", borderRadius: 0, paddingHorizontal: space.lg, paddingVertical: space.sm, fontSize: size.callout, lineHeight: 22, textAlignVertical: "top" }]}
      multiline
      placeholderTextColor={p.muted}
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}

/** The round ink send button with an arrow: a check for a moment once the PC took it (`took`), a red stop while `stop`. `faded`: drawn as off. */
export function SendButton({ stop = false, took = false, disabled, faded, busy, hint, onPress }: { stop?: boolean; took?: boolean; disabled: boolean; faded: boolean; busy?: boolean; hint?: string; onPress(): void }) {
  const { c: p, s } = useSessionTheme();
  const face = { flex: 1, borderRadius: 22, alignItems: "center", justifyContent: "center" } as const;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={stop ? t.stop : t.send}
      accessibilityHint={hint}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.circle, { borderWidth: 0, backgroundColor: "transparent", opacity: faded ? 0.5 : pressed ? 0.7 : 1 }]}
    >
      <Crossfade
        on={stop}
        style={{ width: 44, height: 44 }}
        first={
          <Crossfade
            on={took}
            style={{ width: 44, height: 44 }}
            first={<View style={[face, { backgroundColor: p.ink }]}><SymbolView name={{ ios: "arrow.up", android: "arrow_upward" }} weight="bold" tintColor={p.onInk} size={20} /></View>}
            second={<View style={[face, { backgroundColor: p.ink }]}><SymbolView name={{ ios: "checkmark", android: "check" }} weight="bold" tintColor={p.onInk} size={20} /></View>}
          />
        }
        second={<View style={[face, { backgroundColor: p.stop }]}><SymbolView name={{ ios: "stop.fill", android: "stop" }} weight="bold" tintColor={p.onStop} size={20} /></View>}
      />
    </Press>
  );
}

/** A line under the box in the answer bar: why a send failed (`bad`, red), or a plain word. */
export function ComposerNote({ text, bad }: { text: string; bad?: boolean }) {
  const { c: p, s } = useSessionTheme();
  return <Text style={[s.dim, { fontSize: size.caption }, bad && { color: p.stop }]} accessibilityLiveRegion="polite">{text}</Text>;
}

export const lineWords: LineWords = {
  answer: t.botLineAnswer, ask: t.botLineAsk, reply: t.botLineReply, handoff: t.botLineHandoff, room: t.botLineRoom,
  start: t.botLineStart, scheduled: t.botLineScheduled, first: t.botLineFirst, preamble: t.botLinePreamble,
};

/**
 * A line Lepons typed into a bot's chat (its words from leponsWords), never the person's bubble; an all-bots chat handoff too.
 * `from`: a known bot's handle, whose chat a tap opens.
 */
export function LeponsLine({ words, from }: { words: string; from?: string }) {
  const c = useConnection();
  const { s } = useSessionTheme();
  const [busy, setBusy] = useState(false);
  // `busy` holds only after a redraw: a quick second tap would open the chat twice.
  const opening = useRef(false);
  const sender = from === undefined ? undefined : knownBots(pcOf(c)).find((one) => one.handle === from);
  const line = <Text style={[s.dim, { fontSize: size.footnote, textAlign: "center" }]} numberOfLines={2}>{words}</Text>;
  if (!sender) return <View style={{ paddingHorizontal: space.xs }}>{line}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy || !c.canAsk, busy }}
      disabled={busy || !c.canAsk}
      onPress={() => {
        if (opening.current) return;
        opening.current = true;
        setBusy(true);
        void openBotChat(c.request, sender.id).then((opened) => {
          opening.current = false;
          setBusy(false);
          if (opened) router.push({ pathname: "/session/[id]", params: { id: opened, opening: "1" } });
          else Alert.alert(t.openFolderFailed);
        });
      }}
      style={({ pressed }) => ({ minHeight: 44, justifyContent: "center", paddingHorizontal: space.xs, opacity: pressed || busy ? 0.6 : 1 })}
    >
      {line}
    </Pressable>
  );
}

type Block = ReturnType<typeof replyBlocks>[number];
/** Words, not a box: what runs together in one selectable text. */
const flows = (block: Block) => block.type !== "code" && block.type !== "table" && block.type !== "hr";
/** Blocks in a row that flow, as one group; a code box, a table or a rule on its own. */
function flowGroups(blocks: Block[]): Block[][] {
  const groups: Block[][] = [];
  for (const block of blocks) {
    const last = groups.at(-1);
    if (last && flows(block) && flows(last[0]!)) last.push(block);
    else groups.push([block]);
  }
  return groups;
}

/**
 * Paragraphs, headings, lists and quotes in one text, so a drag selects across
 * them (a selection never leaves its own text view, SelectableText). A list
 * item's wrapped lines start under its bullet, not past it; a quote's bar is a character.
 */
function FlowText({ blocks, body }: { blocks: Block[]; body: object[] }) {
  const { c: p } = useSessionTheme();
  return (
    <SelectableText style={body}>
      {blocks.map((block, i) => (
        <Fragment key={i}>
          {/* Between blocks a short empty line: about the gap the boxes had, not a whole line's. */}
          {i > 0 ? <>{"\n"}<Text style={{ fontSize: 4, lineHeight: 8 }}>{"\n"}</Text></> : null}
          {block.type === "list" ? block.items.map((text, j) => (
            <Fragment key={j}>
              {j > 0 ? "\n" : null}
              <Text style={{ color: p.muted }}>{block.ordered ? `${(block.start ?? 1) + j}. ` : "•  "}</Text>
              <Runs text={text} />
            </Fragment>
          ))
          : block.type === "quote" ? <Text style={{ color: p.muted }}><Text style={{ color: p.line }}>{"▎ "}</Text><Runs text={block.text} /></Text>
          : block.type === "h" ? <Text style={{ ...font.bold, fontSize: size.headline }}><Runs text={block.text} /></Text>
          : block.type === "p" ? <Runs text={block.text} /> : null}
        </Fragment>
      ))}
    </SelectableText>
  );
}

function ReplyBlock({ block, body }: { block: Block; body: object[] }) {
  const { c: p, s } = useSessionTheme();
  if (block.type === "code") {
    // A plain box that wraps: a horizontal ScrollView here measured one
    // line of code as several, leaving a tall empty box.
    return (
      <View style={{ backgroundColor: p.raise, borderRadius: radius.sm, borderCurve: "continuous", paddingHorizontal: space.md, paddingVertical: space.sm }}>
        <SelectableText style={s.mono}>{block.text}</SelectableText>
      </View>
    );
  }
  if (block.type === "table") return <Table head={block.head} rows={block.rows} />;
  if (block.type === "hr") return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.line, marginVertical: space.xs }} />;
  if (block.type === "list") {
    return (
      <View style={{ gap: space.xs }}>
        {block.items.map((text, j) => (
          <View key={j} style={{ flexDirection: "row", gap: space.sm }}>
            <Text style={[body, { color: p.muted }]}>{block.ordered ? `${(block.start ?? 1) + j}.` : "•"}</Text>
            <Inline text={text} style={[body, { flex: 1 }]} />
          </View>
        ))}
      </View>
    );
  }
  if (block.type === "quote") {
    // The bar on a View: a multiline input draws no one-sided border.
    return (
      <View style={{ borderLeftWidth: 3, borderLeftColor: p.line, paddingLeft: space.md }}>
        <Inline text={block.text} style={[body, { color: p.muted }]} />
      </View>
    );
  }
  return <Inline text={block.text} style={[body, block.type === "h" && { ...font.bold, fontSize: size.headline }]} />;
}

/** `code` and **bold** as styled runs, everything else as text: never markup. */
function Runs({ text }: { text: string }) {
  const { c: p } = useSessionTheme();
  // A file or folder path opens on a tap, on Android: iOS's selectable text takes no nested press, so there the paths are buttons under the answer (AnswerActions).
  const tap = useContext(PathOpen);
  const open = Platform.OS === "android" ? tap : undefined;
  const pathStyle = { textDecorationLine: "underline", textDecorationStyle: "dotted", color: p.link } as const;
  const withPaths = (words: string, key: number) => {
    const found = open ? findPaths(words) : [];
    if (found.length === 0) return words;
    let at = 0;
    const pieces: ReactNode[] = [];
    for (const match of found) {
      pieces.push(words.slice(at, match.index), <Text key={`${key}-${match.index}`} style={pathStyle} onPress={() => open!(match.path, match.folder)}>{match.text}</Text>);
      at = match.index + match.text.length;
    }
    pieces.push(words.slice(at));
    return <Fragment key={key}>{pieces}</Fragment>;
  };
  return replyRuns(text).map((run, i) =>
    run.kind === "text" ? withPaths(run.text, i)
    : run.kind === "code" ? <CodeRun key={i} text={run.text} open={open} style={pathStyle} />
    // A web link opens in the browser. In iOS's selectable text a nested press never fires; the text view's own link detection opens it there (SelectableText).
    // Words that are not the address are followed by the host they open, dimmed: "문서 (evil.example)".
    : run.kind === "link" ? <Text key={i} style={{ textDecorationLine: "underline", color: run.url ? p.link : undefined }} onPress={run.url ? () => void Linking.openURL(run.url!) : undefined}>{run.text}{run.host ? <Text style={{ color: p.muted, textDecorationLine: "none" }}> ({run.host})</Text> : null}</Text>
    : <Text key={i} style={font.bold}>{run.text}</Text>);
}

/** `code`: a tap opens it when the whole of it is a file or folder path (`src/a.ts:12`, `src/app/`). */
function CodeRun({ text, open, style }: { text: string; open: ((path: string, folder?: boolean) => void) | undefined; style: object }) {
  const { c: p } = useSessionTheme();
  const [found] = open ? findPaths(text) : [];
  const path = found?.text === text ? found.path : undefined;
  return <Text style={[{ fontFamily: mono, fontSize: size.footnote, backgroundColor: p.raise }, path !== undefined && style]} onPress={path !== undefined ? () => open!(path, found!.folder) : undefined}>{text}</Text>;
}

function Inline({ text, style }: { text: string; style: object }) {
  return <SelectableText style={style}><Runs text={text} /></SelectableText>;
}

/** About how wide a cell's text runs at 14 pt: wide (CJK) characters count double. */
const cellWidth = (text: string) => Math.min(240, Math.max(56, [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? 14 : 8), 0) + 2 * space.sm));

/** A Markdown table as a grid: each column as wide as its text (240 at most, then it wraps), sideways scroll past the bubble. */
function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  const { c: p, s } = useSessionTheme();
  const all = [head, ...rows];
  const widths = Array.from({ length: Math.max(...all.map((row) => row.length)) }, (_, j) => Math.max(...all.map((row) => cellWidth(row[j] ?? ""))));
  return (
    // scrollsChildToFocus off for the same reason as the chat's own list: a long-press on a half-shown cell slid the table under the finger.
    <ScrollView horizontal scrollsChildToFocus={false} style={{ flexGrow: 0 }} showsHorizontalScrollIndicator={false}>
      <View style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: p.line, borderRadius: radius.sm, borderCurve: "continuous", overflow: "hidden" }}>
        {all.map((row, i) => (
          <View key={i} style={{ flexDirection: "row", backgroundColor: i === 0 ? p.raise : undefined, borderTopWidth: i === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: p.line }}>
            {widths.map((width, j) => (
              // A plain Text: a table holds many short cells, and on iOS a cell copies whole (SelectableText).
              <Text key={j} selectable style={[s.text, { width, fontSize: size.sub, lineHeight: 20, paddingHorizontal: space.sm, paddingVertical: space.xs }, i === 0 && font.semibold]}><Runs text={row[j] ?? ""} /></Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
