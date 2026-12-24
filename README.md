# Kilo Gateway Free Models for OpenCode

[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Add free Kilo Gateway models to your OpenCode v2 configuration with a single command. No API key required.

## What You Get

- **Free models**: NVIDIA Nemotron 3 Ultra (550B MoE), Meta Muse Ember 1.1, Recursive Flint 1.1, Nemotron 3.5 Super VL, and more.
- **Native OpenCode v2 config**: Uses the built-in keyless `@opencode/ai/providers/openai-compatible` provider (`providers.kilogateway`) and supports `opencode.jsonc` comments and trailing commas. Pass `--v1` for legacy OpenCode v1 configs.
- **Fast parallel health checks**: Verifies each free model directly against `https://api.kilo.ai/api/gateway/chat/completions` before writing, drops broken or tool-only endpoints, and cleans out stale models.
- **Large context and vision**: Up to 1M context window and multimodal inputs on supported models.

---

## Installation

### Option A: Let an agent do it

Paste this into OpenCode or any coding agent:

```
Clone https://github.com/anxkhn/free-kilo-gateway.git, run node patch.js to add free Kilo Gateway models to ~/.config/opencode/opencode.jsonc, and verify one model with opencode run.
```

### Option B: Manual setup

1. Clone this repository:

```bash
git clone https://github.com/anxkhn/free-kilo-gateway.git
cd free-kilo-gateway
```

2. Patch your global OpenCode config:

```bash
node patch.js
```

This will:
- Fetch the latest free models from the Kilo Gateway API
- Run parallel health checks against each free model
- Update `~/.config/opencode/opencode.jsonc` (or `opencode.json` if present) with `providers.kilogateway`
- Remove stale models from previous runs while preserving the rest of your config

### Options

```bash
# Skip live health checks
node patch.js --skip-healthcheck
# or
SKIP_HEALTHCHECK=1 node patch.js

# Target a specific config file
node patch.js --config ~/.config/opencode/opencode.jsonc

# Write legacy OpenCode v1 schema (provider / npm / options)
node patch.js --v1
```

---

## Usage

After patching, restart OpenCode (or use `--standalone` from the CLI) and run any model under `kilogateway/`:

```bash
opencode run "your prompt" --model=kilogateway/nvidia-nemotron-3-ultra-550b-a55b-free
opencode run "your prompt" --model=kilogateway/meta-muse-ember-1.1-free
opencode run "your prompt" --model=kilogateway/kilo-auto-free
```

---

## Available Free Models

| Model | Context | Output | Features |
|-------|---------|--------|----------|
| **Auto Free** | 256K | 32K | Text only |
| **Upstage: Solar Mini 4.5 (free)** | 524K | 131K | Text only |
| **Prime Intellect: INTELLECT-4 (free)** | 1048K | 131K | Text only |
| **Recursive: Flint Latest (free)** | 262K | 235K | Text only |
| **Recursive: Flint 1.1 (free)** | 262K | 235K | Text only |
| **ScaleDown: Toolcall (free)** | 1000K | 900K | Text only |
| **LiquidAI: LFM3-1.7B (free)** | 262K | 8K | Text only |
| **Particle AI: Particle-1 (free)** | 1048K | 943K | Vision support |
| **NVIDIA: Nemotron 3.5 Super VL (free)** | 1000K | 131K | Vision support |
| **NVIDIA: Nemotron 3.5 Lightning (free)** | 1000K | 65K | Text only |
| **NVIDIA: Nemotron 3 Ultra (free)** | 1000K | 65K | Text only |
| **NVIDIA: Nemotron 3 Nano Omni (free)** | 256K | 65K | Vision support |
| **OpenRouter Free Models Router** | 200K | - | Vision support |
*Last updated: December 24, 2026*
---

## Updating Models

Free models rotate over time. Run `node patch.js` anytime to refresh `providers.kilogateway`:

```bash
cd free-kilo-gateway
node patch.js
```

---

## Troubleshooting

### Models do not appear in OpenCode

Restart OpenCode (or `opencode service restart`) after running `node patch.js` so the running TUI/server reloads `~/.config/opencode/opencode.jsonc`. For one-off CLI tests, pass `--standalone`.

### Health check skips a model

Models that time out, return errors, or cannot answer basic chat prompts (such as constrained tool-only models like `scaledown/toolcall:free`) are skipped automatically. Run with `--skip-healthcheck` if you want every listed free model added anyway.

---

## License

MIT License. See [LICENSE](LICENSE) for details.
