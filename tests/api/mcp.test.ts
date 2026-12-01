import { describe, expect, it, vi } from "vitest";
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

function makeRequest(method: string, body?: unknown): VercelRequest {
  return { method, headers: {}, body } as unknown as VercelRequest;
}

describe("MCP HTTP handler", () => {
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
    expect(createServer).toHaveBeenCalledWith({ maxLawUpdateChecks: 17 });
    expect(res.status).not.toHaveBeenCalledWith(405);
  });
});
