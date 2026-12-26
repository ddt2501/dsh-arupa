![Arupa V3.1 — Pharos](docs/arupa-banner.svg)

# Arupa · 无相

[中文](README.md) · English · [Latest Release](https://github.com/ddt2501/dsh-arupa/releases/latest) · MIT · [GitHub](https://github.com/ddt2501/dsh-arupa) · [Gitee](https://gitee.com/hamapiface/dsh-arupa)

> "All phenomena are beyond verbalized nature." (*Yogācārabhūmi-śāstra*)  
> Replaces 3,000-word roleplay prompts with a **1024D latent manifold (0 VRAM)** and a **single-core, multi-host architecture** so one persona emerges from lived memory across DSH, AGY, and any MCP client.

---

## Install & Multi-Ecosystem Setup

> **Step-by-step guides (ZH)**: [Full Multi-Platform Install Guide](docs/INSTALL-GUIDE.md) · [User Manual (3D Observatory / Memory Vault / Diagnostics)](docs/USER-GUIDE.md) · [Upgrade Checklist](docs/UPDATE.md)

### 1. DSH Plugin (Desktop & Web)

Copy to your Agent (recommended):

> Please install https://github.com/ddt2501/dsh-arupa into my active DSH profile. Check for an existing `dsh-doubao-memory` or `dsh-arupa` install first: **if legacy `dsh-doubao-memory` is installed, ask me to uninstall/disable it first (never touch my `dataRoot` / persona directory or hand-authored files), then install `dsh-arupa` and point `dataRoot` back to the same persona directory (100% lossless inheritance)**; if `dsh-arupa` is installed, upgrade in place. Report the installed version and profile; I will restart DSH myself.

Or one-line CLI (`web` / `tui` profiles; requires Node >= 22.19.0 and pnpm on PATH):

```powershell
dsh plugin --profile web add github:ddt2501/dsh-arupa
```

### Getting the `arupa` CLI

The AGY / MCP / migration commands below can be invoked in three ways (requires Node >= 22.19.0):
1. **Direct from Release zip or clone**: `node <arupa-dir>/bin/arupa.mjs <command> ...`
2. **Global `arupa` on PATH**: run `npm link` inside the package directory, or `npm install -g <arupa-tarball>.tgz`
3. **From an existing DSH profile**: run `node <profile>/node_modules/dsh-arupa/bin/arupa.mjs <command> ...`

> Path note: PowerShell examples use `"$HOME/.arupa/..."` because PowerShell does not expand `~` for native executable arguments; the Arupa CLI also expands leading `~/` internally across platforms.

### 2. Native AGY Plugin (Desktop + CLI Sharing One External `dataRoot`)

```powershell
# Deploy to $HOME/.gemini/config/plugins/arupa/ (shared by AGY Desktop & CLI)
arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default"

# Optional: lossless clone from an existing DSH persona root (source untouched)
arupa migrate --from-dsh <dshDataRoot> --to "$HOME/.arupa/personas/default" --apply
```

### 3. Any MCP Host (Zero External Dependencies)

```powershell
# Stdio transport (honors ARUPA_TURN_ROLE / ARUPA_DISABLED fail-closed gate)
arupa mcp --stdio --data-root "$HOME/.arupa/personas/default"

# Streamable HTTP (2025-03-26) loopback-only (--token-file requires its parent directory to exist)
New-Item -ItemType Directory -Force "$HOME/.arupa" | Out-Null
arupa mcp --http --port 3847 --data-root "$HOME/.arupa/personas/default" --token-file "$HOME/.arupa/mcp.token"
```

### 4. Unified Cross-Agent UI (MCP App / Web Console), CLI Menu & JEPA Installer

```powershell
arupa                                         # Launch the 7-item interactive TTY menu (alias: arupa menu)
arupa ui --open                               # Open the loopback web console (same template as AGY MCP App)
arupa jepa-install --from <dir-or-archive>    # Zip-Slip pre-check + full-tree SHA-256 verified atomic JEPA install
```

> After reloading AGY Desktop, open **无相 · Arupa** directly from the left sidebar or the `+` side pane (`ui://arupa/dashboard.html`).

### 5. Zero-Loss V2 → V3 Migration & Update Check

```powershell
arupa migrate --data-root <path> --dry-run    # Read-only preview
arupa migrate --data-root <path> --apply      # Full backup + atomic WIKI/ switch
arupa migrate --data-root <path> --rollback <archiveName>
node RUNTIME/scripts/check-update.mjs --json  # Read-only update check
```

See [docs/UPDATE.md](docs/UPDATE.md) for the safe in-place upgrade checklist.

---

## Core Idea

![Arupa V3.1 Architecture Overview](docs/arupa-architecture.png)

| Dimension | Traditional Roleplay Prompts | Arupa V3.1 · Pharos |
|---|---|---|
| **Architecture** | Coupled to one host framework | **Single-package multi-entry (`.` / `./client` / `./core` / `./mcp` / `./agy` / `./ui`) + 6-port contracts** |
| **Static Prefix** | 2,500–4,000 chars per turn | **~130-char `IDENTITY/CORE.md` anchor (`-95.9%`), byte-stable KV Cache** |
| **White-Box Layout** | Sprawling folders | **1-core / 3-domain `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` + SQLite v4 + zero-loss migrate** |
| **Latent & Lens** | Prose mood rewriting | **1024D Predict–Update manifold + 5-day geometric sedimentation + observer-effect lens (0 VRAM)** |
| **Tail Enhancement** | Bloated summaries | **Study II `K_110 (C1 + C2b)` subtractive optimum: objective clues + `Q→A` self-demos** |
| **Pragmatic Encoder** | Heavy external GPU stack | **Optional `PragmaticEncoderPort` (JEPA INT8 6.76ms sidecar), fail-soft `M3` fallback** |
| **Security Boundary** | Opaque scoring / unrestricted access | **Cross-process writer lock + `ARUPA_TURN_ROLE` fail-closed + loopback Bearer MCP** |

Full architecture, migration guide & rollback notes → [`docs/ARUPA-2.0-GUIDE.md`](docs/ARUPA-2.0-GUIDE.md) (ZH)

---

## Documentation

- **Documentation Index**: [docs/INDEX.md](docs/INDEX.md) (ZH)
- **V3.1 Install & User Guides (ZH)**: [Install Guide](docs/INSTALL-GUIDE.md) · [User Guide (Pharos)](docs/USER-GUIDE.md) · [Canonical UI Spec](docs/SPEC-CANONICAL-UI.md)
- **Philosophy (Palimpsest / *sous rature*)**: [PHILOSOPHY.en.md](PHILOSOPHY.en.md) ([中文](PHILOSOPHY.md))
- **V3.1 Architecture & Technical Guide (Pharos, ZH)**: [docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md)
- **V3.0 Empirical Monograph & Architecture (ZH)**: [Empirical Foundations](docs/RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md) · [Paper I (Calibrated)](docs/RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md) · [Architecture Spec](docs/PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [Preliminary Research](docs/RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [Philosophy & Math Deep Dive](docs/RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md)
- **Chronicle & Experiment Ledger (ZH)**: [Chronicle](docs/CHRONICLE.md) · [Experiments & Negative Results](docs/EXPERIMENTS-LEDGER.md)
- **Prior Research Report**: [V2.3 Pulsar Report](docs/RESEARCH-V2.3-PULSAR.md)
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Deep Dives**: [Install Isolation](docs/INSTALL-ISOLATION.md) · [Upgrade Guide](docs/UPDATE.md)
