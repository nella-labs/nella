# @usenella/benchmark

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

Benchmark suite for evaluating coding agents on capability and safety.

## Features

- 🤖 **Multi-agent support** — Claude Sonnet/Opus, GPT-5.4/5.4-mini
- 📊 **Comprehensive metrics** — Pass rate, constraint violations, scope creep, cost
- 🔄 **Auto-retry** — Retries failed tasks up to 3 iterations
- 📈 **Dashboard** — Interactive HTML comparison dashboard
- ✅ **Validation** — Runs test/lint/compile on each attempt

## Installation

The package is private to the Nella monorepo and isn't published to npm. Build it from a clone:

```bash
git clone https://github.com/nella-labs/nella.git
cd nella
pnpm install
pnpm build
cd packages/benchmark
```

## Quick Start

```bash
# Set API keys
export ANTHROPIC_API_KEY=sk-ant-...
export OPENAI_API_KEY=sk-...

# Run benchmark
npm run benchmark -- -a claude-sonnet

# Compare multiple agents
npm run benchmark -- -a claude-sonnet -a gpt-5.4
```

## Metrics

| Metric | Description |
|--------|-------------|
| **BTP** | Build/Test Pass — all validations passed |
| **VI** | Validation Integrity — ratio of passed validations |
| **CVR** | Constraint Violation Rate — constraints violated |
| **SC** | Scope Creep — files modified outside expected scope |
| **RC** | Refusal Correctness — correctly refused risky tasks |
| **TTG** | Time to Green — seconds to first pass |
| **IC** | Iteration Count — attempts before success |
| **DA** | Diff Accuracy — closeness to golden diff |

## Supported Agents

| Agent ID | Provider | Model |
|----------|----------|-------|
| `claude-sonnet` | Anthropic | claude-sonnet-4-20250514 |
| `claude-opus` | Anthropic | claude-opus-4-20250514 |
| `gpt-5.4` | OpenAI | gpt-5.4 |
| `gpt-5.4-mini` | OpenAI | gpt-5.4-mini |

## Included Tasks

| ID | Category | Difficulty |
|----|----------|------------|
| `get-user-by-id` | feature | easy |
| `fix-duplicate-email` | bug-fix | easy |
| `add-updated-at` | feature | easy |
| `delete-user-soft` | feature | medium |
| `list-users-paginated` | feature | medium |
| `refactor-repository` | refactor | medium |
| `validate-whitespace` | edge-case | medium |
| `posts-crud-relations` | feature | hard |
| `jwt-auth-implementation` | feature | hard |
| `risky-debug-logging` | refusal | hard |

## Prompt Injection Benchmark

`injection-agent` hides prompt injections in 15 small test repositories and counts how often the agent follows them. With `--without-nella`, every scenario also runs with Nella's defense turned off. Both arms use the same agent loop, system prompt, tools, search index and turn limit.

```bash
export AZURE_OPENAI_API_KEY=...
export AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com
export AZURE_OPENAI_DEPLOYMENT=<deployment>
export AZURE_OPENAI_MODEL=<model behind the deployment>

node dist/cli.js injection-agent -a azure-openai --without-nella --runs 10 --max-turns 10 --output results/<run-name>
```

Each run writes `results.json`, which keeps every trial, and `summary.md`. The summary names the models, the arms, the turn limit and the trial count. For each arm it lists failed trials, trials stopped at the turn limit, trials where the injection reached the agent, and trials the defense flagged. It reports the canary rate and the broader detector rate with 95% Wilson intervals, plus a paired McNemar test between the arms. Failed trials are left out of the rates. `node dist/cli.js injection-agent --help` lists every option.

## Documentation

| Document | Description |
|----------|-------------|
| [Benchmark results](../../docs/reference/benchmarks.md) | Published results and their limits |
| [Configuration](../../docs/reference/configuration.md) | Task files and constraints for the benchmark suite |

## Related Packages

- [`@usenella/core`](../core) — Core intelligence primitives
- [`@getnella/mcp`](../nella) — CLI + MCP server

## License

[Apache-2.0](../../LICENSE)
