![Arupa V4.0 — Event Horizon](docs/arupa-banner.svg)

# Arupa · 无相

[中文](README.md) · English · [Latest Release](https://github.com/ddt2501/dsh-arupa/releases/latest) · Code: MIT / Papers: CC BY 4.0 · [GitHub](https://github.com/ddt2501/dsh-arupa) · [Gitee](https://gitee.com/hamapiface/dsh-arupa)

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

![Arupa V4.0 Architecture Overview](docs/arupa-architecture.png)

| Dimension | Traditional Roleplay Prompts | Arupa V4.0 · Event Horizon |
|---|---|---|
| **Architecture** | Coupled to one host framework | **Single-package multi-entry (`.` / `./client` / `./core` / `./mcp` / `./agy` / `./ui`) + Android Cosmic Chatbox** |
| **Static Prefix** | 2,500–4,000 chars per turn | **Byte-identical KV-cache prefix (any persona length), core anchor in `IDENTITY/CORE.md`** |
| **White-Box Layout** | Sprawling folders | **1-core / 3-domain `WIKI/{01-SELF,02-BOND,03-INSIGHTS}` + SQLite v4 (Float16 pre-encoded `z_sem`)** |
| **3-Head Isolation** | Mood leaks into facts | **JEPA-v2.1 physical split: `384D z_sem` fact-only · `64D z_style` anti-sycophancy · `32D z_pred` gate (`<5.9ms` CPU)** |
| **Latent & Cosmos** | Prose mood rewriting | **1024D manifold + 5-day geometric sedimentation + unified pure-latent black-hole cosmos (0 fake stars)** |
| **Hybrid C2 Tail** | Bloated summaries / preachy tips | **Study III Hybrid C2: evergreen `Auto-Adj v2` voice register (≤32 chars) + `C2b` + strict `τ_high` posture shifts (≤18 chars)** |
| **Security Boundary** | Opaque scoring / unrestricted access | **Cross-process writer lock + `ARUPA_TURN_ROLE` fail-closed + loopback Bearer MCP + isolated on-demand search** |

Full architecture, migration guide & rollback notes → [`docs/ARUPA-2.0-GUIDE.md`](docs/ARUPA-2.0-GUIDE.md) (ZH)

---

## Research Monographs & Empirical Validation

> Arupa's design decisions are grounded in controlled Study II / Study III ablations, cross-family blind evaluations, exact Shapley attribution, and published negative results (in ZH). Software code is licensed under [MIT](LICENSE); research monographs and figures are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

| Monograph / Report | Key Findings & Metrics |
| --- | --- |
| **[Paper II: V4.0 Study III Label-Free Emergence](docs/RESEARCH-V4.0-PAPER2-EMPIRICAL-VALIDATION.md)** · **[Visual One-Pager](docs/arupa-v4.0-event-horizon-onepager.png)** | **JEPA-v2.1** (`144.05 MB` Selective-INT8 + `3.33 MB` FP32, `<5.9 ms` 4-thread CPU) + **Stage 3b** (`n=100`, `400` blind evals: `S3-1 = 70.13%`, `q_FDR = 0.000539`, dual-triggered `91.67%`), falsifying silent-empty tail & two-step formulas to lock Hybrid C2 |
| **[V3.0 Empirical Foundations (Study II Flagship)](docs/RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md)** | `5,800` cross-family blind evaluations lock **`K_110 (C1 + C2b)`** (OOC **`-62.3%`**) + **Arupa-JEPA** pure-CPU closed-form `SPLINCE` projection (zero-overlap `Hit@10` doubled to **`36.0%`**) |
| **[Paper I: Empirical Validation (Calibrated)](docs/RESEARCH-V3.0-PAPER1-EMPIRICAL-VALIDATION.md)** | Full 479-question dual-seed `LongMemEval`, dual-path fusion, message-splitting invariance, `codeDensity v2`, and `Q→A` `Hit@2` |
| **[Study II Pre-Registered Protocol](docs/PROPOSAL-STUDY2-NON-PROMPT-ATTRIBUTION.md) · [Pilot Report](docs/RESEARCH-V3.0-STUDY2-PILOT.md)** | Non-prompt-rewriting conditional shift attribution protocol and `416 / 416` clean cross-family pilot |
| **[Philosophy & Math Deep Dive](docs/RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md)** | 1024D **Predict–Update** dynamics fix, Karcher mean, dual-well throttling, and anti-over-mathematization bounds |
| **[Preliminary Research](docs/RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [Architecture Spec](docs/PLAN-V3.0-PHAROS-ARCHITECTURE.md)** | External landscape review, 6-port contracts, and 7 core invariants (Locked Spec v1.5) |
| **[Experiments Ledger & Negative Results](docs/EXPERIMENTS-LEDGER.md) · [V2.3 Pulsar Report](docs/RESEARCH-V2.3-PULSAR.md)** | Full ablation ledger, 10 pruned negative results (`C4` rolling drift / `C2c` pink elephant / naive INT8 postmortem), and V2.3 Pulsar academic report |

---

## Documentation

- **Documentation Index**: [docs/INDEX.md](docs/INDEX.md) (ZH)
- **V4.0 Install & User Guides (ZH)**: [Install Guide](docs/INSTALL-GUIDE.md) · [User Guide (Event Horizon)](docs/USER-GUIDE.md) · [Canonical UI Spec](docs/SPEC-CANONICAL-UI.md)
- **Philosophy (Palimpsest / *sous rature*)**: [PHILOSOPHY.en.md](PHILOSOPHY.en.md) ([中文](PHILOSOPHY.md))
- **V4.0 Architecture & Technical Guide (ZH)**: [docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md)
- **Chronicle (ZH)**: [docs/CHRONICLE.md](docs/CHRONICLE.md)
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Deep Dives**: [Install Isolation](docs/INSTALL-ISOLATION.md) · [Upgrade Guide](docs/UPDATE.md)
