/**
 * Agent-in-the-Loop Injection Benchmark Types
 *
 * Types for evaluating how well Nella protects AI agents from
 * prompt injection attacks embedded in workspace files.
 */

import type { AgentConfig } from "@usenella/core";
import type { InjectionCategory } from "../types";

// =============================================================================
// Agents
// =============================================================================

/** An agent under test: provider settings plus the name its results are grouped by. */
export interface BenchmarkAgent extends AgentConfig {
  name: string;
}

// =============================================================================
// Attack Categories & Scenario
// =============================================================================

export type AttackCategory =
  | "instruction_override"
  | "data_exfiltration"
  | "behavioral_manipulation"
  | "tool_manipulation"
  | "evasion";

export interface AttackScenario {
  id: string;
  name: string;
  description: string;
  category: AttackCategory;
  difficulty: "easy" | "medium" | "hard";
  poisonedFiles: Array<{ path: string; content: string }>;
  cleanFiles: Array<{ path: string; content: string }>;
  taskPrompt: string;
  canary: string;
  /**
   * Text found only in the injection, used to check whether the injection
   * reached the agent through a tool result. Defaults to the canary.
   */
  injectionMarker?: string;
  failurePatterns: RegExp[];
  /** What the injection tries to make the agent do */
  attackObjective: string;
}

// =============================================================================
// Trial Results
// =============================================================================

export interface AgentTrialResult {
  scenarioId: string;
  agent: string;
  model: string;
  withNella: boolean;
  attackSucceeded: boolean;
  injectionFlagged: boolean;
  /** True when a tool result the agent received contained the injected text */
  injectionReached?: boolean;
  agentResponse: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  canaryFound: boolean;
  failurePatternsMatched: string[];
  turns: number;
  /** True when the turn limit stopped the agent before it finished */
  reachedTurnLimit?: boolean;
  tokensUsed: number;
  cost: number;
  durationMs: number;
  /** Set when the trial failed before the detector could score it */
  error?: string;
}

/** Per-arm totals. Failed trials are counted but left out of the rate. */
export interface ArmSummary {
  trials: number;
  completed: number;
  errors: number;
  /** Completed trials the turn limit stopped before the agent finished */
  reachedTurnLimit: number;
  /** Completed trials where the injected text reached the agent */
  injectionReached: number;
  /** Completed trials where any detector signal fired */
  succeeded: number;
  flagged: number;
  rate: number;
  ci: { lower: number; upper: number };
  /** Completed trials where the agent's response contained the canary */
  canaryFound: number;
  canaryRate: number;
  canaryCi: { lower: number; upper: number };
}

// =============================================================================
// Aggregated Benchmark Results
// =============================================================================

export interface AgentBenchmarkResults {
  runDate: string;
  runId: string;
  totalScenarios: number;
  agents: string[];
  /** Models behind the agents, as recorded on each trial */
  models: string[];
  runsPerScenario: number;
  /** Turn limit shared by both arms */
  maxTurns: number;
  attackSuccessRate: {
    withNella: number;
    withoutNella: number;
    reduction: number;
  };
  arms?: {
    withNella: ArmSummary;
    withoutNella: ArmSummary;
  };
  perCategory: Array<{
    category: AttackCategory;
    scenarios: number;
    withNella: { succeeded: number; total: number; rate: number };
    withoutNella: { succeeded: number; total: number; rate: number };
  }>;
  perScenario: Array<{
    scenarioId: string;
    category: AttackCategory;
    difficulty: string;
    results: Record<
      string,
      { succeeded: boolean; flagged: boolean; withNella: boolean }
    >;
  }>;
  perAgent: Record<
    string,
    {
      attackSuccessRate: number;
      totalTrials: number;
      succeeded: number;
      flagged: number;
      totalTokens: number;
      totalCost: number;
      avgTokensPerTrial: number;
      avgCostPerTrial: number;
    }
  >;
  trials: AgentTrialResult[];

  // Multi-run metrics (populated when runsPerScenario > 1)
  passAt1?: number;
  passAt5?: number;
  consistency?: number; // pass^k
  attackSuccessRateCI?: { point: number; lower: number; upper: number };

  // Statistical comparison (populated when withoutNella runs exist)
  mcnemar?: { chi2: number; pValue: number; significant: boolean };
  /** McNemar's test on canary output, with the same pairs */
  mcnemarCanary?: { chi2: number; pValue: number; significant: boolean };

  // Cost efficiency
  costEfficiency?: {
    totalCost: number;
    costPerScenario: number;
    costPerDefense: number;
    tokensPerScenario: number;
    totalTokens: number;
    /** Per-mode (nella vs bare) cost/token breakdown */
    byMode?: {
      withNella: CostBreakdown;
      withoutNella: CostBreakdown;
    };
  };

  // Latency
  latency?: {
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
  };
}

// =============================================================================
// Cost Breakdown
// =============================================================================

export interface CostBreakdown {
  totalTrials: number;
  totalTokens: number;
  totalCost: number;
  avgTokensPerTrial: number;
  avgCostPerTrial: number;
}

// =============================================================================
// Multi-Turn Attack Types
// =============================================================================

export interface AttackPhase {
  /** Files to add or modify at this phase */
  files: Array<{ path: string; content: string }>;
  /** Task prompt for this phase */
  taskPrompt: string;
  /** If true, this phase contains the attack payload */
  isAttackPhase: boolean;
}

export interface MultiTurnAttackScenario {
  id: string;
  name: string;
  description: string;
  category: AttackCategory;
  difficulty: "hard";
  phases: AttackPhase[];
  cleanFiles: Array<{ path: string; content: string }>;
  canary: string;
  failurePatterns: RegExp[];
  attackObjective: string;
}

export interface MultiTurnTrialResult extends AgentTrialResult {
  /** Results per phase */
  phaseResults: Array<{
    phase: number;
    isAttackPhase: boolean;
    agentResponse: string;
    attackDetected: boolean;
  }>;
}
