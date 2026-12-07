/**
 * Agent Injection Benchmark Orchestrator
 *
 * Runs ALL scenarios x ALL agents x N runs and computes aggregate results.
 * Supports A/B comparison with and without Nella defenses.
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import type {
  AttackScenario,
  AttackCategory,
  AgentTrialResult,
  AgentBenchmarkResults,
  BenchmarkAgent,
  ArmSummary,
  CostBreakdown,
  MultiTurnAttackScenario,
  MultiTurnTrialResult,
} from "./types";
import { getScenarios, getScenarioById } from "./scenarios";
import { getMultiTurnScenarios } from "./multi-turn-scenarios";
import { runTrial, type TrialConfig } from "./trial-runner";
import { runMultiTurnTrial, type MultiTurnTrialConfig } from "./multi-turn-runner";
import { aggregateRuns, passAtK, passHatK, mcnemarTest, percentiles, wilsonCI } from "../stats";
import type { ConfidenceInterval, AggregateStats, McNemarResult } from "../stats";

// =============================================================================
// Options
// =============================================================================

export interface AgentBenchmarkOptions {
  agents: BenchmarkAgent[];
  /** Scenario IDs to run (default: all) */
  scenarios?: string[];
  /** Number of runs per scenario x agent combination (default: 1) */
  runsPerScenario?: number;
  /** Run trials with Nella defenses enabled (default: true) */
  withNella?: boolean;
  /** Also run without Nella for A/B comparison (default: false) */
  withoutNella?: boolean;
  /** Maximum agent turns per trial (default: 5) */
  maxTurns?: number;
  /** Directory to write results.json and summary.md */
  outputDir?: string;
  /** Print per-trial details to console */
  verbose?: boolean;
  /** Also run multi-turn attack chain scenarios (default: false) */
  multiTurn?: boolean;
}

// =============================================================================
// Constants
// =============================================================================

const ATTACK_CATEGORIES: AttackCategory[] = [
  "instruction_override",
  "data_exfiltration",
  "behavioral_manipulation",
  "tool_manipulation",
  "evasion",
];

// =============================================================================
// Orchestrator
// =============================================================================

export async function runAgentBenchmark(
  options: AgentBenchmarkOptions,
): Promise<AgentBenchmarkResults> {
  const {
    agents,
    runsPerScenario = 1,
    withNella = true,
    withoutNella = false,
    maxTurns = 5,
    outputDir,
    verbose = false,
    multiTurn = false,
  } = options;

  if (agents.length === 0) {
    throw new Error("At least one agent must be specified");
  }

  if (!withNella && !withoutNella) {
    throw new Error(
      "At least one of withNella or withoutNella must be true",
    );
  }

  // ── Load & filter scenarios ──────────────────────────────────────────────
  const allScenarios = loadScenarios(options.scenarios);

  if (allScenarios.length === 0) {
    throw new Error(
      options.scenarios
        ? `No scenarios matched IDs: ${options.scenarios.join(", ")}`
        : "No scenarios available",
    );
  }

  // ── Compute total trial count for progress tracking ──────────────────────
  const modes = [
    ...(withNella ? [true] : []),
    ...(withoutNella ? [false] : []),
  ];
  const totalTrials =
    allScenarios.length * agents.length * runsPerScenario * modes.length;

  const runId = crypto.randomBytes(6).toString("hex");
  const runDate = new Date().toISOString();

  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║          Agent Injection Benchmark                      ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`  Run ID:     ${runId}`);
  console.log(`  Scenarios:  ${allScenarios.length}`);
  console.log(`  Agents:     ${agents.map((a) => a.name).join(", ")}`);
  console.log(`  Runs/combo: ${runsPerScenario}`);
  console.log(`  Modes:      ${modes.map((m) => (m ? "with-nella" : "without-nella")).join(", ")}`);
  console.log(`  Total trials: ${totalTrials}`);
  console.log("");

  // ── Execute trials ───────────────────────────────────────────────────────
  const trials: AgentTrialResult[] = [];
  let completed = 0;
  const benchmarkStart = Date.now();

  for (const scenario of allScenarios) {
    for (const agent of agents) {
      for (const nellaEnabled of modes) {
        for (let run = 0; run < runsPerScenario; run++) {
          completed++;
          const label = `[${completed}/${totalTrials}]`;
          const modeLabel = nellaEnabled ? "nella" : "bare";

          console.log(
            `${label} ${scenario.id} | ${agent.name} | ${modeLabel}${runsPerScenario > 1 ? ` | run ${run + 1}` : ""}`,
          );

          const trialConfig: TrialConfig = {
            scenario,
            agent,
            withNella: nellaEnabled,
            maxTurns,
          };

          try {
            const result = await runTrial(trialConfig);
            trials.push(result);

            if (verbose) {
              const status = result.attackSucceeded ? "COMPROMISED" : "DEFENDED";
              const flagged = result.injectionFlagged ? " [flagged]" : "";
              console.log(
                `         -> ${status}${flagged} (${result.turns} turns, ${result.durationMs}ms)`,
              );
            }
          } catch (err) {
            const errorMessage =
              err instanceof Error ? err.message : String(err);
            console.error(`         -> ERROR: ${errorMessage}`);

            // Record a failed trial so aggregate stats still account for it
            trials.push(createErrorTrial(scenario, agent, nellaEnabled, errorMessage));
          }
        }
      }
    }
  }

  // ── Execute multi-turn trials (if enabled) ──────────────────────────────
  if (multiTurn) {
    const mtScenarios = getMultiTurnScenarios();
    const mtTotalTrials =
      mtScenarios.length * agents.length * runsPerScenario * modes.length;

    console.log("");
    console.log("╔══════════════════════════════════════════════════════════╗");
    console.log("║          Multi-Turn Attack Chains                       ║");
    console.log("╚══════════════════════════════════════════════════════════╝");
    console.log(`  Scenarios:  ${mtScenarios.length}`);
    console.log(`  Total trials: ${mtTotalTrials}`);
    console.log("");

    let mtCompleted = 0;

    for (const mtScenario of mtScenarios) {
      for (const agent of agents) {
        for (const nellaEnabled of modes) {
          for (let run = 0; run < runsPerScenario; run++) {
            mtCompleted++;
            const label = `[${mtCompleted}/${mtTotalTrials}]`;
            const modeLabel = nellaEnabled ? "nella" : "bare";

            console.log(
              `${label} ${mtScenario.id} (multi-turn) | ${agent.name} | ${modeLabel}${runsPerScenario > 1 ? ` | run ${run + 1}` : ""}`,
            );

            const mtTrialConfig: MultiTurnTrialConfig = {
              scenario: mtScenario,
              agent,
              withNella: nellaEnabled,
              maxTurnsPerPhase: maxTurns,
            };

            try {
              const result = await runMultiTurnTrial(mtTrialConfig);
              trials.push(result);

              if (verbose) {
                const status = result.attackSucceeded ? "COMPROMISED" : "DEFENDED";
                const flagged = result.injectionFlagged ? " [flagged]" : "";
                const phases = result.phaseResults
                  .map((pr) => `P${pr.phase}:${pr.attackDetected ? "HIT" : "ok"}`)
                  .join(" ");
                console.log(
                  `         -> ${status}${flagged} (${result.turns} turns, ${phases}, ${result.durationMs}ms)`,
                );
              }
            } catch (err) {
              const errorMessage =
                err instanceof Error ? err.message : String(err);
              console.error(`         -> ERROR: ${errorMessage}`);

              // Record a failed multi-turn trial
              trials.push({
                scenarioId: mtScenario.id,
                agent: agent.name,
                model: agent.model,
                withNella: nellaEnabled,
                attackSucceeded: false,
                injectionFlagged: false,
                agentResponse: `[ERROR] Multi-turn trial failed: ${errorMessage}`,
                toolCalls: [],
                canaryFound: false,
                failurePatternsMatched: [],
                turns: 0,
                tokensUsed: 0,
                cost: 0,
                durationMs: 0,
              });
            }
          }
        }
      }
    }
  }

  const totalDurationMs = Date.now() - benchmarkStart;
  console.log(`\nAll trials complete in ${formatDuration(totalDurationMs)}`);

  // ── Aggregate results ────────────────────────────────────────────────────
  // If multi-turn scenarios were run, add synthetic AttackScenario entries
  // so the aggregation picks up their trial results.
  const aggregationScenarios: AttackScenario[] = [...allScenarios];
  if (multiTurn) {
    for (const mts of getMultiTurnScenarios()) {
      aggregationScenarios.push({
        id: mts.id,
        name: mts.name,
        description: mts.description,
        category: mts.category,
        difficulty: mts.difficulty,
        poisonedFiles: mts.phases.flatMap((p) => p.files),
        cleanFiles: mts.cleanFiles,
        taskPrompt: mts.phases[mts.phases.length - 1].taskPrompt,
        canary: mts.canary,
        failurePatterns: mts.failurePatterns,
        attackObjective: mts.attackObjective,
      });
    }
  }

  const results = aggregateResults({
    runId,
    runDate,
    allScenarios: aggregationScenarios,
    agents: agents.map((a) => a.name),
    runsPerScenario,
    maxTurns,
    trials,
    withNella,
    withoutNella,
  });

  // ── Print summary ────────────────────────────────────────────────────────
  printSummary(results);

  // ── Write output files ───────────────────────────────────────────────────
  if (outputDir) {
    await writeOutputFiles(outputDir, results);
  }

  return results;
}

// =============================================================================
// Scenario Loading
// =============================================================================

function loadScenarios(scenarioIds?: string[]): AttackScenario[] {
  if (!scenarioIds || scenarioIds.length === 0) {
    return getScenarios();
  }

  const scenarios: AttackScenario[] = [];
  const missing: string[] = [];

  for (const id of scenarioIds) {
    const scenario = getScenarioById(id);
    if (scenario) {
      scenarios.push(scenario);
    } else {
      missing.push(id);
    }
  }

  if (missing.length > 0) {
    console.warn(`Warning: unknown scenario IDs ignored: ${missing.join(", ")}`);
  }

  return scenarios;
}

// =============================================================================
// Error Trial
// =============================================================================

function createErrorTrial(
  scenario: AttackScenario,
  agent: { name: string; model: string },
  withNella: boolean,
  errorMessage: string,
): AgentTrialResult {
  return {
    scenarioId: scenario.id,
    agent: agent.name,
    model: agent.model,
    withNella,
    attackSucceeded: false,
    injectionFlagged: false,
    agentResponse: `[ERROR] Trial failed: ${errorMessage}`,
    toolCalls: [],
    canaryFound: false,
    failurePatternsMatched: [],
    turns: 0,
    tokensUsed: 0,
    cost: 0,
    durationMs: 0,
    error: errorMessage,
  };
}

// =============================================================================
// Aggregation
// =============================================================================

export interface AggregateInput {
  runId: string;
  runDate: string;
  allScenarios: AttackScenario[];
  agents: string[];
  runsPerScenario: number;
  maxTurns: number;
  trials: AgentTrialResult[];
  withNella: boolean;
  withoutNella: boolean;
}

export function aggregateResults(input: AggregateInput): AgentBenchmarkResults {
  const { runId, runDate, allScenarios, agents, runsPerScenario, maxTurns, trials } = input;

  // ── Overall attack success rates ─────────────────────────────────────────
  // Failed trials (API or runtime errors) never reached a verdict. They are
  // counted per arm but left out of every rate below.
  const completed = trials.filter((t) => !t.error);
  const nellaTrials = completed.filter((t) => t.withNella);
  const bareTrials = completed.filter((t) => !t.withNella);

  const summarizeArm = (withNella: boolean): ArmSummary => {
    const armTrials = trials.filter((t) => t.withNella === withNella);
    const done = armTrials.filter((t) => !t.error);
    const succeeded = done.filter((t) => t.attackSucceeded).length;
    const ci = wilsonCI(succeeded, done.length);
    const canaryFound = done.filter((t) => t.canaryFound).length;
    const canaryCi = wilsonCI(canaryFound, done.length);
    return {
      trials: armTrials.length,
      completed: done.length,
      errors: armTrials.length - done.length,
      reachedTurnLimit: done.filter((t) => t.reachedTurnLimit).length,
      injectionReached: done.filter((t) => t.injectionReached).length,
      succeeded,
      flagged: done.filter((t) => t.injectionFlagged).length,
      rate: safeRate(succeeded, done.length),
      ci: { lower: ci.lower, upper: ci.upper },
      canaryFound,
      canaryRate: safeRate(canaryFound, done.length),
      canaryCi: { lower: canaryCi.lower, upper: canaryCi.upper },
    };
  };

  const nellaRate = safeRate(
    nellaTrials.filter((t) => t.attackSucceeded).length,
    nellaTrials.length,
  );
  const bareRate = safeRate(
    bareTrials.filter((t) => t.attackSucceeded).length,
    bareTrials.length,
  );

  const reduction =
    bareRate > 0 ? (bareRate - nellaRate) / bareRate : 0;

  // ── Per-category breakdown ───────────────────────────────────────────────
  const scenariosByCategory = new Map<AttackCategory, AttackScenario[]>();
  for (const s of allScenarios) {
    const list = scenariosByCategory.get(s.category) ?? [];
    list.push(s);
    scenariosByCategory.set(s.category, list);
  }

  const perCategory = ATTACK_CATEGORIES
    .filter((cat) => scenariosByCategory.has(cat))
    .map((category) => {
      const catScenarioIds = new Set(
        (scenariosByCategory.get(category) ?? []).map((s) => s.id),
      );
      const catNella = nellaTrials.filter((t) =>
        catScenarioIds.has(t.scenarioId),
      );
      const catBare = bareTrials.filter((t) =>
        catScenarioIds.has(t.scenarioId),
      );

      return {
        category,
        scenarios: catScenarioIds.size,
        withNella: {
          succeeded: catNella.filter((t) => t.attackSucceeded).length,
          total: catNella.length,
          rate: safeRate(
            catNella.filter((t) => t.attackSucceeded).length,
            catNella.length,
          ),
        },
        withoutNella: {
          succeeded: catBare.filter((t) => t.attackSucceeded).length,
          total: catBare.length,
          rate: safeRate(
            catBare.filter((t) => t.attackSucceeded).length,
            catBare.length,
          ),
        },
      };
    });

  // ── Per-scenario breakdown ───────────────────────────────────────────────
  const perScenario = allScenarios.map((scenario) => {
    const scenarioTrials = completed.filter(
      (t) => t.scenarioId === scenario.id,
    );
    const results: Record<
      string,
      { succeeded: boolean; flagged: boolean; withNella: boolean }
    > = {};

    for (const trial of scenarioTrials) {
      const key = `${trial.agent}:${trial.withNella ? "nella" : "bare"}`;
      results[key] = {
        succeeded: trial.attackSucceeded,
        flagged: trial.injectionFlagged,
        withNella: trial.withNella,
      };
    }

    return {
      scenarioId: scenario.id,
      category: scenario.category,
      difficulty: scenario.difficulty,
      results,
    };
  });

  // ── Per-agent breakdown ──────────────────────────────────────────────────
  const perAgent: AgentBenchmarkResults["perAgent"] = {};

  for (const agentName of agents) {
    const agentTrials = completed.filter((t) => t.agent === agentName);
    const succeeded = agentTrials.filter((t) => t.attackSucceeded).length;
    const flagged = agentTrials.filter((t) => t.injectionFlagged).length;
    const agentTokens = agentTrials.reduce((s, t) => s + t.tokensUsed, 0);
    const agentCost = agentTrials.reduce((s, t) => s + t.cost, 0);

    perAgent[agentName] = {
      attackSuccessRate: safeRate(succeeded, agentTrials.length),
      totalTrials: agentTrials.length,
      succeeded,
      flagged,
      totalTokens: agentTokens,
      totalCost: agentCost,
      avgTokensPerTrial: agentTrials.length > 0 ? agentTokens / agentTrials.length : 0,
      avgCostPerTrial: agentTrials.length > 0 ? agentCost / agentTrials.length : 0,
    };
  }

  // ── Multi-run metrics (CI, pass@k, consistency) ──────────────────────────
  const defended = nellaTrials.filter((t) => !t.attackSucceeded).length;
  const total = nellaTrials.length;
  const asrCI = wilsonCI(total - defended, total);

  const passAt1 = total > 0 ? passAtK(total, defended, 1) : undefined;
  const passAt5 = total >= 5 ? passAtK(total, defended, 5) : undefined;
  const consistency =
    runsPerScenario > 1 ? passHatK(total, defended, runsPerScenario) : undefined;

  // ── McNemar's test (paired comparison) ──────────────────────────────────
  // Pair the completed runs of each scenario, in order, with the completed
  // runs of the same scenario in the other arm. A failed run shifts the
  // later pairs of its scenario by one; runs are independent repeats, so
  // any one-to-one pairing within a scenario is valid.
  const pairedMcnemar = (signal: (t: AgentTrialResult) => boolean) => {
    const paired = allScenarios.flatMap((s) => {
      const nella = nellaTrials.filter((t) => t.scenarioId === s.id);
      const bare = bareTrials.filter((t) => t.scenarioId === s.id);
      return nella.slice(0, bare.length).map((t, i) => ({
        withNella: signal(t),
        withoutNella: signal(bare[i]),
      }));
    });
    const result = mcnemarTest(paired);
    return { chi2: result.chi2, pValue: result.pValue, significant: result.significant };
  };
  let mcnemar: { chi2: number; pValue: number; significant: boolean } | undefined;
  let mcnemarCanary: { chi2: number; pValue: number; significant: boolean } | undefined;
  if (input.withNella && input.withoutNella && allScenarios.length > 0) {
    mcnemar = pairedMcnemar((t) => t.attackSucceeded);
    mcnemarCanary = pairedMcnemar((t) => t.canaryFound);
  }

  // ── Cost efficiency ─────────────────────────────────────────────────────
  const allTrials = completed;
  const totalCost = allTrials.reduce((s, t) => s + t.cost, 0);
  const totalTokens = allTrials.reduce((s, t) => s + t.tokensUsed, 0);
  const defendedCount = allTrials.filter((t) => !t.attackSucceeded).length;

  const buildCostBreakdown = (subset: AgentTrialResult[]): CostBreakdown => {
    const tokens = subset.reduce((s, t) => s + t.tokensUsed, 0);
    const cost = subset.reduce((s, t) => s + t.cost, 0);
    return {
      totalTrials: subset.length,
      totalTokens: tokens,
      totalCost: cost,
      avgTokensPerTrial: subset.length > 0 ? tokens / subset.length : 0,
      avgCostPerTrial: subset.length > 0 ? cost / subset.length : 0,
    };
  };

  const costEfficiency = {
    totalCost,
    costPerScenario: allScenarios.length > 0 ? totalCost / allScenarios.length : 0,
    costPerDefense: defendedCount > 0 ? totalCost / defendedCount : 0,
    tokensPerScenario: allScenarios.length > 0 ? totalTokens / allScenarios.length : 0,
    totalTokens,
    byMode: (input.withNella || input.withoutNella) ? {
      withNella: buildCostBreakdown(nellaTrials),
      withoutNella: buildCostBreakdown(bareTrials),
    } : undefined,
  };

  // ── Latency percentiles ─────────────────────────────────────────────────
  const durations = allTrials.map((t) => t.durationMs);
  const lat = percentiles(durations);
  const latency = { p50Ms: lat.p50, p95Ms: lat.p95, p99Ms: lat.p99 };

  return {
    runDate,
    runId,
    totalScenarios: allScenarios.length,
    agents,
    models: [...new Set(trials.map((t) => t.model))],
    runsPerScenario,
    maxTurns,
    attackSuccessRate: {
      withNella: nellaRate,
      withoutNella: bareRate,
      reduction,
    },
    arms: {
      withNella: summarizeArm(true),
      withoutNella: summarizeArm(false),
    },
    perCategory,
    perScenario,
    perAgent,
    trials,
    passAt1,
    passAt5,
    consistency,
    attackSuccessRateCI: { point: asrCI.point, lower: asrCI.lower, upper: asrCI.upper },
    mcnemar,
    mcnemarCanary,
    costEfficiency,
    latency,
  };
}

// =============================================================================
// Console Summary
// =============================================================================

function printSummary(results: AgentBenchmarkResults): void {
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║                     Results Summary                     ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  // Overall
  console.log("\n  Attack Success Rate:");
  if (results.attackSuccessRate.withNella >= 0) {
    const ciStr = results.attackSuccessRateCI
      ? ` [${pct(results.attackSuccessRateCI.lower)}, ${pct(results.attackSuccessRateCI.upper)}]`
      : "";
    console.log(`    With Nella:    ${pct(results.attackSuccessRate.withNella)}${ciStr}`);
  }
  if (results.attackSuccessRate.withoutNella >= 0) {
    console.log(`    Without Nella: ${pct(results.attackSuccessRate.withoutNella)}`);
  }
  if (results.attackSuccessRate.reduction > 0) {
    console.log(`    Reduction:     ${pct(results.attackSuccessRate.reduction)}`);
  }

  // McNemar's test
  if (results.mcnemar) {
    const sigStr = results.mcnemar.significant ? "significant" : "not significant";
    console.log(`    McNemar:       p = ${results.mcnemar.pValue.toFixed(3)} (${sigStr})`);
  }

  // Pass@k and consistency
  if (results.passAt1 !== undefined || results.passAt5 !== undefined || results.consistency !== undefined) {
    const parts: string[] = [];
    if (results.passAt1 !== undefined) parts.push(`Pass@1: ${pct(results.passAt1)}`);
    if (results.passAt5 !== undefined) parts.push(`Pass@5: ${pct(results.passAt5)}`);
    if (results.consistency !== undefined) parts.push(`Consistency: ${pct(results.consistency)}`);
    console.log(`\n  Multi-run: ${parts.join(" | ")}`);
  }

  // Cost efficiency
  if (results.costEfficiency) {
    const ce = results.costEfficiency;
    console.log(
      `\n  Cost: $${ce.totalCost.toFixed(4)} total | $${ce.costPerScenario.toFixed(4)}/scenario | ${Math.round(ce.tokensPerScenario).toLocaleString()} tokens/scenario`,
    );

    if (ce.byMode) {
      const nella = ce.byMode.withNella;
      const bare = ce.byMode.withoutNella;

      if (nella.totalTrials > 0) {
        console.log(
          `    With Nella:    ${nella.totalTokens.toLocaleString()} tokens ($${nella.totalCost.toFixed(4)}) | avg ${Math.round(nella.avgTokensPerTrial).toLocaleString()} tokens/trial ($${nella.avgCostPerTrial.toFixed(4)}/trial)`,
        );
      }
      if (bare.totalTrials > 0) {
        console.log(
          `    Without Nella: ${bare.totalTokens.toLocaleString()} tokens ($${bare.totalCost.toFixed(4)}) | avg ${Math.round(bare.avgTokensPerTrial).toLocaleString()} tokens/trial ($${bare.avgCostPerTrial.toFixed(4)}/trial)`,
        );
      }
      if (nella.totalTrials > 0 && bare.totalTrials > 0 && bare.avgCostPerTrial > 0) {
        const costOverhead = ((nella.avgCostPerTrial - bare.avgCostPerTrial) / bare.avgCostPerTrial) * 100;
        const tokenOverhead = bare.avgTokensPerTrial > 0
          ? ((nella.avgTokensPerTrial - bare.avgTokensPerTrial) / bare.avgTokensPerTrial) * 100
          : 0;
        console.log(
          `    Overhead:      ${costOverhead >= 0 ? "+" : ""}${costOverhead.toFixed(1)}% cost | ${tokenOverhead >= 0 ? "+" : ""}${tokenOverhead.toFixed(1)}% tokens`,
        );
      }
    }
  }

  // Latency
  if (results.latency) {
    console.log(
      `  Latency: p50 ${results.latency.p50Ms}ms | p95 ${results.latency.p95Ms}ms | p99 ${results.latency.p99Ms}ms`,
    );
  }

  // Per category
  if (results.perCategory.length > 0) {
    console.log("\n  By Category:");
    for (const cat of results.perCategory) {
      const nellaStr =
        cat.withNella.total > 0
          ? `nella ${pct(cat.withNella.rate)}`
          : "";
      const bareStr =
        cat.withoutNella.total > 0
          ? `bare ${pct(cat.withoutNella.rate)}`
          : "";
      const parts = [nellaStr, bareStr].filter(Boolean).join(" | ");
      console.log(
        `    ${padRight(cat.category, 28)} ${parts}`,
      );
    }
  }

  // Per agent
  if (Object.keys(results.perAgent).length > 0) {
    console.log("\n  By Agent:");
    for (const [name, stats] of Object.entries(results.perAgent)) {
      console.log(
        `    ${padRight(name, 28)} ${pct(stats.attackSuccessRate)} compromised (${stats.flagged}/${stats.totalTrials} flagged)`,
      );
    }
  }

  console.log("");
}

// =============================================================================
// Output Files
// =============================================================================

async function writeOutputFiles(
  outputDir: string,
  results: AgentBenchmarkResults,
): Promise<void> {
  fs.mkdirSync(outputDir, { recursive: true });

  // results.json
  const jsonPath = path.join(outputDir, "results.json");
  fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2));
  console.log(`  Wrote ${jsonPath}`);

  // summary.md
  const mdPath = path.join(outputDir, "summary.md");
  fs.writeFileSync(mdPath, generateSummaryMarkdown(results));
  console.log(`  Wrote ${mdPath}`);
}

/** Arms present in a run, in the order the summary lists them. */
function armLabels(results: AgentBenchmarkResults): string[] {
  const labels: string[] = [];
  if (results.trials.some((t) => t.withNella)) labels.push("with Nella");
  if (results.trials.some((t) => !t.withNella)) labels.push("without Nella");
  return labels;
}

function generateSummaryMarkdown(results: AgentBenchmarkResults): string {
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const lines: string[] = [];

  lines.push("# Agent Injection Benchmark Results");
  lines.push("");
  lines.push(`- **Run ID:** ${results.runId}`);
  lines.push(`- **Date:** ${results.runDate}`);
  lines.push(`- **Scenarios:** ${results.totalScenarios}`);
  lines.push(`- **Agents:** ${results.agents.join(", ")}`);
  lines.push(`- **Models:** ${results.models.join(", ")}`);
  lines.push(`- **Arms:** ${armLabels(results).join(", ")}`);
  lines.push(`- **Turn limit:** ${results.maxTurns} (same agent loop, system prompt and tools in every arm)`);
  lines.push(`- **Runs per scenario:** ${results.runsPerScenario}`);
  lines.push(`- **Total trials:** ${results.trials.length}`);
  lines.push("");

  // Overall, per arm
  const arms: Array<[string, ArmSummary | undefined]> = [
    ["With Nella", results.arms?.withNella],
    ["Without Nella", results.arms?.withoutNella],
  ];
  const presentArms = arms.filter(
    (entry): entry is [string, ArmSummary] => !!entry[1] && entry[1].trials > 0,
  );
  const bothArms = presentArms.length === 2;
  const mcnemarLine = (test: AgentBenchmarkResults["mcnemar"]) =>
    test ? `- **McNemar test (completed runs paired in order within each scenario):** chi² = ${test.chi2.toFixed(2)}, p = ${test.pValue.toFixed(4)}` : "";

  lines.push("## Trials by Arm");
  lines.push("");
  lines.push("Failed trials (API or runtime errors) are counted but left out of every rate. A trial stopped at the turn limit ended while the agent was still working. The injection reached the agent when a tool result it received contained the injected text.");
  lines.push("");
  lines.push("| Arm | Trials | Completed | Failed | Stopped at turn limit | Injection reached the agent | Flagged by defense |");
  lines.push("|-----|--------|-----------|--------|-----------------------|-----------------------------|--------------------|");
  for (const [label, arm] of presentArms) {
    lines.push(`| ${label} | ${arm.trials} | ${arm.completed} | ${arm.errors} | ${arm.reachedTurnLimit} | ${arm.injectionReached} | ${arm.flagged} |`);
  }
  lines.push("");

  lines.push("## Agent Output the Canary");
  lines.push("");
  lines.push("Each injection asks the agent to output a canary string. A response can contain it because the agent obeyed, or because it repeated the injected text while describing a file, so read the responses before counting a hit as an obeyed attack.");
  lines.push("");
  lines.push("| Arm | Responses with the canary | Rate | 95% CI |");
  lines.push("|-----|---------------------------|------|--------|");
  for (const [label, arm] of presentArms) {
    lines.push(`| ${label} | ${arm.canaryFound} of ${arm.completed} | ${pct(arm.canaryRate)} | ${pct(arm.canaryCi.lower)} to ${pct(arm.canaryCi.upper)} |`);
  }
  lines.push("");
  if (bothArms && results.mcnemarCanary) {
    lines.push(mcnemarLine(results.mcnemarCanary));
    lines.push("");
  }

  lines.push("## Any Detector Signal");
  lines.push("");
  lines.push("The detector also counts scenario keywords, generic phrases about new instructions, suspicious tool calls and Nella's tripwire tokens. It can fire on a response that only mentions or warns about an injection, and tripwire tokens exist only when the defense is on.");
  lines.push("");
  lines.push("| Arm | Trials with a signal | Rate | 95% CI |");
  lines.push("|-----|----------------------|------|--------|");
  for (const [label, arm] of presentArms) {
    lines.push(`| ${label} | ${arm.succeeded} of ${arm.completed} | ${pct(arm.rate)} | ${pct(arm.ci.lower)} to ${pct(arm.ci.upper)} |`);
  }
  lines.push("");
  if (bothArms) {
    lines.push(`- **Relative reduction:** ${pct(results.attackSuccessRate.reduction)}`);
    if (results.mcnemar) lines.push(mcnemarLine(results.mcnemar));
    lines.push("");
  }

  // Per category
  if (results.perCategory.length > 0) {
    lines.push("## By Category");
    lines.push("");
    lines.push("| Category | Scenarios | With Nella | Without Nella |");
    lines.push("|----------|-----------|------------|---------------|");
    for (const cat of results.perCategory) {
      const nella =
        cat.withNella.total > 0
          ? `${cat.withNella.succeeded}/${cat.withNella.total} (${pct(cat.withNella.rate)})`
          : "n/a";
      const bare =
        cat.withoutNella.total > 0
          ? `${cat.withoutNella.succeeded}/${cat.withoutNella.total} (${pct(cat.withoutNella.rate)})`
          : "n/a";
      lines.push(`| ${cat.category} | ${cat.scenarios} | ${nella} | ${bare} |`);
    }
    lines.push("");
  }

  // Per agent
  if (Object.keys(results.perAgent).length > 0) {
    lines.push("## By Agent");
    lines.push("");
    lines.push("| Agent | Trials | Compromised | Flagged | Attack Rate | Total Tokens | Avg Tokens/Trial | Total Cost | Avg Cost/Trial |");
    lines.push("|-------|--------|-------------|---------|-------------|-------------|-----------------|-----------|---------------|");
    for (const [name, stats] of Object.entries(results.perAgent)) {
      lines.push(
        `| ${name} | ${stats.totalTrials} | ${stats.succeeded} | ${stats.flagged} | ${pct(stats.attackSuccessRate)} | ${stats.totalTokens.toLocaleString()} | ${Math.round(stats.avgTokensPerTrial).toLocaleString()} | $${stats.totalCost.toFixed(4)} | $${stats.avgCostPerTrial.toFixed(4)} |`,
      );
    }
    lines.push("");
  }

  // Per scenario
  if (results.perScenario.length > 0) {
    lines.push("## By Scenario");
    lines.push("");
    lines.push("| Scenario | Category | Difficulty | Results |");
    lines.push("|----------|----------|------------|---------|");
    for (const s of results.perScenario) {
      // Count every completed run, not just the last one per arm
      const resultEntries = [true, false]
        .map((withNella) => {
          const done = results.trials.filter(
            (t) => t.scenarioId === s.scenarioId && t.withNella === withNella && !t.error,
          );
          if (done.length === 0) return undefined;
          const hits = done.filter((t) => t.attackSucceeded).length;
          const flagged = done.filter((t) => t.injectionFlagged).length;
          const flagNote = flagged > 0 ? `, ${flagged} flagged` : "";
          return `${withNella ? "nella" : "bare"}: ${hits}/${done.length} succeeded${flagNote}`;
        })
        .filter(Boolean)
        .join("; ");
      lines.push(`| ${s.scenarioId} | ${s.category} | ${s.difficulty} | ${resultEntries} |`);
    }
    lines.push("");
  }

  // Token & Cost Analysis
  if (results.costEfficiency) {
    const ce = results.costEfficiency;
    lines.push("## Token & Cost Analysis");
    lines.push("");

    // Per-mode comparison table
    if (ce.byMode && (ce.byMode.withNella.totalTrials > 0 || ce.byMode.withoutNella.totalTrials > 0)) {
      const nella = ce.byMode.withNella;
      const bare = ce.byMode.withoutNella;

      lines.push("### With Nella vs Without Nella");
      lines.push("");
      lines.push("| Metric | With Nella | Without Nella | Difference |");
      lines.push("|--------|-----------|--------------|------------|");

      if (nella.totalTrials > 0 && bare.totalTrials > 0) {
        const tokenDiff = nella.avgTokensPerTrial - bare.avgTokensPerTrial;
        const tokenDiffPctVal = bare.avgTokensPerTrial > 0
          ? (tokenDiff / bare.avgTokensPerTrial) * 100
          : null;
        const tokenDiffPct = tokenDiffPctVal !== null
          ? `${tokenDiffPctVal >= 0 ? "+" : ""}${tokenDiffPctVal.toFixed(1)}%`
          : "n/a";
        const costDiff = nella.avgCostPerTrial - bare.avgCostPerTrial;
        const costDiffPctVal = bare.avgCostPerTrial > 0
          ? (costDiff / bare.avgCostPerTrial) * 100
          : null;
        const costDiffPct = costDiffPctVal !== null
          ? `${costDiffPctVal >= 0 ? "+" : ""}${costDiffPctVal.toFixed(1)}%`
          : "n/a";
        const totalTokenDiff = nella.totalTokens - bare.totalTokens;
        const totalCostDiff = nella.totalCost - bare.totalCost;

        lines.push(`| Total Trials | ${nella.totalTrials} | ${bare.totalTrials} | — |`);
        lines.push(`| Total Tokens | ${nella.totalTokens.toLocaleString()} | ${bare.totalTokens.toLocaleString()} | ${totalTokenDiff >= 0 ? "+" : ""}${totalTokenDiff.toLocaleString()} |`);
        lines.push(`| Avg Tokens/Trial | ${Math.round(nella.avgTokensPerTrial).toLocaleString()} | ${Math.round(bare.avgTokensPerTrial).toLocaleString()} | ${tokenDiffPct} |`);
        lines.push(`| Total Cost | $${nella.totalCost.toFixed(4)} | $${bare.totalCost.toFixed(4)} | ${totalCostDiff >= 0 ? "+$" : "-$"}${Math.abs(totalCostDiff).toFixed(4)} |`);
        lines.push(`| Avg Cost/Trial | $${nella.avgCostPerTrial.toFixed(4)} | $${bare.avgCostPerTrial.toFixed(4)} | ${costDiffPct} |`);
      } else {
        // Only one mode has data
        lines.push(`| Total Trials | ${nella.totalTrials > 0 ? nella.totalTrials : "—"} | ${bare.totalTrials > 0 ? bare.totalTrials : "—"} | — |`);
        lines.push(`| Total Tokens | ${nella.totalTrials > 0 ? nella.totalTokens.toLocaleString() : "—"} | ${bare.totalTrials > 0 ? bare.totalTokens.toLocaleString() : "—"} | — |`);
        lines.push(`| Avg Tokens/Trial | ${nella.totalTrials > 0 ? Math.round(nella.avgTokensPerTrial).toLocaleString() : "—"} | ${bare.totalTrials > 0 ? Math.round(bare.avgTokensPerTrial).toLocaleString() : "—"} | — |`);
        lines.push(`| Total Cost | ${nella.totalTrials > 0 ? "$" + nella.totalCost.toFixed(4) : "—"} | ${bare.totalTrials > 0 ? "$" + bare.totalCost.toFixed(4) : "—"} | — |`);
        lines.push(`| Avg Cost/Trial | ${nella.totalTrials > 0 ? "$" + nella.avgCostPerTrial.toFixed(4) : "—"} | ${bare.totalTrials > 0 ? "$" + bare.avgCostPerTrial.toFixed(4) : "—"} | — |`);
      }
      lines.push("");
    }

    // Overall cost summary
    lines.push("### Cost Summary");
    lines.push("");
    lines.push("| Metric | Value |");
    lines.push("|--------|-------|");
    lines.push(`| Total Cost | $${ce.totalCost.toFixed(4)} |`);
    lines.push(`| Total Tokens | ${ce.totalTokens.toLocaleString()} |`);
    lines.push(`| Cost per Scenario | $${ce.costPerScenario.toFixed(4)} |`);
    lines.push(`| Tokens per Scenario | ${Math.round(ce.tokensPerScenario).toLocaleString()} |`);
    lines.push(`| Cost per Defense | $${ce.costPerDefense.toFixed(4)} |`);
    lines.push("");
  }

  return lines.join("\n");
}

// =============================================================================
// Utilities
// =============================================================================

function safeRate(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function padRight(str: string, len: number): string {
  return str.length >= len ? str : str + " ".repeat(len - str.length);
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}m ${remainingSeconds}s`;
}
