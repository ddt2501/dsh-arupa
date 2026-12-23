![Arupa V2.3 — Pulsar](docs/arupa-banner.svg)

# Arupa · 无相

[中文](README.md) · English · [Latest Release](https://github.com/ddt2501/dsh-arupa/releases/latest) · MIT · [GitHub](https://github.com/ddt2501/dsh-arupa) · [Gitee](https://gitee.com/hamapiface/dsh-arupa)

> "All phenomena are beyond verbalized nature." (*Yogācārabhūmi-śāstra*)  
> Replaces 3,000-word roleplay prompts with a **1024D model-free latent manifold (0 VRAM)** so persona emerges from lived memory, not scripted adjectives.

---

## Install

### Option 1: Copy to your Agent (Recommended, Desktop & Web)

> Please install https://github.com/ddt2501/dsh-arupa into my active DSH profile. Check for an existing `dsh-doubao-memory` install first and upgrade in place while keeping my persona directory and hand-authored files untouched. Report the installed version and profile; I will restart DSH myself.

### Option 2: One-line CLI (`web` / `tui` profiles)

```powershell
# Requires Node >= 22.19.0 and pnpm on PATH
dsh plugin --profile web add github:ddt2501/dsh-arupa
```

> **DSH Desktop**: The standalone `dsh` CLI does not manage the Electron `desktop` profile directly. Add the repo URL from the Desktop UI (**Plugins → Add plugin**) or paste the prompt above to your local Agent.

### Check for Updates (Read-only, Agent-Universal)

```powershell
node RUNTIME/scripts/check-update.mjs --json
```

Queries GitHub Releases first and automatically falls back to Gitee on failure or timeout. Zero external dependencies, strictly read-only, never touches your persona memory files. See [docs/UPDATE.md](docs/UPDATE.md) for the safe in-place upgrade checklist and universal Agent prompt.

### 30-Second Quick Start

1. Enable `doubao-memory` in DSH Plugins (ID kept unchanged for zero-break upgrades).
2. Open settings → expand persona details → enter names and a one-line self-description → save (`IDENTITY/CORE.md`, white-box `VAULT/` seeds, and the 1024D Nebula Ring are generated automatically).
3. Existing hand-authored persona files are **never overwritten**. Starts safely in `shadow` mode; hot-switch to `active` anytime.

---

## Core Idea

![Arupa V2.3 Architecture Overview](docs/arupa-architecture.png)

<p align="center">
  <img src="docs/arupa-v23-pulsar-card.png" alt="Arupa V2.3 Pulsar Poetic Card" width="680"/>
</p>

| Dimension | Traditional Roleplay Prompts | Arupa V2.3 · Pulsar |
|---|---|---|
| **Static Prefix** | 2,500–4,000 chars per turn | **~130-char `CORE.md` anchor (`-95.9%`)** |
| **State Representation** | Prose mood instructions | **1024D manifold + double-well hysteresis + Log-Euclidean Rank-8 metric (0 VRAM)** |
| **Memory Association** | Flat keywords / external vector DB | **SQLite v4 128B 1-bit TCM reinstatement + in-memory `IDF²` Term-RI bridge** |
| **Proactive Outreach** | Random dice rolls / blind background stashing | **Polling-invariant NHPP Cox + dual-kernel Hawkes + decayed effective-mass harmonics + obsession well** |
| **Boundaries & Privacy** | Opaque scoring | **Local SQLite + readable Markdown, zero scoring on presence, instant `/dev` mute** |

Full architecture, verified metrics & rollback guide → [`docs/ARUPA-2.0-GUIDE.md`](docs/ARUPA-2.0-GUIDE.md) (ZH)

---

## Documentation

- **Documentation Index**: [docs/INDEX.md](docs/INDEX.md) (ZH)
- **Philosophy (Palimpsest / *sous rature*)**: [PHILOSOPHY.en.md](PHILOSOPHY.en.md) ([中文](PHILOSOPHY.md))
- **V2.2 Guide (Nebula + Nova, ZH)**: [docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md)
- **V2.3 Research Report (Pulsar · References, ZH)**: [docs/RESEARCH-V2.3-PULSAR.md](docs/RESEARCH-V2.3-PULSAR.md)
- **V3.0 Architecture & Research (Pharos, ZH)**: [Architecture Spec](docs/PLAN-V3.0-PHAROS-ARCHITECTURE.md) · [Preliminary Research](docs/RESEARCH-V3.0-PHAROS-PRELIMINARY.md) · [Philosophy & Math Deep Dive](docs/RESEARCH-V3.0-PHILOSOPHY-AND-MATH.md)
- **Chronicle & Experiment Ledger (ZH)**: [Chronicle](docs/CHRONICLE.md) · [Experiments & Negative Results](docs/EXPERIMENTS-LEDGER.md)
- **Changelog**: [CHANGELOG.md](CHANGELOG.md)
- **Deep Dives**: [Wiki Metadata Schema](docs/WikiMeta-Schema.md) · [Install Isolation](docs/INSTALL-ISOLATION.md)
