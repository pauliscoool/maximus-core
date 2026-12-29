#!/usr/bin/env bash
# Maximus Core installer for Linux and macOS. Safe to run again: your settings and data are kept.
#   curl -fsSL https://raw.githubusercontent.com/pauliscoool/maximus-core/main/install.sh | bash
set -euo pipefail

# Run straight from the web: download Maximus Core, or bring the copy that is already here up to date, then run the
# installer inside it. This is also the way out for a copy that can't use Update now, so it must not need anything from it.
REPO=https://github.com/pauliscoool/maximus-core
stop() { printf '\nSetup stopped: %s\n' "$1" >&2; exit 1; }

# Where an earlier setup put it, so a copy in another folder is updated instead of a second one being made.
earlier_copy() {
  local dir
  dir="$(sed -n 's/^WorkingDirectory=//p' "$HOME/.config/systemd/user/maximus-core.service" 2>/dev/null)" ||
    dir="$(sed -n 's:.*<key>WorkingDirectory</key><string>\(.*\)</string>.*:\1:p' "$HOME/Library/LaunchAgents/dev.maximus.core.plist" 2>/dev/null)" || true
  [[ -f "$dir/scripts/write-env.mjs" ]] && echo "$dir" || echo "$HOME/maximus-core"
}

# A git clone moves with git. Changes and commits of the owner's own are never thrown away.
update_clone() {
  command -v git >/dev/null 2>&1 || stop "$1 was made with git, so please install git and run this again."
  local changed
  changed="$(git -C "$1" status --porcelain --untracked-files=no)"
  [[ -z "$changed" ]] || stop "these files in $1 were changed by hand. Commit or undo that, then run this again:
$changed"
  git -C "$1" fetch --quiet "$REPO" main || stop "could not reach GitHub. Try again later."
  if git -C "$1" merge-base --is-ancestor HEAD FETCH_HEAD; then
    git -C "$1" merge --ff-only --quiet FETCH_HEAD
  elif git -C "$1" merge-base HEAD FETCH_HEAD >/dev/null; then
    stop "$1 has commits of its own. Merge the main branch by hand, then run ./install.sh there."
  else
    # Nothing in common with GitHub any more: keep the old version on a branch and move over.
    local kept
    kept="before-update-$(date +%Y%m%d-%H%M%S)"
    git -C "$1" branch "$kept"
    git -C "$1" reset --quiet --keep FETCH_HEAD || stop "could not put the new version in $1. Nothing was changed."
    echo "   The old version is kept on the git branch $kept"
  fi
}

here="$(cd "$(dirname "${BASH_SOURCE[0]:-/}")" && pwd)"
if [[ ! -f "$here/scripts/write-env.mjs" ]]; then
  dir="${MAXIMUS_DIR:-$(earlier_copy)}"
  if [[ -e "$dir/.git" && -f "$dir/scripts/write-env.mjs" ]]; then
    echo "Updating Maximus Core in $dir"
    update_clone "$dir"
  else
    if [[ -f "$dir/scripts/write-env.mjs" ]]; then
      echo "Updating Maximus Core in $dir"
    elif [[ -n "$(ls -A "$dir" 2>/dev/null)" ]]; then
      echo "Setup stopped: $dir already has other files in it. Move them, or choose a folder with MAXIMUS_DIR=/some/folder" >&2
      exit 1
    else
      echo "Downloading Maximus Core into $dir"
    fi
    # The whole download first: a broken connection must not leave half of a new version over the old one.
    archive="$(mktemp)"
    curl -fsSL "$REPO/archive/refs/heads/main.tar.gz" -o "$archive" && tar -tzf "$archive" >/dev/null || stop "the download failed. Try again later."
    mkdir -p "$dir"
    # Settings, accounts and data are not in the download, so they stay as they are.
    tar -xzf "$archive" -C "$dir" --strip-components=1
    rm -f "$archive"
  fi
  exec bash "$dir/install.sh"
fi
cd "$here"
APP="$PWD"
LOG="$APP/install.log"
NODE_LINE=22
TOTAL=5
STEP=0
: > "$LOG"

step() {
  STEP=$((STEP + 1))
  local filled=$((STEP * 20 / TOTAL))
  printf '\n[%s%s] %3d%%  %s\n' \
    "$(printf '%*s' "$filled" '' | tr ' ' '#')" \
    "$(printf '%*s' $((20 - filled)) '' | tr ' ' '.')" \
    $((STEP * 100 / TOTAL)) "$1"
}

die() {
  printf '\nSetup stopped: %s\nDetails: %s\n' "$1" "$LOG" >&2
  exit 1
}

# Run a slow command with a spinner, keeping its output in the log.
spin() {
  "$@" >>"$LOG" 2>&1 &
  local pid=$! frames='|/-\' i=0
  if [[ -t 1 ]]; then
    while kill -0 "$pid" 2>/dev/null; do
      printf '\r   %s working… %ds ' "${frames:i++%4:1}" "$SECONDS"
      sleep 0.2
    done
    printf '\r%*s\r' 40 ''
  fi
  wait "$pid" || { tail -n 20 "$LOG" >&2; die "a command failed: $*"; }
}

node_ok() {
  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 &&
    [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]]
}

# Installs the missing tools with the package manager of this Linux.
install_tools() {
  local cmd
  if command -v apt-get >/dev/null; then cmd="apt-get update && apt-get install -y curl tar gzip gawk make g++ python3"
  elif command -v dnf >/dev/null; then cmd="dnf install -y curl tar gzip gawk make gcc-c++ python3"
  elif command -v yum >/dev/null; then cmd="yum install -y curl tar gzip gawk make gcc-c++ python3"
  elif command -v pacman >/dev/null; then cmd="pacman -Syu --needed --noconfirm curl tar gzip gawk make gcc python"
  elif command -v zypper >/dev/null; then cmd="zypper --non-interactive install curl tar gzip gawk make gcc-c++ python3"
  elif command -v apk >/dev/null; then cmd="apk add curl tar gzip gawk make g++ python3 linux-headers nodejs npm"
  elif command -v xbps-install >/dev/null; then cmd="xbps-install -Sy curl tar gzip gawk make gcc python3"
  else die "please install these with your package manager, then run ./install.sh again: ${missing[*]}"; fi
  echo "   Missing: ${missing[*]}. Installing with your package manager."
  if [[ "$(id -u)" != 0 ]]; then
    cmd="sudo sh -c '$cmd'"
    # Without a terminal to type a password in, sudo can only fail.
    command -v sudo >/dev/null && { sudo -n true 2>/dev/null || { : </dev/tty; } 2>/dev/null; } ||
      die "missing tools (${missing[*]}). Run:  $cmd   then run ./install.sh again"
    sudo -n true 2>/dev/null || sudo -v || die "could not get permission to install: ${missing[*]}"
  fi
  spin bash -c "$cmd"
}

fetch_node() {
  local os arch base sums file
  case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) die "this installer is for Linux and macOS. On Windows run install.ps1" ;; esac
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "unsupported processor: $(uname -m). Install Node.js 20 or newer, then run this again" ;; esac
  base="https://nodejs.org/dist/latest-v$NODE_LINE.x"
  sums="$(curl -fsSL "$base/SHASUMS256.txt")" || die "could not reach nodejs.org"
  file="$(awk -v s="-$os-$arch.tar.gz" 'index($2, s) {print $2; exit}' <<<"$sums")"
  [[ -n "$file" ]] || die "no Node.js download for $os-$arch"
  mkdir -p runtime
  spin curl -fSL -o "runtime/$file" "$base/$file"
  local want got
  want="$(awk -v f="$file" '$2 == f {print $1}' <<<"$sums")"
  got="$( (command -v sha256sum >/dev/null && sha256sum "runtime/$file" || shasum -a 256 "runtime/$file") | awk '{print $1}')"
  [[ "$want" == "$got" ]] || die "the Node.js download is damaged (checksum mismatch)"
  mkdir -p runtime/node
  tar -xzf "runtime/$file" -C runtime/node --strip-components=1
  rm -f "runtime/$file"
}

printf '\n  Maximus Core setup\n  A Maximus Dev product\n'

step "Checking your computer"
if [[ "$(uname -s)" == Linux ]]; then
  # The terminal feature is compiled on Linux, so it needs a few standard tools.
  missing=()
  for tool in curl tar gzip awk make g++ python3; do command -v "$tool" >/dev/null 2>&1 || missing+=("$tool"); done
  # nodejs.org has no build for Alpine's C library, so Node.js comes from Alpine itself.
  [[ -f /etc/alpine-release ]] && ! node_ok && missing+=(nodejs npm)
  ((${#missing[@]} == 0)) || install_tools
else
  command -v curl >/dev/null 2>&1 || die "please install curl, then run ./install.sh again"
fi

step "Getting Node.js"
[[ -x runtime/node/bin/node ]] && PATH="$APP/runtime/node/bin:$PATH"
if node_ok; then
  echo "   Using Node.js $(node -v)"
else
  fetch_node
  PATH="$APP/runtime/node/bin:$PATH"
  node_ok || die "Node.js did not install correctly"
  echo "   Downloaded Node.js $(node -v) into this folder"
fi
NODE="$(command -v node)"

step "Installing packages (the longest step)"
node scripts/install-packages.mjs || { tail -n 20 "$LOG" >&2; die "npm could not install the packages"; }
# node-pty ships its macOS helper without the execute bit; without this no terminal opens on a Mac.
chmod +x node_modules/node-pty/prebuilds/darwin-*/spawn-helper

step "Writing your settings"
node scripts/write-env.mjs >>"$LOG" 2>&1 || die "could not write the settings file"
chmod 600 .env
PORT="$(sed -n 's/^PORT=//p' .env | tail -n 1)"

step "Starting Maximus Core"
started=""
if [[ "${MAXIMUS_NO_SERVICE:-}" != 1 && "$(uname -s)" == Linux ]] && systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/maximus-core.service" <<EOF
[Unit]
Description=Maximus Core dashboard

[Service]
WorkingDirectory=$APP
ExecStart="$NODE" server/index.js
Environment="PATH=$PATH"
Restart=on-failure

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable maximus-core.service >>"$LOG" 2>&1
  systemctl --user restart maximus-core.service
  started="It starts by itself when you sign in. Stop: systemctl --user stop maximus-core"
elif [[ "${MAXIMUS_NO_SERVICE:-}" != 1 && "$(uname -s)" == Darwin ]]; then
  plist="$HOME/Library/LaunchAgents/dev.maximus.core.plist"
  mkdir -p "$(dirname "$plist")"
  cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>dev.maximus.core</string>
  <key>WorkingDirectory</key><string>$APP</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>server/index.js</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$APP/server.log</string>
  <key>StandardErrorPath</key><string>$APP/server.log</string>
</dict></plist>
EOF
  launchctl unload "$plist" >/dev/null 2>&1 || true
  launchctl load "$plist"
  started="It starts by itself when you sign in. Stop: launchctl unload $plist"
else
  [[ -f server.pid ]] && kill "$(cat server.pid)" 2>/dev/null || true
  nohup "$NODE" server/index.js >server.log 2>&1 &
  echo $! > server.pid
  started="Running in the background. Stop: kill \$(cat server.pid)"
fi

for _ in $(seq 1 60); do
  curl -fsS "http://localhost:$PORT/api/auth/bootstrap" >/dev/null 2>&1 && break
  sleep 1
done
state="$(curl -fsS "http://localhost:$PORT/api/auth/bootstrap" 2>/dev/null)" ||
  die "the server did not start. Check server.log or: journalctl --user -u maximus-core"

url="http://localhost:$PORT/"
if [[ "$state" == *'"hasUsers":false'* ]]; then
  for _ in $(seq 1 10); do [[ -s setup-code.txt ]] && break; sleep 1; done
  url="http://localhost:$PORT/setup?code=$(cat setup-code.txt)"
fi

printf '\n  Done! Open this to continue:\n\n      %s\n\n  %s\n\n' "$url" "$started"
if [[ "${MAXIMUS_NO_BROWSER:-}" != 1 ]]; then
  if command -v xdg-open >/dev/null && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then xdg-open "$url" >/dev/null 2>&1 || true
  elif [[ "$(uname -s)" == Darwin ]]; then open "$url" || true
  fi
fi
