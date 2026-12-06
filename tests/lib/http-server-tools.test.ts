import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer, HTTP_SERVER_OPTIONS } from "../../src/server.js";

async function listToolNames(options = {}): Promise<string[]> {
  const server = createServer(options);
  const client = new Client({ name: "test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((t) => t.name);
}

describe("HTTP server tools", () => {
  it("does not offer get_metrics over public HTTP", async () => {
    const names = await listToolNames(HTTP_SERVER_OPTIONS);
    expect(names).not.toContain("get_metrics");
    expect(names).toContain("verify_citation");
  });

  it("keeps get_metrics for the default (stdio) server", async () => {
    expect(await listToolNames()).toContain("get_metrics");
  });
});
