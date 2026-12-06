import { describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const { invokeTool } = vi.hoisted(() => ({
  invokeTool: vi.fn(async () => ({ content: [] })),
}));
vi.mock("../../src/lib/tool-invoker.js", () => ({ invokeTool }));

import handler from "../../api/tools/[name].js";

describe("REST tool handler", () => {
  it("passes the HTTP law update limit to invokeTool", async () => {
    const res = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      json: vi.fn(),
      end: vi.fn(),
    };
    const req = {
      method: "POST",
      query: { name: "check_law_updates" },
      body: {},
    } as unknown as VercelRequest;

    await handler(req, res as unknown as VercelResponse);

    expect(invokeTool).toHaveBeenCalledWith("check_law_updates", {}, {
      maxLawUpdateChecks: 17,
      includeMetrics: false,
    });
  });
});
