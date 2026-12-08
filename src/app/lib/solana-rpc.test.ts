import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserRpc } from "./solana-rpc";

const recorded = JSON.parse(readFileSync("tests/fixtures/helius/rpc-proxy/getLatestBlockhash.json", "utf8")) as { body: unknown };

describe("browser RPC client (M4-01)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls this origin's /api/rpc and nothing else", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL) => {
      urls.push(String(url));
      return new Response(JSON.stringify(recorded.body), { status: 200, headers: { "content-type": "application/json" } });
    });
    const rpc = createBrowserRpc("http://localhost:3100");
    const { value } = await rpc.getLatestBlockhash().send();
    expect(value.blockhash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    expect(urls).toEqual(["http://localhost:3100/api/rpc"]);
  });
});
