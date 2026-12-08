// BL-01 7480212884 item 3: a Koinly step for a token with no symbol names it by address, shortened as README §9
// says (first 6 … last 6, one ellipsis character), like every other address in the app.
import { describe, expect, it } from "vitest";
import { tokenLabel } from "./TokenStepCard";

const MINT = "5EAsWQyvtvVLpzbGyt8ULj6rAxeFBxNAN2dmT73Lpump";

describe("tokenLabel", () => {
  it("shows the symbol when there is one", () => {
    expect(tokenLabel({ mint: MINT, symbol: "WIF" })).toBe("WIF");
  });

  it("shortens the address 6…6 when there is no symbol", () => {
    expect(tokenLabel({ mint: MINT, symbol: null })).toBe("Token 5EAsWQ…3Lpump");
  });
});
