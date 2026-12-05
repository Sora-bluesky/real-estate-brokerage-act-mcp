import { expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import openapi from "../../api/openapi.json.js";
import tool from "../../api/tools/[name].js";

it.each([
  ["openapi", openapi],
  ["tools", tool],
] as const)("allows a GET preflight with Content-Type on %s", async (_, handler) => {
  const req = {
    method: "OPTIONS",
    headers: {
      origin: "https://client.example",
      "access-control-request-method": "GET",
      "access-control-request-headers": "content-type",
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
  expect(headers.get("Access-Control-Allow-Headers")?.toLowerCase().split(/,\s*/)).toContain("content-type");
  expect(headers.get("Access-Control-Allow-Methods")?.split(/,\s*/)).toContain("GET");
  expect(headers.get("Access-Control-Allow-Origin")).toBe("*");
  expect(res.status).toHaveBeenCalledWith(204);
  expect(res.end).toHaveBeenCalled();
});
