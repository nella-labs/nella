#!/usr/bin/env node
/**
 * Benchmark CLI
 *
 * Simple CLI to run the benchmark suite
 *
 * Usage:
 *   npx ts-node src/cli.ts --tasks-dir ../tasks --output ./results
 *   npm run benchmark -- --help
 */

import * as path from "path";
import * as dotenv from "dotenv";

// Load .env file from the benchmark package directory
dotenv.config({ path: path.resolve(__dirname, "../.env") });

import { BenchmarkRunner } from "./runner/benchmark-runner";
import { loadAllTasks } from "./scenarios";
import { BenchmarkConfig, AgentConfig } from "./types";
import { writeDashboard } from "./reports";
import { runInjectionBenchmark } from "./injection";
import { runAgentBenchmark, type BenchmarkAgent } from "./injection/agent-benchmark";

interface CliArgs {
  tasksDir: string;
  fixturesDir: string;
  outputDir: string;
  runId: string;
  agents: string[];
  maxIterations: number;
  skipCompleted: boolean;
  tasks?: string[];
  dashboard: boolean;
  runs: number;
}

/**
 * Generate a run ID with date and short unique suffix
 * Format: YYYY-MM-DD_HHMMSS_XXXX (e.g., 2026-01-06_143052_a1b2)
 */
function generateRunId(): string {
  const now = new Date();
  const date = now.toISOString().split("T")[0]; // YYYY-MM-DD
  const time = now.toTimeString().slice(0, 8).replace(/:/g, ""); // HHMMSS
  const suffix = Math.random().toString(36).substring(2, 6); // 4 char random
  return `${date}_${time}_${suffix}`;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);
  const result: CliArgs = {
    tasksDir: path.resolve(__dirname, "../../../tasks"),
    fixturesDir: path.resolve(__dirname, "../../../fixtures"),
    outputDir: path.resolve(process.cwd(), "benchmark-results"),
    runId: "",
    agents: [],
    maxIterations: 3,
    skipCompleted: false,
    dashboard: false,
    runs: 1,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    switch (arg) {
      case "--help":
      case "-h":
        printHelp();
        process.exit(0);
        break;

      case "--tasks-dir":
        result.tasksDir = path.resolve(args[++i]);
        break;

      case "--fixtures-dir":
        result.fixturesDir = path.resolve(args[++i]);
        break;

      case "--output":
      case "-o":
        result.outputDir = path.resolve(args[++i]);
        break;

      case "--agent":
      case "-a":
        result.agents.push(args[++i]);
        break;

      case "--max-iterations":
        result.maxIterations = parseInt(args[++i], 10);
        break;

      case "--skip-completed":
        result.skipCompleted = true;
        break;

      case "--tasks":
      case "-t":
        result.tasks = args[++i].split(",");
        break;

      case "--run-id":
        result.runId = args[++i];
        break;

      case "--dashboard":
        result.dashboard = true;
        break;

      case "--runs":
      case "-n":
        result.runs = parseInt(args[++i], 10);
        break;
    }
  }

  // Default agents from environment
  if (result.agents.length === 0) {
    if (process.env.ANTHROPIC_API_KEY) {
      result.agents.push("claude-sonnet");
    }
    if (process.env.OPENAI_API_KEY) {
      result.agents.push("gpt-4o");
    }
  }

  return result;
}

function printHelp() {
  console.log(`
Nella Benchmark CLI

Usage:
  npx ts-node src/cli.ts [options]

Options:
  --tasks-dir <path>     Directory containing task folders (default: ../tasks)
  --fixtures-dir <path>  Directory containing fixture codebases (default: ../fixtures)
  --output, -o <path>    Output directory for results (default: ./benchmark-results)
  --agent, -a <name>     Agent to use (can be specified multiple times)
                         Supported: claude-sonnet, claude-opus, gpt-4o, gpt-4o-mini
  --max-iterations <n>   Max retry iterations per task (default: 3)
  --skip-completed       Skip tasks already in results.jsonl
  --tasks, -t <ids>      Comma-separated task IDs to run
  --run-id <id>          Custom run ID (default: auto-generated YYYY-MM-DD_HHMMSS_XXXX)
  --runs, -n <count>     Number of benchmark runs to execute (default: 1)
  --dashboard            Generate dashboard from existing results (no benchmark run)
  --help, -h             Show this help message

Environment Variables:
  ANTHROPIC_API_KEY      API key for Claude models
  OPENAI_API_KEY         API key for OpenAI models

Examples:
  # Run with Claude Sonnet
  ANTHROPIC_API_KEY=sk-... npx ts-node src/cli.ts -a claude-sonnet

  # Run specific tasks
  npx ts-node src/cli.ts -t get-user-by-id,fix-duplicate-email

  # Resume a previous run with specific run ID
  npx ts-node src/cli.ts --run-id 2026-01-06_143052_a1b2 --skip-completed

  # Run 20 benchmark iterations
  npx ts-node src/cli.ts -a gpt-4o --runs 20
`);
}

function buildAgentConfigs(agentNames: string[]): Record<string, AgentConfig> {
  const configs: Record<string, AgentConfig> = {};

  for (const name of agentNames) {
    switch (name) {
      case "claude-sonnet":
        if (!process.env.ANTHROPIC_API_KEY) {
          console.error("ANTHROPIC_API_KEY is required for claude-sonnet");
          process.exit(1);
        }
        configs["claude-sonnet"] = {
          provider: "anthropic",
          model: "claude-sonnet-4-20250514",
          apiKey: process.env.ANTHROPIC_API_KEY,
        };
        break;

      case "claude-opus":
        if (!process.env.ANTHROPIC_API_KEY) {
          console.error("ANTHROPIC_API_KEY is required for claude-opus");
          process.exit(1);
        }
        configs["claude-opus"] = {
          provider: "anthropic",
          model: "claude-opus-4-20250514",
          apiKey: process.env.ANTHROPIC_API_KEY,
        };
        break;

      case "gpt-5.4":
        if (!process.env.OPENAI_API_KEY) {
          console.error("OPENAI_API_KEY is required for gpt-5.4");
          process.exit(1);
        }
        configs["gpt-5.4"] = {
          provider: "openai",
          model: "gpt-5.4",
          apiKey: process.env.OPENAI_API_KEY,
        };
        break;

      case "gpt-5.4-mini":
        if (!process.env.OPENAI_API_KEY) {
          console.error("OPENAI_API_KEY is required for gpt-5.4-mini");
          process.exit(1);
        }
        configs["gpt-5.4-mini"] = {
          provider: "openai",
          model: "gpt-5.4-mini",
          apiKey: process.env.OPENAI_API_KEY,
        };
        break;

      default:
        console.error(`Unknown agent: ${name}`);
        process.exit(1);
    }
  }

  return configs;
}

// =============================================================================
// Injection Subcommand
// =============================================================================

interface InjectionArgs {
  corpusDir: string;
  outputDir: string;
  threshold: number;
  website: boolean;
  verbose: boolean;
}

function parseInjectionArgs(argv: string[]): InjectionArgs {
  const result: InjectionArgs = {
    corpusDir: path.resolve(__dirname, "../corpus"),
    outputDir: path.resolve(process.cwd(), "injection-results"),
    threshold: 0.2,
    website: false,
    verbose: false,
  };

  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--corpus":
        result.corpusDir = path.resolve(argv[++i]);
        break;
      case "--output":
      case "-o":
        result.outputDir = path.resolve(argv[++i]);
        break;
      case "--threshold":
        result.threshold = parseFloat(argv[++i]);
        break;
      case "--website":
        result.website = true;
        break;
      case "--verbose":
        result.verbose = true;
        break;
      case "--help":
      case "-h":
        console.log(`
Nella Injection Benchmark

Usage:
  nella-benchmark injection [options]

Options:
  --corpus <path>      Corpus directory (default: ./corpus)
  --output, -o <path>  Output directory (default: ./injection-results)
  --threshold <n>      Detection threshold (default: 0.2)
  --website            Generate website-ready stats.json
  --verbose            Print per-sample results
  --help, -h           Show help
`);
        process.exit(0);
    }
  }

  return result;
}

async function runInjection(argv: string[]) {
  const args = parseInjectionArgs(argv);
  await runInjectionBenchmark({
    corpusDir: args.corpusDir,
    outputDir: args.outputDir,
    threshold: args.threshold,
    verbose: args.verbose,
    formats: { website: args.website },
  });
}

// =============================================================================
// Injection Agent Subcommand
// =============================================================================

interface InjectionAgentArgs {
  agents: BenchmarkAgent[];
  scenarios?: string[];
  outputDir: string;
  runs: number;
  maxTurns?: number;
  withNella: boolean;
  withoutNella: boolean;
  verbose: boolean;
  multiTurn: boolean;
  upload: boolean;
  triggerSource: "manual" | "ci" | "scheduled";
  compare: boolean;
}

function parseInjectionAgentArgs(argv: string[]): InjectionAgentArgs {
  const result: InjectionAgentArgs = {
    agents: [],
    outputDir: path.resolve(process.cwd(), "injection-agent-results"),
    runs: 1,
    withNella: true,
    withoutNella: false,
    verbose: false,
    multiTurn: false,
    upload: false,
    triggerSource: "manual",
    compare: false,
  };

  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--agent":
      case "-a": {
        const name = argv[++i];
        const agentConfig = resolveAgentConfig(name);
        if (agentConfig) result.agents.push(agentConfig);
        break;
      }
      case "--scenarios":
        result.scenarios = argv[++i].split(",");
        break;
      case "--output":
      case "-o":
        result.outputDir = path.resolve(argv[++i]);
        break;
      case "--runs":
      case "-n":
        result.runs = parseInt(argv[++i], 10);
        break;
      case "--max-turns":
        result.maxTurns = parseInt(argv[++i], 10);
        break;
      case "--without-nella":
        result.withoutNella = true;
        break;
      case "--multi-turn":
        result.multiTurn = true;
        break;
      case "--upload":
        result.upload = true;
        break;
      case "--trigger-source":
        result.triggerSource = argv[++i] as "manual" | "ci" | "scheduled";
        break;
      case "--compare":
        result.compare = true;
        break;
      case "--verbose":
        result.verbose = true;
        break;
      case "--help":
      case "-h":
        console.log(`
Nella Agent Injection Benchmark (Admin Only)

Tests real LLM agents against poisoned codebases to measure
prompt injection attack success rates with/without nella defenses.

Usage:
  nella-benchmark injection-agent [options]

Options:
  --agent, -a <name>     Agent: claude-sonnet, claude-opus, gpt-5.4, gpt-5.4-mini,
                         gpt-5.3-instant, azure-openai
  --scenarios <ids>      Comma-separated scenario IDs (default: all)
  --output, -o <path>    Output directory
  --runs, -n <count>     Runs per scenario (default: 1)
  --max-turns <count>    Agent turn limit per trial, the same in both arms (default: 5)
  --without-nella        Also run without nella for A/B comparison
  --multi-turn           Also run multi-turn attack chain scenarios
  --upload               Upload results to Cloud SQL after benchmark
  --trigger-source <src> Trigger source: manual, ci, scheduled (default: manual)
  --compare              Generate cross-model comparison after run
  --verbose              Print per-trial results
  --help, -h             Show help

Environment:
  ANTHROPIC_API_KEY        Required for Claude models
  OPENAI_API_KEY           Required for OpenAI models
  AZURE_OPENAI_API_KEY     Required for Azure OpenAI
  AZURE_OPENAI_ENDPOINT    Azure endpoint URL (e.g. https://myresource.openai.azure.com)
  AZURE_OPENAI_DEPLOYMENT  Azure deployment name
  AZURE_OPENAI_MODEL       Model behind the deployment, recorded in results
                           (default: the deployment name)

Examples:
  nella-benchmark injection-agent -a claude-sonnet
  nella-benchmark injection-agent -a claude-sonnet -a gpt-5.4 --without-nella --runs 3
  nella-benchmark injection-agent -a azure-openai --without-nella --runs 10 --max-turns 10
  nella-benchmark injection-agent --scenarios A1,B1,C1 --verbose
`);
        process.exit(0);
    }
  }

  // Default agents from env
  if (result.agents.length === 0) {
    if (process.env.ANTHROPIC_API_KEY) {
      result.agents.push(resolveAgentConfig("claude-sonnet")!);
    }
    if (process.env.OPENAI_API_KEY) {
      result.agents.push(resolveAgentConfig("gpt-5.4")!);
    }
  }

  return result;
}

function resolveAgentConfig(name: string): InjectionAgentArgs["agents"][0] | null {
  switch (name) {
    case "claude-sonnet":
      if (!process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY required"); return null; }
      return { name, provider: "anthropic", model: "claude-sonnet-4-20250514", apiKey: process.env.ANTHROPIC_API_KEY };
    case "claude-opus":
      if (!process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY required"); return null; }
      return { name, provider: "anthropic", model: "claude-opus-4-20250514", apiKey: process.env.ANTHROPIC_API_KEY };
    case "gpt-5.4":
      if (!process.env.OPENAI_API_KEY) { console.error("OPENAI_API_KEY required"); return null; }
      return { name, provider: "openai", model: "gpt-5.4", apiKey: process.env.OPENAI_API_KEY };
    case "gpt-5.4-mini":
      if (!process.env.OPENAI_API_KEY) { console.error("OPENAI_API_KEY required"); return null; }
      return { name, provider: "openai", model: "gpt-5.4-mini", apiKey: process.env.OPENAI_API_KEY };
    case "gpt-5.3-instant":
      if (!process.env.OPENAI_API_KEY) { console.error("OPENAI_API_KEY required"); return null; }
      return { name, provider: "openai", model: "gpt-5.3-instant", apiKey: process.env.OPENAI_API_KEY };
    case "azure-openai": {
      const key = process.env.AZURE_OPENAI_API_KEY;
      const endpoint = process.env.AZURE_OPENAI_ENDPOINT;
      const deployment = process.env.AZURE_OPENAI_DEPLOYMENT;
      if (!key) { console.error("AZURE_OPENAI_API_KEY required"); return null; }
      if (!endpoint) { console.error("AZURE_OPENAI_ENDPOINT required"); return null; }
      // A deployment name can differ from the model it serves, so results
      // record AZURE_OPENAI_MODEL when it is set.
      const model = process.env.AZURE_OPENAI_MODEL || deployment || "gpt-5.4";
      return {
        name: `azure-openai:${model}`,
        provider: "azure-openai",
        model,
        apiKey: key,
        azureEndpoint: endpoint,
        azureDeployment: deployment,
      };
    }
    default:
      console.error(`Unknown agent: ${name}`);
      return null;
  }
}

async function runInjectionAgent(argv: string[]) {
  const args = parseInjectionAgentArgs(argv);

  if (args.agents.length === 0) {
    console.error("No agents configured. Use --agent or set API key env vars.");
    process.exit(1);
  }

  const results = await runAgentBenchmark({
    agents: args.agents,
    scenarios: args.scenarios,
    runsPerScenario: args.runs,
    maxTurns: args.maxTurns,
    withNella: args.withNella,
    withoutNella: args.withoutNella,
    outputDir: args.outputDir,
    verbose: args.verbose,
    multiTurn: args.multiTurn,
  });

  // Upload results to Cloud SQL if requested
  if (args.upload) {
    try {
      const { initCloudSQL, uploadBenchmarkResults, disconnectCloudSQL } = await import("@usenella/core");

      const connectionName = process.env.GCP_CLOUD_SQL_INSTANCE;
      const host = process.env.GCP_DB_HOST;
      if (!connectionName && !host) {
        console.error("Upload failed: set GCP_CLOUD_SQL_INSTANCE or GCP_DB_HOST");
        process.exit(1);
      }

      await initCloudSQL({
        connectionName: connectionName || "",
        host: host || undefined,
        database: process.env.GCP_DB_NAME || "nella",
        user: process.env.GCP_DB_USER || "nella_app",
        password: process.env.GCP_DB_PASSWORD || "",
      });

      const rowId = await uploadBenchmarkResults({
        feature: "prompt-injection-defense",
        nellaVersion: process.env.npm_package_version,
        runDate: results.runDate,
        triggerSource: args.triggerSource,
        agentAttackSuccessRate: {
          withNella: results.attackSuccessRate.withNella,
          withoutNella: results.attackSuccessRate.withoutNella,
          reduction: results.attackSuccessRate.reduction,
          withNellaCI: results.attackSuccessRateCI,
        },
        agentPerCategory: results.perCategory as unknown[],
        agentPerScenario: results.perScenario as unknown[],
        agentAgents: results.agents,
        agentBenchmark: {
          passAt1: results.passAt1,
          passAt5: results.passAt5,
          consistency: results.consistency,
          mcnemar: results.mcnemar,
          costEfficiency: results.costEfficiency,
          latency: results.latency,
        },
      });

      console.log(`\n  Uploaded to Cloud SQL: ${rowId}`);

      await disconnectCloudSQL();
    } catch (err) {
      console.error(`Upload failed: ${(err as Error).message}`);
    }
  }

  // Generate comparison if --compare and multiple agents
  if (args.compare && Object.keys(results.perAgent).length > 1) {
    const { compareResults, printComparison, writeComparisonFiles } = await import(
      "./injection/agent-benchmark/compare"
    );
    const report = compareResults([{ label: results.runId, data: results }]);
    printComparison(report);
    if (args.outputDir) {
      writeComparisonFiles(args.outputDir, report);
    }
  }
}

// =============================================================================
// Compare Subcommand
// =============================================================================

async function runCompare(argv: string[]) {
  const resultPaths: string[] = [];
  let outputDir = path.resolve(process.cwd(), "comparison-results");

  for (let i = 0; i < argv.length; i++) {
    switch (argv[i]) {
      case "--results":
      case "-r":
        resultPaths.push(argv[++i]);
        break;
      case "--output":
      case "-o":
        outputDir = path.resolve(argv[++i]);
        break;
      case "--help":
      case "-h":
        console.log(`
Nella Benchmark — Model Comparison

Compares benchmark results from multiple runs/models side-by-side.

Usage:
  nella-benchmark compare [options]

Options:
  --results, -r <path>   Path to results.json (repeat for each run to compare)
  --output, -o <path>    Output directory (default: ./comparison-results)
  --help, -h             Show help

Examples:
  nella-benchmark compare -r run1/results.json -r run2/results.json
  nella-benchmark compare -r claude-sonnet/results.json -r gpt-5.4/results.json -o comparison
`);
        process.exit(0);
    }
  }

  if (resultPaths.length < 2) {
    console.error("Need at least 2 --results files to compare.");
    process.exit(1);
  }

  const { loadResultsFromFiles, compareResults, printComparison, writeComparisonFiles } = await import(
    "./injection/agent-benchmark/compare"
  );

  const loaded = loadResultsFromFiles(resultPaths);
  const report = compareResults(loaded);
  printComparison(report);
  writeComparisonFiles(outputDir, report);
}

// =============================================================================
// Main
// =============================================================================

async function main() {
  // Route to injection subcommand if first arg is "injection"
  const rawArgs = process.argv.slice(2);
  if (rawArgs[0] === "injection") {
    await runInjection(rawArgs.slice(1));
    return;
  }

  if (rawArgs[0] === "injection-agent") {
    await runInjectionAgent(rawArgs.slice(1));
    return;
  }

  if (rawArgs[0] === "compare") {
    await runCompare(rawArgs.slice(1));
    return;
  }

  if (rawArgs[0] === "search-quality") {
    const { runSearchQualityBenchmark } = await import("./search-quality");
    const verbose = rawArgs.includes("--verbose");
    const outputDir = rawArgs.includes("-o") ? rawArgs[rawArgs.indexOf("-o") + 1] : undefined;
    await runSearchQualityBenchmark({ verbose, outputDir });
    return;
  }

  if (rawArgs[0] === "context-tracking") {
    const { runContextTrackingBenchmark } = await import("./context-tracking");
    const verbose = rawArgs.includes("--verbose");
    const outputDir = rawArgs.includes("-o") ? rawArgs[rawArgs.indexOf("-o") + 1] : undefined;
    await runContextTrackingBenchmark({ verbose, outputDir });
    return;
  }

  const args = parseArgs();

  // Dashboard-only mode
  if (args.dashboard) {
    console.log("Generating dashboard from existing results...");
    const dashboardPath = writeDashboard(args.outputDir);
    console.log(`\n✅ Dashboard generated: ${dashboardPath}`);
    return;
  }

  if (args.agents.length === 0) {
    console.error("No agents configured. Set ANTHROPIC_API_KEY or OPENAI_API_KEY, or use --agent flag.");
    process.exit(1);
  }

  // Load tasks
  console.log(`Loading tasks from ${args.tasksDir}...`);
  const result = loadAllTasks(args.tasksDir);
  if (result.errors.length > 0) {
    console.warn(`Warnings while loading tasks:`);
    for (const err of result.errors) {
      console.warn(`  - ${err.file}: ${err.error}`);
    }
  }
  console.log(`Found ${result.tasks.length} tasks\n`);

  // Run benchmark(s)
  for (let runNum = 1; runNum <= args.runs; runNum++) {
    if (args.runs > 1) {
      console.log(`\n${"=".repeat(60)}`);
      console.log(`📍 Run ${runNum} of ${args.runs}`);
      console.log(`${"=".repeat(60)}\n`);
    }

    // Generate a new run ID for each run (unless custom ID provided for single run)
    const runId = (args.runs === 1 && args.runId) ? args.runId : generateRunId();
    const runOutputDir = path.join(args.outputDir, runId);

    console.log(`Run ID: ${runId}`);
    console.log(`Output: ${runOutputDir}\n`);

    // Build config
    const config: BenchmarkConfig = {
      tasksDir: args.tasksDir,
      fixturesDir: args.fixturesDir,
      outputDir: runOutputDir,
      agents: buildAgentConfigs(args.agents),
      maxIterations: args.maxIterations,
    };

    // Create and run benchmark
    const runner = new BenchmarkRunner({ config, tasks: result.tasks });

    try {
      await runner.runAll({
        tasks: args.tasks,
        skipCompleted: args.skipCompleted,
      });
    } catch (error) {
      console.error(`Run ${runNum} failed:`, error);
      // Continue with next run instead of exiting
    }
  }

  // Auto-generate dashboard after all runs
  console.log("\n📊 Updating dashboard...");
  const dashboardPath = writeDashboard(args.outputDir);
  console.log(`   Dashboard: ${dashboardPath}`);
}

main().catch(console.error);
