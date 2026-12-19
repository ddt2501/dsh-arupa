![Arupa 2.0 — Nebula](docs/arupa-banner.svg)

# Arupa 2.0 · Nebula (`dsh-doubao-memory`)

[中文](README.md) · English

**v2.0.0-beta.3 (Arupa 2.0 · Nebula)** · Near-zero-context persona manifestation · 0-VRAM 1024D VSA-MAP · Nebula Ring UI · Dev-mode cache lock · Zero native deps · MIT

Repositories: [GitHub](https://github.com/ddt2501/dsh-doubao-memory) · [Gitee](https://gitee.com/hamapiface/dsh-doubao-memory)

📖 **Philosophy**: [PHILOSOPHY.en.md](PHILOSOPHY.en.md) · 📘 **2.0 Beta Master Guide (ZH)**: [docs/ARUPA-2.0-GUIDE.md](docs/ARUPA-2.0-GUIDE.md) · 📋 **Changelog**: [CHANGELOG.md](CHANGELOG.md)

---

## Why 2.0: Moving Beyond 3,000-Token Roleplay Prompts

Most "persona memory" plugins inject **2,500–4,000 characters of static prose and mood instructions** into every turn — increasing cost, causing stiff lore-reciting, invalidating Prompt Prefix Caches, and still losing continuity across sessions.

**Arupa 2.0 decouples persona/consciousness state from natural-language prompts.**

| Dimension | Traditional Prompt Roleplay | Arupa 2.0 · Nebula |
|---|---|---|
| **Static Prefix** | 2,500–4,000 chars of prose per turn | **~130-char static `core` anchor (`-95.9%` prefix)** |
| **State Representation** | Prose instructions rewritten by an LLM | **1024D pure-JS VSA-MAP manifold (`u_t / m_t / c_t`), never prose or scores** |
| **Long-Task KV Cache** | Frequently invalidated on prompt changes | **Byte-identical `order: 5` + `systemPrompt.context()` tail slot + Dev mute** |
| **Hardware Budget** | Often needs local embeddings / extra LLMs | **0 GPU · 0 VRAM · 0 weights · 0 native deps** |
| **Onboarding** | Hand-author multiple markdown files | **One-sentence genesis → `CORE.md` + white-box Wiki + 1024D prior** |
| **Observability** | Opaque vector store | **Sculptural Nebula Ring + readable `VAULT/` Markdown + one-way read-only lens** |

---

## Architecture: One Chain, Three Decoupled Layers

1. **`IDENTITY/CORE.md` (`order: 5`, static prefix, ≤ 200 chars)** — Name, user form of address, one-line objective relation anchor, ≤ 2 verifiable boundaries, and a ~20-char anti-hijack anchor. Byte-identical across turns to preserve Prefix Cache.
2. **`VAULT/` White-Box Wiki Seeds & SQLite Facts** — Human-readable Markdown with standard YAML frontmatter (`断言:`) and structured SQLite facts. Queried on demand via `recall_memory`, or surfaced sparingly (1–2 objective snippets) through Gate 1 + 10-turn persisted cooldown.
3. **1024D Model-Free Latent Manifold (`lib/latent/`, zero `node:*`, zero GPU)** — Murmur3 `fmix32` dense bipolar VSA-MAP (`bind / permute / bundle`), three-timescale dynamics (`u_t` fast / `m_t` 5d / `c_t` 60d with Lyapunov bound `≤ π/3`), strictly read-only 4D diagonal Kalman observer, and four objective dispatch channels (`LatentMemoryRetriever`, `order: 90` associative priming, `order: 92` self-utterance seeds, and proactive seed resonance).

> **Iron Rule**: Anything scored gets optimized; anything optimized stops being authentic presence. Objective facts, boundaries, and historical self-utterance slices may be text; prose descriptions or scores of consciousness/persona state never enter prompts.

---

## Verified Highlights (`v2.0.0-beta.3`)

- **New Nebula Ring Hero Banner** in both the plugin settings UI (zero new React hooks) and GitHub README (`docs/arupa-banner.svg`).
- **One-Sentence Genesis (`lib/persona-genesis.js`)** generating `IDENTITY/CORE.md` and `VAULT/` seeds without overwriting hand-authored files, deterministically initializing the 1024D prior manifold.
- **KV-Cache-Safe Tail Slot & Instant `/dev` Mute** — `order: 90/92` prefer `systemPrompt.context()` (`runtime-context` after conversation history). Enabling Dev / Focus mode (`/dev` or settings toggle) instantaneously mutes automatic tail suffixes while keeping `recall_memory` / `memory_get` / `memory_remember` / `memory_revise` 100% available.
- **Adaptive Memory Curation** — `computeControlSurface()` exposes bounded `budgetScale` (`[0.75, 1.25]`), `maxPool` (`[48, 80]`), and `windowDays` (`{14, 60, 180}`).
- **Isolated Real-Host Verification (DSH 0.3.0-rc.4)**: `core` anti-hijack `B2` 1→0, Gate1 holdout `0/20` FP / `8/10` TP with non-empty step-1 render, `order: 92` tail slot verified, blind ABX **`8/8 (100%, p=0.00391)`**, baseline tests **`666/667`** (0 new failures), L3 read-only audits **`VERDICT: PASS` (0 P0 / 0 P1)**.

---

## Quick Start

1. Install pre-release **`v2.0.0-beta.3`** (Node `>= 22.19.0`; `v1.2.9` stays marked `Latest`).
2. **New installs**: open plugin settings → expand persona details → fill names + one-line self-description → save. `IDENTITY/CORE.md`, white-box `VAULT/` seeds, and the initial 1024D Nebula state are generated automatically.
3. **Existing hand-authored personas**: untouched by default. Start in `shadow` mode, then toggle `active`, `core`, associative priming, or self-utterance seeds as desired.
4. **Long engineering tasks**: run `/dev` (or toggle Focus / Dev mode) to mute automatic tail suffixes immediately while retaining on-demand `recall_memory`.
