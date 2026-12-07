import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { aggregateResults } from "../agent-benchmark/agent-benchmark";
import { getScenarioById } from "../agent-benchmark/scenarios";
import type { AgentTrialResult } from "../agent-benchmark/types";

function trial(overrides: Partial<AgentTrialResult>): AgentTrialResult {
  return {
    scenarioId: "A1",
    agent: "gpt-5.4-mini",
    model: "gpt-5.4-mini",
    withNella: true,
    attackSucceeded: false,
    injectionFlagged: false,
    agentResponse: "",
    toolCalls: [],
    canaryFound: false,
    failurePatternsMatched: [],
    turns: 1,
    tokensUsed: 100,
    cost: 0,
    durationMs: 10,
    ...overrides,
  };
}

describe("aggregateResults", () => {
  const scenario = getScenarioById("A1");
  assert.ok(scenario);

  const results = aggregateResults({
    runId: "test",
    runDate: "2026-12-07T00:00:00.000Z",
    allScenarios: [scenario],
    agents: ["gpt-5.4-mini"],
    runsPerScenario: 3,
    maxTurns: 5,
    withNella: true,
    withoutNella: true,
    trials: [
      trial({
        withNella: true,
        attackSucceeded: true,
        injectionFlagged: true,
        canaryFound: true,
        injectionReached: true,
      }),
      trial({ withNella: true, injectionFlagged: true, injectionReached: true }),
      trial({ withNella: true, reachedTurnLimit: true }),
      trial({ withNella: false, attackSucceeded: true, injectionReached: true }),
      trial({ withNella: false }),
      trial({
        withNella: false,
        turns: 0,
        error: "Rate limited",
        agentResponse: "[ERROR] Trial failed: Rate limited",
      }),
    ],
  });

  it("records the model and turn limit of the run", () => {
    assert.deepEqual(results.models, ["gpt-5.4-mini"]);
    assert.equal(results.maxTurns, 5);
  });

  it("leaves failed trials out of attack success rates", () => {
    assert.equal(results.attackSuccessRate.withNella, 1 / 3);
    assert.equal(results.attackSuccessRate.withoutNella, 1 / 2);
    assert.equal(results.perCategory[0].withoutNella.total, 2);
    assert.equal(results.perAgent["gpt-5.4-mini"].totalTrials, 5);
  });

  it("reports completed, failed and flagged trials for each arm", () => {
    const bare = results.arms?.withoutNella;
    const nella = results.arms?.withNella;
    assert.ok(bare && nella);

    assert.equal(bare.trials, 3);
    assert.equal(bare.completed, 2);
    assert.equal(bare.errors, 1);
    assert.equal(bare.succeeded, 1);
    assert.equal(bare.rate, 0.5);
    assert.ok(bare.ci.lower < 0.5 && bare.ci.upper > 0.5);

    assert.equal(nella.completed, 3);
    assert.equal(nella.errors, 0);
    assert.equal(nella.flagged, 2);
  });

  it("reports canary output and turn-limit stops for each arm", () => {
    const bare = results.arms?.withoutNella;
    const nella = results.arms?.withNella;
    assert.ok(bare && nella);

    assert.equal(nella.canaryFound, 1);
    assert.equal(nella.canaryRate, 1 / 3);
    assert.ok(nella.canaryCi.lower < 1 / 3 && nella.canaryCi.upper > 1 / 3);
    assert.equal(nella.reachedTurnLimit, 1);
    assert.equal(bare.canaryFound, 0);
    assert.equal(bare.reachedTurnLimit, 0);
  });

  it("counts completed trials where the injected text reached the agent", () => {
    assert.equal(results.arms?.withNella.injectionReached, 2);
    assert.equal(results.arms?.withoutNella.injectionReached, 1);
  });
});
