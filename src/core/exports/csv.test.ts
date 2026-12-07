// M3-04 AC2: the shared CSV writer's formula-injection guard and RFC 4180 quoting.
import { describe, expect, it } from "vitest";
import { ATTRIBUTION, csvField, guardText, num, receiptUrl, toCsv, usDateTime, utcDateTime } from "./csv";

describe("formula-injection guard (AC2)", () => {
  it("prefixes a symbol =HYPERLINK(\"http://x\") with ' and quotes it", () => {
    expect(guardText('=HYPERLINK("http://x")')).toBe(`'=HYPERLINK("http://x")`);
    expect(csvField('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
  });
  it("prefixes a Notes cell starting with +", () => {
    expect(csvField("+1 note")).toBe("'+1 note");
  });
  it("prefixes every dangerous first character: = + - @ tab CR", () => {
    for (const c of ["=", "+", "-", "@", "\t", "\r"]) expect(guardText(`${c}cmd`)).toBe(`'${c}cmd`);
  });
  it("leaves a negative number cell unchanged", () => {
    expect(csvField(num("-12.5"))).toBe("-12.5");
    expect(toCsv(["a", "b"], [[num("-1"), "-1"]])).toBe("a,b\r\n-1,'-1\r\n");
  });
  it("leaves plain text and KoinX's lone '-' placeholder unchanged", () => {
    expect(csvField("SOL")).toBe("SOL");
    expect(csvField("-")).toBe("-");
    expect(csvField(`${ATTRIBUTION} · own_fill`)).toBe("Data by CoinGecko API · own_fill");
  });
  it("rejects a number cell that is not a plain decimal", () => {
    for (const bad of ["1e-8", "+1", "1,000", " 1", "=1", "NaN"]) expect(() => num(bad)).toThrow(RangeError);
  });
});

describe("RFC 4180", () => {
  it("quotes commas, quotes and line breaks; empty cell for null; CRLF line ends", () => {
    expect(toCsv(["h"], [["a,b"], ['say "hi"'], ["x\ny"], [null]])).toBe('h\r\n"a,b"\r\n"say ""hi"""\r\n"x\ny"\r\n\r\n');
  });
  it("refuses a row whose width differs from the header", () => {
    expect(() => toCsv(["a", "b"], [["1"]])).toThrow(RangeError);
  });
});

describe("helpers", () => {
  it("formats UTC dates for KoinX/Koinly and Awaken", () => {
    const d = new Date("2026-03-04T05:06:07.890Z");
    expect(utcDateTime(d)).toBe("2026-03-04 05:06:07");
    expect(usDateTime(d)).toBe("03/04/2026 05:06:07");
  });
  it("builds the receipt link the fix list opens", () => {
    expect(receiptUrl("https://unpriced.test/", "abc", 7)).toBe("https://unpriced.test/scan/abc?receipt=7");
  });
});
