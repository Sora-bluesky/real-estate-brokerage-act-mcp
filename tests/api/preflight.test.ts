import { expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import openapi from "../../api/openapi.json.js";
import tool from "../../api/tools/[name].js";

const REQUESTED = ["content-type", "accept", "mcp-session-id", "mcp-protocol-version"] as const;

it.each(
  ([
    ["openapi", openapi],
    ["tools", tool],
  ] as const).flatMap(([name, handler]) => REQUESTED.map((h) => [name, handler, h] as const)),
)("allows a GET preflight on %s with %s", async (_, handler, requested) => {
  const req = {
    method: "OPTIONS",
    headers: {
      origin: "https://client.example",
      "access-control-request-method": "GET",
      "access-control-request-headers": requested,
    },
  } as VercelRequest;
  const headers = new Headers();
  const res = {
    setHeader: headers.set.bind(headers),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    end: vi.fn(),
  };
  await handler(req, res as unknown as VercelResponse);
  expect(headers.get("Access-Control-Allow-Headers")?.toLowerCase().split(/,\s*/)).toContain(requested);
  expect(headers.get("Access-Control-Allow-Methods")?.split(/,\s*/)).toContain("GET");
  expect(headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(res.status).toHaveBeenCalledWith(204);
  expect(res.end).toHaveBeenCalled();
});
