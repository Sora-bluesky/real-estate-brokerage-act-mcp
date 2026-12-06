import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const { handleRequest, createServer } = vi.hoisted(() => ({
  handleRequest: vi.fn(),
  createServer: vi.fn(() => ({ connect: vi.fn() })),
}));
vi.mock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
  StreamableHTTPServerTransport: class { handleRequest = handleRequest; },
}));
vi.mock("../../src/server.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/server.js")>()),
  createServer,
}));

import handler from "../../api/mcp.js";

function makeResponse() {
  return {
    status: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
    end: vi.fn(),
  };
}

function makeRequest(
  method: string,
  body?: unknown,
  origin?: string,
): VercelRequest {
  const headers = origin ? { origin } : {};
  return { method, headers, body } as unknown as VercelRequest;
}

function allowOriginHeader(res: ReturnType<typeof makeResponse>) {
  const call = res.setHeader.mock.calls.find(
    ([name]) => name === "Access-Control-Allow-Origin",
  );
  return call?.[1];
}

describe("MCP HTTP handler", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["GET", "DELETE", "PUT"])("rejects %s with 405 without opening a transport", async (method) => {
    handleRequest.mockClear();
    const res = makeResponse();
    await handler(makeRequest(method), res as unknown as VercelResponse);
    expect(res.status).toHaveBeenCalledWith(405);
    expect(res.setHeader).toHaveBeenCalledWith("Allow", "POST, OPTIONS");
    expect(res.end).toHaveBeenCalled();
    expect(handleRequest).not.toHaveBeenCalled();
  });

  it("answers OPTIONS with 204", async () => {
    const res = makeResponse();
    await handler(makeRequest("OPTIONS"), res as unknown as VercelResponse);
    expect(res.status).toHaveBeenCalledWith(204);
    expect(handleRequest).not.toHaveBeenCalled();
  });

  it("passes POST to the transport", async () => {
    handleRequest.mockClear();
    const res = makeResponse();
    const req = makeRequest("POST", { jsonrpc: "2.0" });
    await handler(req, res as unknown as VercelResponse);
    expect(handleRequest).toHaveBeenCalledWith(req, res, req.body);
    expect(createServer).toHaveBeenCalledWith({
      maxLawUpdateChecks: 17,
      includeMetrics: false,
    });
    expect(res.status).not.toHaveBeenCalledWith(405);
  });

  it("echoes the default origin independently of the environment", async () => {
    vi.stubEnv("CORS_ORIGINS", undefined);
    const res = makeResponse();
    await handler(
      makeRequest("OPTIONS", undefined, "https://claude.ai"),
      res as unknown as VercelResponse,
    );
    expect(allowOriginHeader(res)).toBe("https://claude.ai");
  });

  it.each([
    "https://evil.example",
    "http://claude.ai",
    "http://attacker.claude.ai",
    "https://attacker.claude.ai",
  ])("sends no Access-Control-Allow-Origin for %s", async (origin) => {
    vi.stubEnv("CORS_ORIGINS", undefined);
    const res = makeResponse();
    await handler(
      makeRequest("OPTIONS", undefined, origin),
      res as unknown as VercelResponse,
    );
    expect(allowOriginHeader(res)).toBeUndefined();
  });
});

describe("vercel.json", () => {
  function hasStaticOrigin(config: {
    headers?: { source: string; headers: { key: string; value: string }[] }[];
  }) {
    return (config.headers ?? []).some((rule) =>
      rule.headers.some((h) => h.key.toLowerCase() === "access-control-allow-origin"),
    );
  }

  it("detects a lowercase static wildcard origin", () => {
    expect(hasStaticOrigin({
      headers: [{ source: "/api/(.*)", headers: [{ key: "access-control-allow-origin", value: "*" }] }],
    })).toBe(true);
  });

  it.each(["/api/:name", "/api/:path*", "/assets/:file"])("detects a static origin on %s", (source) => {
    expect(hasStaticOrigin({
      headers: [{ source, headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] }],
    })).toBe(true);
  });

  it("sets no static Access-Control-Allow-Origin in any headers rule", () => {
    expect(hasStaticOrigin(JSON.parse(readFileSync("vercel.json", "utf-8")))).toBe(false);
  });
});
