<p align="center"><img src="docs/images/logo.svg" alt="Maximus Core" width="420"></p>

<p align="center"><img src="docs/images/hero.png" alt="Maximus Core on a desktop and a phone" width="100%"></p>

<p align="center"><b>Your own dashboard, running on your own computer.</b><br>
Made by Paul (Maximus Dev) · <a href="https://github.com/pauliscoool">@pauliscoool</a></p>

## Install

You need a computer with internet. Everything else is installed for you. It takes a few minutes.

### Windows 10 or 11

1. Press the **Windows** key, type `powershell` and press **Enter**.
2. Paste this line and press **Enter**:

   ```powershell
   irm https://raw.githubusercontent.com/pauliscoool/maximus-core/main/install.ps1 | iex
   ```

3. Wait for the progress bar. Your browser opens by itself.
4. Type your name, email and a password. You are in.

**Or with the ZIP file:**

1. [Download the ZIP](https://github.com/pauliscoool/maximus-core/archive/refs/heads/main.zip).
2. **Extract it first:** open your **Downloads** folder, right-click `maximus-core-main.zip`, choose **Extract All**, then
   **Extract**. Setup does not work from inside the ZIP.
3. Move the extracted folder to where you want to keep it. Maximus Core runs from there.
4. Open the folder until you see **Install.cmd**, and double-click it.
5. Wait for the progress bar, then type your name, email and a password. You are in.

### Linux and macOS

1. Open the **Terminal** app.
2. Paste this line and press **Enter**:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/pauliscoool/maximus-core/main/install.sh | bash
   ```

3. On Linux it may ask for your computer's password to install a few standard tools.
4. Open the link it prints, type your name, email and a password. You are in.

**Or with the ZIP file:** [download it](https://github.com/pauliscoool/maximus-core/archive/refs/heads/main.zip), **extract it**
(double-click it on a Mac, right-click and **Extract** on Linux), and move the folder to where you want to keep it. Then type
`bash ` in the Terminal, drag **install.sh** from the folder into the window and press **Enter**.

Tested on Ubuntu, Linux Mint, Debian, Fedora, Arch, openSUSE and Alpine (on Alpine, run `apk add bash curl` first).

### Or let Claude do it

Open Claude Code on your computer and paste:

```text
Set up Maximus Core for me from https://github.com/pauliscoool/maximus-core
Clone it, read AGENTS.md first, and follow it.
```

It goes into the `maximus-core` folder in your home folder and starts by itself when you sign in to your computer.
To open it again later, go to `http://localhost:3000` (or the address the installer printed).
Something went wrong? Run the same line again: your account and settings are kept. On Linux and macOS it also gets the newest version.

## The first time you open it

You pick your look, then a one-minute tour points at the important buttons. See it again any time in **Dashboard Settings**, **Tour**.

<p align="center"><img src="docs/images/tour.webp" alt="Picking a theme and taking the guided tour" width="100%"></p>

## What you get

| | |
|---|---|
| ![Dashboard](docs/images/dashboard.png) **Dashboard** · CPU, memory, disk and network (press one to see which programs use it), and a live terminal | ![Terminal](docs/images/terminal.png) **Terminal** · real shells that keep running when you close the tab |
| ![Files](docs/images/files.png) **Files** · browse, upload, move and preview | ![File analytics](docs/images/file-analytics.png) **File analytics** · see what is using your disk |

Favorites at the top of the menu, and menus you can move, pin and reorder with a right-click.

**Projects**: write code in the browser. Start from one of 38 templates, a GitHub repository or a folder you already have, press Run and see
the app next to your code. Errors come with a fix where one is known, missing languages install with one press, and the files are ordinary
files on your computer that VS Code, Cursor and others can open. Only you, the owner, can open it.

**Optimize**, for computers with little memory: see what slows this one down, clean up safely (also on a schedule), see what came back,
choose which programs start with the computer, and run a speed test. **Startup Apps** shows everything that starts by itself, with logos:
drag the apps into order, leave a pause between them, switch them off, take them out or add your own.

**Server Desktop**: see and use the screen of your server from your phone or another computer, with mouse, keyboard, copy and
paste, and sound on Linux. A short guide checks the computer and sets up what it needs. Only you, the owner, can open it.
- **Linux:** [Selkies](https://github.com/selkies-project/selkies) (MPL-2.0), no password needed, no open port. Desktops with Wayland are new here (Beta).
- **Windows** (Beta): [TightVNC](https://www.tightvnc.com/) (GPL-2.0). Windows asks for permission once; it only answers the computer itself.
- **Mac** (Beta): the Screen Sharing that every Mac has. You switch it on yourself, and sign in with your account on the Mac.

The Linux and Windows programs come from their official place when you press Install, and Remove takes them off again. On Windows and Mac
[noVNC](https://github.com/novnc/noVNC) (MPL-2.0) draws the picture.

Also: AI chat, coding agents (Claude Code, Codex, Cursor, OpenCode), logs and network tools.

## Share it with people you trust

On the **Users** page you add family or friends in four short steps, and send them one message with everything they need.
Each person gets their own sign-in, profile picture, chats and memories, and only sees what you switch on: AI chat, files (looking or
changing, everything or only some folders), server details, starting and stopping things, or Terminal. You can end access by itself
after a day, a week or a month, pause someone, or remove them.

<p align="center"><img src="docs/images/users.png" alt="The Users page with three people" width="100%"></p>

Give Terminal only to people you trust completely: it is full control of your computer. Settings, updates and people stay with you.

## Make it yours

30 themes, 15 dark and 15 bright, in **Dashboard Settings**, **Appearance**. You can also change the accent color, background shade,
text size and corners, turn on high contrast, or follow your computer's light and dark setting.

<p align="center"><img src="docs/images/themes.webp" alt="The dashboard in six of the themes" width="100%"></p>

## In your language

English, Español, Filipino, Русский and Українська. Pick one on the first screen, or later in **Dashboard Settings**, **Appearance**.
The AI answers in that language too. The translations were made with AI: if a text reads oddly, open an issue.

## Updates

Your copy looks for updates every 2 hours (1 to 24, in **Dashboard Settings**), or when you press **Check for updates** on the
**Updates** page. When there is one, a banner stays on every page until you press **Update now**. It shows the progress,
restarts by itself and keeps your account, settings and data. If the new version doesn't start, the old one comes back.
Nothing installs until you press the button.

### Stuck on an old version? (Linux and macOS)

Copies from before version 1.9.2 can't update with the button. **Check for updates** then says "This copy has changes of its own,
so it can't be compared with GitHub", even if you never changed anything. Do this once, on the computer it runs on:

1. Open the **Terminal** app and run the same line you install with:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/pauliscoool/maximus-core/main/install.sh | bash
   ```

2. It finds your copy, puts the newest version in it and starts it again. Your account, settings, chats and files stay.
3. From then on **Update now** works again.

It should say "Updating Maximus Core in" and your folder. If it says "Downloading" instead, it didn't find your copy: press **Ctrl+C**
and tell it the folder by ending the line with `| MAXIMUS_DIR=/your/folder bash`.

## On your phone

<p align="center">
  <img src="docs/images/phone-dashboard.png" alt="Dashboard on a phone" width="260">
  <img src="docs/images/phone-files.png" alt="Files on a phone" width="260">
  <img src="docs/images/phone-terminal.png" alt="Terminal on a phone" width="260">
</p>

The bar at the bottom stays where it is, and the pages slide to the side you press.

Your phone connects through [Tailscale](https://tailscale.com), a free app that links your own devices privately. It works
at home and away. The setup screen walks you through it, and it is always in the **Server** menu, under **Tailscale**:

1. Press **Set it up for me** (Windows), or do the one step it shows (Linux, macOS), and sign in. The rest happens by itself.
   If Tailscale asks to allow https, press **Enable** once.
2. Pick your phone or other device there and scan the two codes: one for the Tailscale app, one for your dashboard.
4. Add it to your home screen: **⋮** then **Add to Home screen** (Android), or **Share** then **Add to Home Screen** (iPhone).

## AI Chat with any AI

Open **AI Chat**, press the model name at the top, then **AI connections and memory**.

- **On your own computer, free and private:** install [Ollama](https://ollama.com/download) or
  [LM Studio](https://lmstudio.ai) and it is found by itself. Get a model with `ollama pull qwen3:4b`.
- **Online:** your own key for OpenAI, Claude, Gemini, OpenRouter, Groq, Mistral, DeepSeek or Grok, or any address that
  speaks the OpenAI format.

It can search the web, read pages, remember facts you tell it to, look through old chats and check how the computer is doing.
It asks you before it runs a command. Web searches go to Exa without a key, or to your own Brave, Tavily or SearXNG.
Very small models make more mistakes; a bigger one answers better but needs more memory.

## Optional keys

Nothing is required. Add what you want to `.env`, then restart.

| Variable | What it turns on |
|---|---|
| `OPENAI_API_KEY`, `OPENAI_MODEL` | AI chat with OpenAI (you can also enter keys during setup or on the AI Chat page) |
| `FREELLM_BASE_URL`, `FREELLM_API_KEY` | AI chat through your own FreeLLMAPI server |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Gmail, Calendar and Tasks |
| `BIBLE_API_KEY`, `BIBLE_ID` | Daily verse ([scripture.api.bible](https://scripture.api.bible)) |
| `PORT` | Server port (3000 unless it was taken) |

For Google: create an OAuth client (Web application) at [console.cloud.google.com](https://console.cloud.google.com) with
redirect `http://localhost:3000/auth/google/callback`, then visit `/auth/google` once.

## Keep it private

This dashboard can run commands on your computer, so it is locked down and has no switch to open it up:

- It only listens on your own computer. Nothing on your Wi-Fi or the internet can connect to it.
- Your other devices, and people you share this computer with, get in through Tailscale, always over **https**. Plain http is sent to https.
- Tunnels, other proxies, port forwards and Tailscale Funnel (its public mode) are refused, and Funnel is switched off again
  if something turns it on for the dashboard.
- AI agents may not change this lock. If it is taken out, the dashboard stops.

Someone with full control of your computer can always change the code, so only run programs and agents you trust.
Your accounts, keys and files stay on your machine.

## License

Copyright (C) 2026 Maximus Dev

Maximus Core is open source under the [GNU Affero General Public License, version 3](LICENSE). You may use it, change it and
share it. If you share it, or let other people use your changed version over a network, you must offer them its complete
source code under the same license and keep the copyright notices.

The license is for the code. It gives no right to use the name "Maximus Core" or its logo for your own version: please give
that one its own name and logo. Parts made by others keep their own licenses.
