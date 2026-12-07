/**
 * AgentRunner provider settings tests
 *
 * The runner must hand every provider setting to the adapter, not only the
 * provider, model and key.
 */

import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { AgentRunner } from "../runner";
import type { McpToolHandler } from "../../mcp/handler";

const originalFetch = globalThis.fetch;

function stubFetch(urls: string[]): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    urls.push(String(input));
    const body = {
      id: "chatcmpl-test",
      model: "gpt-4.1-mini",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: "done" },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

describe("AgentRunner with azure-openai", () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("sends requests to the configured Azure deployment", async () => {
    const urls: string[] = [];
    stubFetch(urls);
    const handler = { getTools: () => [] } as unknown as McpToolHandler;

    const result = await new AgentRunner(handler).run({
      provider: "azure-openai",
      model: "gpt-4.1-mini",
      apiKey: "test-key",
      azureEndpoint: "https://example.openai.azure.com/",
      azureDeployment: "test-deployment",
      prompt: "hello",
      maxTurns: 1,
    });

    assert.equal(result.status, "completed", result.error);
    assert.equal(urls.length, 1);
    assert.match(
      urls[0],
      /^https:\/\/example\.openai\.azure\.com\/openai\/deployments\/test-deployment\/chat\/completions\?api-version=/,
    );
  });
});
