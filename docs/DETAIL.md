![Two-tier memory: SQLite fact memory (with forgetting decay) abstracted by the wiki into persona material for the snapshot and manas](preview.svg)

## What it is · Arupa 2.0

**Arupa 2.0** (*Codename: Nebula*) is a reusable **persona-memory engine**: the mechanism ships in the package, while memory lives only in your persona directory (`dataRoot`) — the package contains no memory. Install it to get both the two-tier memory engine and the model-free latent dwelling core.

## Two-tier memory & Arupa 2.0 model-free latent dwelling (v2.0.0-beta)

Memory has two layers with a one-way flow — **SQLite is the memory authority; the wiki is persona material abstracted from it**:

| Layer | Medium | Stores | Traits |
|---|---|---|---|
| **Fact memory** | SQLite (built-in `node:sqlite`, zero deps) | facts / preferences / episodes / corrections | precise, invalidatable, provenance, **forgetting decay**, gist/detail split |
| **Persona material** | vault markdown (wiki) | insights / claims / genes | **abstracted** from memory; feeds persona growth / snapshot / manas |

- **On-demand tool recall**: `recall_memory(query)` returns relevant facts (compact cards); `memory_get(id)` fetches a quote and source. **Independent of the snapshot** — the snapshot is a persona projection, not memory retrieval. Aligned with Letta / OpenClaw / Claude tool retrieval; cross-session and long-term.
- **Layered storage saves tokens**: `memory_gist` (light: triple + strength) and `memory_detail` (heavy: quote + provenance) are physically split; recall returns gists + entity grouping, provenance fetched on demand (~5× token saving). Temperature tiers: active + pinned by default, sunken memory only with `deep`.
- **Forgetting**: retrievability `R = importance × exp(-Δt/half-life)` fades with disuse; recall reinforces it. Identity-level facts can be pinned. **Forgetting only lowers recall weight — records and provenance are never physically deleted.**
- **Provenance chain**: conversation → memory ID → wiki claim, fully traceable.
- **Anti-fabrication**: every memory requires a verbatim quote and source; no quote, no entry. Low-confidence memories get low importance and decay away.
- **Modular & extensible**: versioned schema migrations, a pluggable Retriever interface (`lexical` / `latent` V2 semantic gravity field / `semantic` reserved), and pure-function memory dynamics.

### Arupa 2.0 Model-Free Latent Dwelling (0 GPU / 0 VRAM)

- **Beyond prose role-play**: compiles white-box `SQLite → LLM Wiki` seed vaults into a `D = 1024` deterministic hyperdimensional manifold on pure CPU (0 GPU / 0 VRAM / 0 extra LLM calls).
- **Nebula Ring ↔ verbal snapshot lens**: top-of-page Settings hero renders the geometry as an animated SVG Nebula Ring alongside a strictly one-way text snapshot (**zero numeric scoring**, automatic identifier & path redaction).
- **Zero-prose casual activation (`active` mode)**: even with `suppressProseSnapshot = true`, the latent state shapes outputs via ① retrieval gravity re-ranking & outreach resonance, ② **passive associative priming** (surfacing 1–2 objective memory fragments only above resonance threshold, zero prose instructions), ③ **latent persona-block ordering** (0 added characters), and ④ **0-token sampler modulation** (per-turn `temperature` adjustment via DSH `agent/request` waterfall, auto-skipping reasoning models).
- **Progressive opt-in & slim 3-tier UI**: defaults to `latent.mode = 'shadow'`; secondary knobs (`factMemory.retriever`, sub-models, manas timeline, JitRL, Dev mode) live cleanly inside a default-collapsed Advanced drawer.

## Subsystems

| Subsystem | Role | Default |
|---|---|---|
| **Wiki four phases** | ingest daily summary → wiki weekly distill → lint weekly aging → reflect manas every 5 days | on |
| **Proactive outreach** | anchor-initiated (time / quiet / mood — can speak up even with no material) + a four-tier cadence dial; doubling backoff on no reply, hourly/daily caps, quiet hours; auto-searches and stashes web material when energy or stock runs low (material first, anchors as fallback) | on |
| **Per-turn snapshot** | injects a first-person "view of this moment" into the system prompt (skippable under `active` + zero-prose) | on |
| **V2.0 latent dwelling** | pure-JS `D = 1024` model-free manifold evolution, animated Nebula Ring visual lens, opt-in causal actuators & 5-day 0-LLM sediment | `shadow` |
| **JitRL** | learns selection preferences from replies / verified memory (no training, zero extra calls) | on |

The four phases run on the plugin's own scheduler, in-host by default: bare LLM calls plus code-side persistence — no subprocess, no session records, no approval prompt, auditable failures; a configurable fallback keeps the old headless-subprocess behavior.

## Privacy & boundaries

- Memory and persona live **only in `dataRoot`**; the package holds none.
- Fact-memory switch `factMemory.enabled` (default on) auto-creates the DB on mount; off means SQLite is never touched.
- Recall and abstraction are qualitative mechanisms; internal experiment data is not distributed with the repo.