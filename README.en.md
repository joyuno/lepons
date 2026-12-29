<p align="center">
  <img src="icon.png" width="128" height="128" alt="Lepons">
</p>

<h1 align="center">Lepons</h1>

<p align="center"><a href="README.md">한국어</a> · <b>English</b> · <a href="README.zh-CN.md">中文</a></p>

<p align="center"><b>One screen for the AI agents on all your PCs</b></p>

<p align="center">Split the screen for AI sessions, terminals, files, Git and a browser, and share code between computers. Manage remote PCs and several AI accounts in one place, split work among a team of bots, and check and answer sessions from your phone when away.</p>

<!-- SCREENSHOT: hero
     File: added later by the screenshot job (e.g. screenshots/hero.png)
     Shows: the main window with sessions from several machines in panes and tabs
     alt: "Lepons main window: machines and folders on the left, AI sessions from several machines in panes and tabs on the right" -->

## Download

**[Get the latest version](https://github.com/joyuno/lepons/releases/latest)** · Website: [lepons.app](https://lepons.app/en/)

| Device | Where |
|---|---|
| Windows 10/11 | the `.exe` installer on the [latest release](https://github.com/joyuno/lepons/releases/latest) |
| macOS (Apple Silicon, M1 or later) | the `.dmg` on the [latest release](https://github.com/joyuno/lepons/releases/latest) |
| Ubuntu 24.04, Debian 12 or later (x64, beta) | the `.deb` on the [latest release](https://github.com/joyuno/lepons/releases/latest) |
| iPhone | Get it on the [App Store](https://apps.apple.com/app/id6829282468). |
| Android | Get it on [Google Play](https://play.google.com/store/apps/details?id=app.lepons.mobile). |

### Install

- **Windows**: run the `.exe`. The installer can be shown in Korean, English or Chinese. If "Windows protected your PC" appears, choose **More info → Run anyway**; the app has no code-signing certificate, which is what triggers the warning. If your browser blocks the download, choose **Keep**.
- **macOS**: open the `.dmg` and drag Lepons into Applications. From 1.10.9 on, new versions install from the in-app update and folder permissions stay. The app is signed and notarized by Apple, so it opens without a warning. From 1.9.6 the in-app update opens the new `.dmg`; drag the new app over the old one and its folder permissions stay.
- **Ubuntu and Debian (beta)**: in the folder you downloaded to, run `sudo apt install ./Lepons-*-amd64.deb`. When a new version is out, the app tells you; get it from the download page and install it the same way.

## What it does

### 1. Sharing map — share code with AI on another computer

Drag a folder onto another computer in the sharing map. Its AI can read and search the files it needs, without copying code or moving it through Git.

It was made for working on a closed company network, for files you'd rather not put on GitHub, for anyone tired of committing, pushing and pulling every time, and for people still new to Git. Moving code with Git brings the files but not the conversation, so the AI on the other computer has to read the same files again from scratch. With Lepons that AI reads only the files it needs, where they are, which saves both the round trip and tokens.

The receiving AI cannot edit those files directly, but can delegate work to an AI on the computer that owns the folder. Delegated work runs without permission prompts, so share only between computers you trust. Values resembling keys or tokens are masked before being sent.

The receiving AI also reads the Claude and Codex conversations held in that folder, masked the same way. The sharing map fills the window, and its lines can be dragged into shape and stay there.

### 2. Every machine's AI agents in one window

- Click a folder and choose **Claude Code, Codex, Grok, Antigravity, Cursor, OpenCode** or a terminal, and it opens in that folder, whether on this PC or on a VM or server you reach over SSH.
- **Carry on a Claude conversation from a terminal**: a conversation you started by running `claude` in a terminal moves to a Claude Code tab in Lepons, where you can carry on. From a terminal inside Lepons it moves right away; from any other terminal window it moves when you start Lepons. It stays where it is while Claude is answering, or if you have several Claudes open in the same folder. To turn this off, switch off **Also bring Claude opened in a terminal into Lepons** in **⚙ Settings**.
- **Close and reopen**: when you open Lepons again, you can restore your last layout. On Windows, a Claude conversation you had in a terminal tab carries on in the Claude Code tab too. Ending an AI with `/exit` or `/quit` closes its session.
- **Local LLMs and API-key models**: run a model on your own server (Ollama, LM Studio, vLLM) or behind an OpenRouter, OpenAI, Anthropic, Google Gemini, DeepSeek or Groq API key in OpenCode. Pick it under **My LLM** when you open a session; API keys stay encrypted on this PC only under **⚙ Settings → My API keys**, and your authenticator code shows the originals.
- Pick a shape across and down in **Pane layout** in the title bar to split the screen evenly into up to twelve panes (six per row at most). Each new session grows the layout one step. A pane gathers one project's (one machine and folder's) AI sessions, terminals and files as tabs; drag a tab to a pane's edge to split off a new pane.
- **Chat UI (beta)**: turn it on in **⚙ Settings → Display** and Claude Code and Codex sessions show as message bubbles instead of a terminal, with code and tables laid out to read. Attach files and switch models right there. In a Claude session, type `/config` or `/permissions` to change the permission mode, auto-compact, answer language and permission rules in a Lepons window; `/agents`, `/hooks` and `/status` show subagents, hooks, the account and usage limits.
- Markdown, code, images, PDF and HTML open in a pane, and files on remote machines can be edited in place and saved with **Ctrl+S** (**⌘+S** on macOS).
- **Git tab**: press **Git** at the top of a pane to see that folder's branches, worktrees and changed files on one screen. Check the changed lines, then commit, push and pull there. **AI draft** has the AI on that PC write the commit message, in the app's language. Secret files such as `.env` or key files start out left out of the commit. Without git you get **Install git**, and when GitHub wants you signed in, **Log in to GitHub**.
- **Browser in a pane**: the 🌐 at the top of a pane opens a web tab. Ctrl+click a `localhost` address in the terminal and it opens in the pane; a dev server started on a remote PC opens at the same address. Sign-ins are kept separately for each PC. **Screenshot** or **Pick an element** puts what you see into the message box of the AI in the same folder.
- **Let the AI use the browser**: AIs connected to Lepons can open, read, click and type in the pane's browser. Each session is asked the first time, and while the AI works, an **AI is using this tab** bar and a Stop button show. Click the tab yourself and the AI stops. On Windows, turn on **⚙ Settings → AI accounts → Desktop control** and the AI can pick one app window to see, click and type in (Cua Driver, MIT). One session at a time, and apps open only from the installed list.
- Nothing is installed on remote machines; SSH is enough. Remote sessions run inside tmux, so closing the laptop or losing the network does not stop the agent, and reopening puts you back on the same screen.

### 3. Workflow map

<!-- SCREENSHOT: workflow-map
     File: added later by the screenshot job (e.g. screenshots/workflow-map.png)
     Shows: machine hubs branching into folders, sessions and subagents, with summaries under each item
     alt: "Workflow map: a hub per machine branching into folders, sessions and subagents, each session showing what it is doing now and its goal" -->

See what each session set out to do, how far it got, what it is doing now and whether it is waiting for you, without reading its record. Open it with **Workflow** at the bottom left or **Ctrl+Shift+M** (**⌘⇧M** on macOS).

- **A hub per machine.** This PC and every remote PC or VM has its own hub, branching into folders → sessions → subagents. The ring around a hub shows its connection state.
- **Summaries that are always there.** The summary under each item shows without hovering. Click a session for a summary card on the right (**Goal · Progress · Now · Result**), with its steps below.
- **Needs you N.** When sessions are waiting for an answer, **Needs you N** appears in the top bar. Click it to see the next waiting session on the map, then **Go to its pane** to answer there. The map itself is watch-only.
- **Focus mode.** Double-click a hub or folder to see just that branch; Esc goes back.
- **Follow.** When on, the map moves to a session that starts working or waits for you. Touching the map pauses it for 30 seconds.
- **Motion only where it means something.** Running handoffs between machines and shares flow as dashed lines, faint dots flow into working sessions, and waiting sessions blink their outline. Everything else stays still.

### 4. Bots

A bot is an AI with a name, an @name, a picture, a role and a memory. Each bot has its own chat and works in a folder on this PC or a remote one (remote needs tmux). Press **Bots** at the top left to open the **Control room**.

- **Control room and the leader.** A leader bot is there from the start. Write a task in the Control room and the leader hands it out to the right bots; when one finishes, the next picks up. Add an @name and only that bot answers. Bots also ask each other and hand work on.
- **Making bots.** In **+ New bot**, choose **With the helper** (the Bot maker asks a few questions and proposes bots, each approved one by one), **8 templates**, **Blank bot** or **From a file**. Saying "run the tests every morning at 9" in a session also brings up a window offering to make a bot.
- **AI and account.** Each bot has its own Claude Code, Codex or OpenCode and account, and can run on a model from **My LLMs** or **My API keys**. Such a bot needs a Claude or Codex sign-in on its PC to run.
- **Schedules.** Press **Schedules** at the top left. Under today's timeline, bot schedules, folder AI schedules and PC schedules sit in one list. **Run now** starts one at once and **Pause** stops it. Bot schedules run while Lepons is open; a missed turn is offered when you open it.
- **Memory.** When a bot finishes a job, it writes what it learned to its **Memory**, split into **Recent** and **To keep**. You can edit, forget or add lines yourself.
- **For you.** A bot's question cards (with a ★ recommended answer), missed or failed runs and **Look-around suggestions** gather here. Your phone is notified when a bot is done or a run waits for approval.
- **Permissions.** In a chat a bot asks with a card before it edits files or runs commands (**Ask first**). When a Claude bot works on a schedule set to **Go ahead**, commands that are hard to undo, such as deleting files or a force push, are blocked. Set this per bot in its settings.
- **Sharing.** **Export to a file** in a bot's settings sends the bot as a file; the other side adds it with **From a file** in **+ New bot**. Memory goes along only if you choose, and the received bot's schedules arrive paused.
- A bot uses the browser or the desktop only when **Allow using the browser** or **Allow controlling the desktop** is on in its settings. Both are off by default.

### 5. Carry on with another AI or account

Add several accounts for one AI and set their order. When one hits its usage limit, Lepons asks whether to carry on with the next; turn on automatic switching and it moves on by itself. The limit notice also has **Another account…**, which lets you pick any account you added and carry on the same conversation. If you switch accounts yourself with `/login` inside a session, the tab name and usage follow that account. Manage them in **⚙ Settings → AI accounts**.

- **Adding**: Claude Code, Codex and Grok accounts by signing in as usual, Cursor ones with an API key. Claude also takes long-lived tokens (`claude setup-token`). History and settings are shared between accounts.
- **Usage**: the 5-hour and 7-day limits show as a battery, for each Claude account and for the Codex account in use. A long-lived token warns you before it expires.
- **Carry on with another AI**: hand work stopped at a limit to another AI. The requests so far, the progress and the files changed go into `.lepons/handoff.md` in the folder, and the new AI reads it first.
- **Installs and sign-ins**: the same page shows each machine's AI installs and sign-ins. Install missing AIs and OpenCode here, and sign in on remote machines without a terminal.

Add only your own accounts. Using someone else's account or token may break the AI company's terms.

### 6. Phone app

<!-- SCREENSHOT: phone
     File: added later by the screenshot job (e.g. screenshots/phone.png)
     Shows: the phone app's home (usage, session states) and a session's conversation
     alt: "Lepons phone app: home shows running and waiting sessions and usage limits; the session screen shows the conversation and lets you answer" -->

**Every agent on every PC you own, in one hand.** Step away and the work keeps going. The **Lepons** app for iPhone and Android lets you manage the AI agents on your PCs and servers from one screen.

- **Several PCs.** Pair each PC that runs Lepons once with its QR code, then tap the PC name at the top of Home to switch. Each PC keeps its own sign-in, notifications come from every paired PC, and tapping one takes you to that PC.

- **Home at a glance.** See right away how many tasks are working, waiting for you or done; the ones that need an answer come first. Each AI's remaining usage and the last 7 days are here too.
- **Session management.** Open and close sessions on each PC, and reconnect any that dropped. Work split into worktrees stays folded under its project until you tap to unfold it.
- **Chat.** Pick up the conversation you started on the PC. Tap a choice or question card the AI offers, type your own reply, or attach a photo or file.
- **Notifications.** You are notified when an AI puts up a choice or stops on an error or a usage limit. Several at once become one, and nothing is sent while you are looking at the phone app. A notification carries the folder, AI and PC names and one fixed line.
- **Bots.** The Bots tab opens on one chat with all your bots. Write a task and the leader bot hands it out to the right bots; add an @name and only that bot answers. Tap a bot in the **Bot list** to open its chat and see its role, memory and schedules. **Run now** starts a schedule at once, and a bot can be paused and resumed. A bot's questions and requests to make a bot gather in **For you**. Start a new bot from a template, with the helper, or blank.
- **Workflow.** See on a map how your PCs, servers, folders and AI tasks connect. Tap a task for a short summary of its goal, progress and what it is doing now.
- **Terminal and files.** Open your PC's terminal on your phone and run commands. Browse project folders with support for attaching and viewing images, readable code, and HTML.
- **Secure connection.** Scan a QR code once to connect. Everything is end-to-end encrypted on its way through the relay (`relay.lepons.app`), which cannot read it, and signing in takes a password plus an authenticator code.
- **Demo.** Tap **Try the demo** on the first screen to look around without a PC.
- **Updates.** **App version** in Settings goes straight to the store's update page.

### 7. Also

- **One-click tmux**: a remote machine without tmux shows **Install tmux**; click it and Lepons installs it in the background. If sudo needs a password, Lepons asks once in its own dialog and does not keep it.
- **Setup without a terminal**: the app is built Korean-first, with English and Chinese too. Installing and signing in to the AIs, connecting remote PCs and pairing your phone all go through buttons and guides, so even non-developers finish the basic setup with hardly a terminal window.
- **Usage**: **⚙ Settings → Usage** shows the last 7 days recorded on this PC and on remote PCs connected over SSH, by project and model. A remote PC's projects carry its name; only the numbers are read, never the conversations.
- **Drag out**: drag a file or folder from the side panel onto the desktop, Explorer, Finder or any app that takes files. A remote PC's file is fetched first.
- **Pet**: a duck on the desktop (produck) shows which session is waiting for you; click it to open that session.

## Getting started

On the first launch a short guide walks through the main buttons. To see it again, use **⚙ Settings → Tutorial** (Settings is Ctrl+, / ⌘+,).

1. **Add a machine**: at the bottom left, **＋ Add machine** offers **＋ Folder on this computer** and **＋ Remote machine** (`<user>@<IP or host name>`, e.g. `ubuntu@10.0.0.5`). The first time, **Import** is handy: it brings in remote SSH folders from editors such as VS Code, Cursor and Windsurf, Cursor's recent folders, the servers in `~/.ssh/config`, and the folders Claude Code and Codex have worked in.
2. **First connection**: if the remote machine does not have Lepons's key yet, it asks for the password once and adds the key to `~/.ssh/authorized_keys` for you. From then on it connects with the key, and the password is not saved. If the server still refuses the key, Lepons finds the cause over the same connection and fixes it; anything that needs admin rights shows you the command first. When it can't connect, it tells you why: a wrong password, a server that takes keys only, a network problem, or an extra sign-in step. It never sends your password to a server that asks for two-factor sign-in.
3. **Open a session**: click a folder and pick an agent. **Continue the last conversation** is on by default, and for Claude Code and Codex **Pick a past conversation…** lets you continue an older one. **Run without permission checks** is off by default; turn it on only in folders you trust.
4. **Connect the phone**: install the Lepons app on the phone. On the PC, open the phone icon → **Phone setup guide**, set a phone sign-in password and an authenticator app (Google Authenticator or similar), and turn on **Allow phone access**. Scan the QR in **⚙ Settings → Phone app → Connect phone app** within two minutes, and if the digits match press **Yes, same** on the PC. Then sign in on the phone with the password and the authenticator code.

### Requirements

- **This PC**: Windows 10/11, macOS (Apple Silicon), or Ubuntu and Debian (beta)
- **Remote machines**: SSH access (password or key); tmux recommended
- **AI agents**: the agents you use, installed and signed in. If one is missing, Lepons offers to install it and types the official installer into that machine's terminal.
- **Phone (optional)**: the Lepons app. It does not have to be on the same network as the PC. When the PC wakes or its network comes back, it reconnects to the phone at once. One phone connects to a PC, and one phone can keep several PCs paired.

## What Lepons connects to

- The machines you add: over SSH only.
- The relay (`relay.lepons.app`): only when you connect the phone app. Content is end-to-end encrypted; the relay cannot read it.
- Phone notifications: when turned on, sent through the Expo push service to Apple and Google push. They carry the folder, AI and PC names and one fixed line.
- GitHub: to check for and download new versions, and to download Cua Driver when you turn on desktop control.
- Claude (Haiku model): only when you press **Translate** in a workflow step list, using Claude Code on this PC.
- Lepons sends nothing else itself. Each agent connects to its own service.

## FAQ

**What do I need to install on a remote machine?**
Not Lepons. SSH is enough, and tmux is recommended so work survives a dropped connection. The AI agents you use need to be on that machine.

**Can a Windows PC be a remote machine?**
Yes. Windows has its SSH server off, so in that PC's Lepons turn on the **Allow other PCs to connect** switch under **⚙ Settings → Remote PCs**. It turns on the OpenSSH server and opens the firewall only to SSH from the same network (LAN), on Private and Domain networks. It stays closed on Public networks such as a café's. Under the switch you see the current firewall and SSH state, and how to set it up yourself. On a work PC, ask your IT team first.

**How do updates work?**
Lepons checks for a new version when it starts and tells you. **Update now** downloads and installs it inside the app. For macOS releases that cannot update in place, and on Ubuntu and Debian, it opens the download page. Your machines and settings stay.

**How long does a phone sign-in last?**
Ten hours. The phone cannot reach a PC that is asleep, so turn off sleep in the PC's power settings.

**Is it free?**
Yes. Lepons is an open-source project under the MIT License, and its source code is in this repository.

## Build from source / Contributing

**Build from source** — with Node.js 22 or newer: `cd cockpit && npm install && npm start`. Full steps and how to run the tests are in [CONTRIBUTING.md](CONTRIBUTING.md).

**Contributing** — pull requests for bug fixes and UI improvements are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the rules and how a PR flows, and [ARCHITECTURE.md](ARCHITECTURE.md) for how the code is organized (the chat view in particular).

## Support

- Privacy policy: https://lepons.app/privacy
- Terms of use: https://lepons.app/terms
- Support: https://lepons.app/support
- Questions and feedback: write to [joy981017@gmail.com](mailto:joy981017@gmail.com) about anything, big or small.
- Problems or ideas: [Issues](https://github.com/joyuno/lepons/issues)
