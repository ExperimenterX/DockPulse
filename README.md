# DockPulse

Single-binary, cross-platform (Windows-first, Linux/macOS compatible) local developer observability hub written in Go with an embedded React + TypeScript frontend.

## Prerequisites

Check your installed versions first:

```powershell
go version
node -v
npm -v
```

| Tool | Required Version | Notes |
| --- | --- | --- |
| **Go** | **1.23+** (recommended) | `go.mod` targets `go 1.23`. If you have Go `1.22.x`, Go will auto-download 1.23 on first build when `GOTOOLCHAIN=auto` (default) and internet access is available; otherwise upgrade via `winget upgrade GoLang.Go` or <https://go.dev/dl/>. |
| **Node.js** | **20.x** (`20.19+` / `20.20.0`) or **22+** | Required for building the embedded Vite 6 frontend (`web/`). |
| **npm** | **10+** | Ships with Node.js (`10.8.2` works cleanly). |

Optional at runtime:
- **Docker Desktop** (if stopped, DockPulse degrades gracefully and still tracks local processes & logs).
- **Chrome / Edge / Brave / Firefox** launched with `--remote-debugging-port` for browser tab monitoring.

## Build Single Binary

You do **not** need to run the frontend and backend separately. The build script downloads all npm and Go dependencies, builds `web/dist`, runs Go tests, and embeds the frontend into a single standalone executable (`dockpulse.exe` / `dockpulse`).

**Windows (PowerShell):**
```powershell
.\build.ps1
```

**Linux / macOS / Git Bash:**
```bash
make all
```

## Usage

**Start Web Dashboard:**
```powershell
.\dockpulse.exe
# Open http://localhost:8080
```

**Launch Interactive Terminal UI (--tui):**
```powershell
.\dockpulse.exe --tui
```

**Wrap a Local Process and Stream Logs:**
```powershell
.\dockpulse.exe run --name backend -- uvicorn main:app --reload
```

**Enable Browser Tab Memory Monitoring (Chrome profiles, Edge, Brave, Firefox):**
```powershell
chrome.exe --remote-debugging-port=9222 --user-data-dir="$env:LOCALAPPDATA\Google\Chrome\Work"
chrome.exe --remote-debugging-port=9223 --user-data-dir="$env:LOCALAPPDATA\Google\Chrome\Personal"
msedge.exe --remote-debugging-port=9224
brave.exe  --remote-debugging-port=9225
firefox.exe --remote-debugging-port=9226
```

## Dev Mode (Two Terminals)

```bash
# Terminal 1: Go daemon
go run ./cmd/dockpulse --port 8080

# Terminal 2: Vite SPA with /api and /ws proxy
cd web && npm install && npm run dev
```

## Tests

```bash
go test -race -v ./...
```
