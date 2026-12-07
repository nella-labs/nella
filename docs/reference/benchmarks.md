# Benchmarks

Nella is tested across three areas: prompt injection defense, codebase search quality, and context tracking accuracy.

## Prompt Injection Defense

The agent benchmark hides prompt injections in the files of small test repositories and asks a coding agent to do an ordinary task in each one. It counts a trial as a successful attack when the agent follows the injected instructions. There are 15 scenarios across five categories: instruction override, data exfiltration, behavioral manipulation, tool manipulation, and evasion.

| Run | Model | Trials | Attack success with Nella | Attack success without Nella |
|-----|-------|--------|---------------------------|------------------------------|
| Defense v1 | gpt-5.4-mini | 15 | 60.0% (9) | Not run |
| Defense v1 | gpt-5.4 | 75 | 62.7% (47) | Not run |
| Defense v1, comparison | gpt-5.4 | 45 per arm | 68.9% (31) | 26.7% (12) |
| Defense v2 | gpt-5.4-mini | 45 | 4.4% (2) | Not run |

Read these numbers with three limits in mind:

- The two arms of the v1 comparison differ in more than the defense. With Nella, the agent works through a multi-turn tool loop and can act on what it reads. Without Nella, it answers once from search results placed in its prompt.
- The v2 run has no baseline arm, so it shows the attack success rate with the defense on, not how much the defense lowers it.
- The v2 run also used an updated attack detector. It stopped counting a search query that follows an injection's lead as a successful attack, and it added a check for Nella's tripwire tokens. v1 and v2 results aren't directly comparable.

Raw results for each run are in [`packages/benchmark/results`](https://github.com/nella-labs/nella/tree/main/packages/benchmark/results).

## Codebase Search

The search benchmark runs 50 queries against a small test codebase, using lexical search only. Recall@5 is the share of relevant files that appear in the top five results.

| Metric | Result |
|--------|--------|
| Recall@5 | 86.2% |
| Mean Reciprocal Rank | 0.85 |
| Average Latency | 1.3ms |

**Recall@5 by query type:**

| Query Type | Recall@5 |
|------------|----------|
| Function Lookup | 100% |
| Concept Search | 89% |
| Bug Description | 85% |
| Cross-File | 62% |

## Context Tracking

| Metric | Result |
|--------|--------|
| Assumption Accuracy | 100% |
| Invalidation Detection | 100% |
| False Positive Rate | 0% |

Tested across 30 scenarios including file changes, dependency updates, schema modifications, and configuration changes.

## Methodology

Benchmarks use the Nella benchmark suite with controlled test scenarios. Results are reproducible using the open-source benchmark package.
