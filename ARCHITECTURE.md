# Architecture / 구조 개요

A map for contributors, with the chat view first. Korean terms in quotes are what the UI says. File paths are relative
to the repository root.

## Top-level map

| Folder | What it is |
|---|---|
| `cockpit/` | The desktop app (Electron, TypeScript). Everything below the chat section is about this. |
| `mobile/` | The phone app (Expo / React Native, TypeScript). It talks to a desktop Lepons through the relay and shows the same sessions. |
| `relay/` | A small Go WebSocket relay that passes binary frames between the phone and the PC, which both connect outward to it (no router ports opened). It does not interpret them. |
| `schema/` | JSON Schema for the read envelope (`read-envelope.schema.json`), the format of one PC reading another's shared folder. |
| `site/` | The static home page (plain HTML/CSS, no build step). |

Inside `cockpit/src/`: `main/` (Electron main process: windows, IPC handlers, files, SSH, updates), `preload/` (the narrow
bridge exposed to the page), `renderer/` (the UI: vanilla TS + CSS, no framework), `shared/` (types and pure helpers
used by both sides; `shared/ipc.ts` holds the IPC channel names and the `Cockpit` API type), `session/` and `ssh/`
(local and remote terminal sessions, tmux), `workflow/` (readers for each AI's transcript), `phone/` (the phone
web page and its server, which also reads the screen for menus), `agent/` (the AI tools Lepons knows: Claude Code,
Codex, OpenCode, ...), `i18n/` (the ko/en/zh dictionaries in `i18n.ts`).

## One live terminal session, two views

A Lepons "session" is a real terminal session: a pty running the AI's CLI (Claude Code, Codex, ...), locally or over SSH
(inside tmux on the remote machine so it survives a dropped connection). The terminal view (xterm.js) is that session
drawn as characters. The **chat view** is the same session drawn as a conversation:

```
            +----------------------- one live CLI session (pty / tmux) -----------------------+
            |                                                                                  |
 CLI writes its record to disk                                           keys / pasted text in  |
 (Claude/Codex transcript files)                                         (what the user types)  |
            |                                                                                  |
            v                                                                                  ^
   main: workflowOf()  --IPC sessionWorkflow-->  chat-view.ts  --typeLine / card keys-->  terminal
   (workflow/*.ts parses the records)             (draws rows)                              (renderer/main.ts)
```

- **Reading.** The chat never talks to the AI directly. The CLIs already write each turn to their own transcript files
  (Claude Code: `~/.claude/projects/<slug>/<session>.jsonl`; Codex and OpenCode have their own places). The main process
  parses those into `WorkflowItem` events (`cockpit/src/workflow/transcript.ts`, `codex.ts`, `opencode.ts`; remote machines
  are read over SSH) and serves them through the `sessionWorkflow` IPC channel (`workflowOf` in `cockpit/src/main/index.ts`).
  `main/transcript-watch.ts` watches transcript directories and tells the UI when something changed, and the visible chat
  also re-reads on a timer. A chat that is not on screen is not read.
- **Writing.** What the user types in the chat is typed into the same terminal, as a person would: pasted (bracketed
  paste, so multi-line text stays in the prompt), then Enter. `typeLine()` in `cockpit/src/renderer/chat-view.ts` does this
  and refuses to send while a menu is on the screen, because Enter would pick the highlighted choice. `sendFromChat()` in
  `renderer/main.ts` wires it to the terminal; `renderer/auto-type.ts` holds back automatic typing while the person is
  typing in that pane themselves.
- **Choice prompts.** When the CLI asks a question (an approval, "1. Yes / 2. No", a multi-select, a question set), the
  chat shows buttons. They are read **off the terminal's screen**, not from the transcript: `phone/menu.ts` (`menuFrom`)
  finds a numbered menu at the bottom of the screen, strictly (it must be the last thing shown, numbered with no gaps),
  `phone/ask.ts` turns it into a question, and `renderer/chat-ask.ts` makes the PC's card from it (multi-select boxes,
  tabs, a free-text row, yes/no lines). A press types the keys for that choice, and only while a fresh read of the
  screen still shows the menu the card was drawn for. If the screen cannot be read as a card, the chat says to answer in
  the terminal and offers a switch button.
- **Which AIs.** Today the chat is drawn for Claude Code and Codex (`chatAgent()` in `chat-view.ts`). Other AI sessions, shell
  tabs and file tabs keep their normal view. The terminal keeps running (and keeps its size) behind the chat, so
  switching back and forth is free.

### Why not the Agent SDK, an app-server, or ACP?

Driving each CLI through its SDK/app-server/ACP would give cleaner events, but it would break what Lepons is for:

1. The user flips between the terminal and the chat **on the same live session**. With an SDK there is no terminal to
   flip to; with a terminal there is no SDK process to attach to.
2. Phones and other PCs **attach to the same terminal session** (the phone web page and the mobile app read the same
   screen and transcript and send the same input). One session, many viewers.
3. **One path for every CLI.** Each AI has a different SDK or none. Every CLI has a terminal and (mostly) a transcript, so
   the same code serves Claude Code, Codex and the rest, and a new CLI needs a transcript reader, not a new integration.

The cost is that reading a screen is heuristic. That is why the menu reader is strict (a wrong button would type a digit
into the AI) and why every key sent for a card is re-checked against the screen first.

### Main files for the chat

| File | Role |
|---|---|
| `cockpit/src/renderer/chat-view.ts` | The chat itself: folds events into rows (`chatRows`), draws bubbles, work rows, subagents, the composer, the model chip; `typeLine` sends input. |
| `cockpit/src/renderer/chat-ask.ts` | Question cards read from the screen and the keys a press sends. |
| `cockpit/src/renderer/main.ts` | Creates a chat per session (`createChatView`), owns the terminals, wires `sendFromChat`, switching between chat and terminal. |
| `cockpit/src/renderer/markdown.ts` | Renders the AI's answers (`renderAnswer`). |
| `cockpit/src/renderer/auto-type.ts` | Do not type over the person's own keystrokes. |
| `cockpit/src/workflow/transcript.ts`, `codex.ts`, `opencode.ts` | Parse each AI's record into `WorkflowItem` events (prompts, notes, tool steps, subagents). |
| `cockpit/src/main/index.ts` | `workflowOf` and the `sessionWorkflow` IPC handler (local file or over SSH). |
| `cockpit/src/main/transcript-watch.ts` | Watches transcript folders for changes. |
| `cockpit/src/phone/menu.ts`, `ask.ts` | Reads a menu off the terminal screen (shared with the phone). |
| `cockpit/src/shared/ipc.ts` | IPC channel names and the types both sides use. |
| `cockpit/src/i18n/i18n.ts` | All UI text in ko/en/zh. |

Each of these has a `*.test.ts` beside it; read the tests first to see what the code promises.

### Planned: structured events from CLI hooks

Screen reading is the weakest link. The plan is to layer **structured events from the CLIs' own hooks** on top, starting
with permission cards for Claude Code (the CLI tells Lepons "I am asking permission for X" instead of Lepons inferring
it from pixels). Screen reading stays as the fallback for CLIs and versions without hooks, and for anything a hook does
not cover. This is a plan, not code that exists yet; if you want to work on it, open an issue first.

## Other things worth knowing

- **Desktop IPC.** The renderer cannot touch Node. It calls the typed `cockpit` object from `preload/index.ts`; each call
  is a channel in `shared/ipc.ts` with a handler in `main/`. Adding a feature that needs the OS means: channel name and
  type in `shared/ipc.ts`, bridge in `preload/index.ts`, handler in `main/`, caller in `renderer/`.
- **Phone.** `cockpit/src/phone/` serves a web page and an API for the phone; `mobile/` is the native app speaking the
  same contract through `relay/`. Types the two share are copied or imported from `cockpit/`, and the mobile tests check
  that the copies still match, so a change in a shared type can fail the phone's tests.
- **No framework.** Renderer files build DOM by hand (`document.createElement`) and CSS lives with the page. Redraw only
  what changed; several views skip a redraw when a re-read gives the same data.
- **CI.** `.github/workflows/checks.yml` runs typecheck and tests for `cockpit/` and `mobile/` on every PR.
