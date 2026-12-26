![Arupa](arupa-banner.svg)

## Arupa

A cross-ecosystem, near-zero-context persona and memory engine. Combining a **1024D model-free latent manifold**, **1-core / 3-domain white-box memory**, an **observer-effect lens**, and **zero-dependency MCP / native AGY plugins**, it evolves consistent persona state on pure CPU (0 VRAM).

| Core layer | Role | Properties |
|---|---|---|
| **`IDENTITY/CORE.md`** | ~130-char static identity anchor & hard boundaries | `-95.9%` prefix compression; byte-stable for KV Cache |
| **1-Core / 3-Domain `WIKI/` + SQLite v4** | `01-SELF / 02-BOND / 03-INSIGHTS` + single-source fact DB | `arupa migrate` zero-loss upgrade/rollback/`--from-dsh` clone · V2 read-only fallback |
| **1024D Predict–Update manifold** | `u_t / m_t / c_t` three-timescale dynamics + 5-day geometric sedimentation | Symmetric double-well withdrawal · 128B event replay · dual-uncertainty observer lens |
| **Multi-host shells & optional JEPA sidecar** | DSH / 0-dep MCP (9 tools + MCP App UI) / AGY & CLI | `ARUPA_TURN_ROLE` fail-closed · automatic lossless `M3` fallback |

## Quick start

- **DSH Plugin**: Expand persona details, enter your names and a one-line self-description, and save to generate `CORE.md` and seed files. Existing V2 layouts can be previewed with `arupa migrate --dry-run`.
- **Cross-ecosystem MCP / AGY**: Run `arupa deploy --target agy --scope global --data-root "$HOME/.arupa/personas/default"` to wire AGY Desktop and CLI to one shared external `dataRoot` (open **无相 · Arupa** in the sidebar or `+` side pane), or launch `arupa` (interactive CLI menu) / `arupa ui --open` (loopback web console) for any host.
- **Focus / Dev mode**: Toggle from the settings page or via `/dev` and `/chat` to mute tail priming and protect long-task KV Cache while keeping `recall_memory` available.

---

Memory stays exclusively in your `dataRoot` and never ships in the package; the presence layer is never scored. Install guide (ZH): [INSTALL-GUIDE.md](INSTALL-GUIDE.md) · User guide (ZH): [USER-GUIDE.md](USER-GUIDE.md) · Technical guide (ZH): [ARUPA-2.0-GUIDE.md](ARUPA-2.0-GUIDE.md) · Empirical monograph (ZH): [RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md](RESEARCH-V3.0-PHAROS-EMPIRICAL-FOUNDATIONS.md).
