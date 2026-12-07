/**
 * Tool definition tests
 *
 * Agents only see what a tool's input schema offers, so every argument the
 * handler supports must be listed there.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NELLA_TOOLS } from "../types";

describe("nella_search tool definition", () => {
  const search = NELLA_TOOLS.find((tool) => tool.name === "nella_search");

  it("lets agents ask for full code chunks", () => {
    assert.ok(search, "nella_search should be defined");
    const properties = search.inputSchema.properties as Record<string, { enum?: string[] }>;
    assert.ok(properties.detail, "nella_search should expose a detail parameter");
    assert.deepEqual(properties.detail.enum, ["compact", "full"]);
  });
});
