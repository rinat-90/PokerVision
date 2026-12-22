import { describe, expect, it } from "vitest";
import { formatAmount, parseAmount } from "./parse";

const both = ["chips", "cents"] as const;

describe("parseAmount", () => {
  it("reads chip amounts as whole chips", () => {
    expect(parseAmount("0", both)).toEqual({ ok: true, amount: { minorUnits: 0, scale: 0, format: "chips", text: "0" } });
    expect(parseAmount("7", both)).toMatchObject({ ok: true, amount: { minorUnits: 7 } });
    expect(parseAmount("1,234", both)).toMatchObject({ ok: true, amount: { minorUnits: 1234 } });
    expect(parseAmount("12,345,678", both)).toMatchObject({ ok: true, amount: { minorUnits: 12345678 } });
  });

  it("reads dollar amounts as whole cents, without floating point", () => {
    expect(parseAmount("$0.00", both)).toEqual({ ok: true, amount: { minorUnits: 0, scale: 2, format: "cents", text: "$0.00" } });
    expect(parseAmount("$0.07", both)).toMatchObject({ ok: true, amount: { minorUnits: 7 } });
    // 0.1 + 0.2 style errors are impossible: 1.10 is exactly 110 cents.
    expect(parseAmount("$1.10", both)).toMatchObject({ ok: true, amount: { minorUnits: 110 } });
    expect(parseAmount("$1,399.86", both)).toMatchObject({ ok: true, amount: { minorUnits: 139986 } });
  });

  it("rejects text that is not exactly in a format instead of repairing it", () => {
    for (const bad of ["", "01", "1234", "1,23", "12,3456", ",123", "1,", "$1.2", "$1.234", "1.50", "$01.00", "$1,00.00", "$$1.00", "1 234", "-5", "$-1.00", "1,234.", "All-in"])
      expect(parseAmount(bad, both), bad).toEqual({ ok: false, reason: "invalidFormat" });
  });

  it("only accepts the formats it is given", () => {
    expect(parseAmount("$1.00", ["chips"])).toEqual({ ok: false, reason: "invalidFormat" });
    expect(parseAmount("100", ["cents"])).toEqual({ ok: false, reason: "invalidFormat" });
  });

  it("refuses amounts beyond exact integer range", () => {
    expect(parseAmount("9,007,199,254,740,991", both)).toMatchObject({ ok: true, amount: { minorUnits: Number.MAX_SAFE_INTEGER } });
    expect(parseAmount("9,007,199,254,740,992", both)).toEqual({ ok: false, reason: "tooLarge" });
  });
});

describe("formatAmount", () => {
  it("writes amounts back exactly", () => {
    expect(formatAmount({ minorUnits: 0, format: "chips" })).toBe("0");
    expect(formatAmount({ minorUnits: 1234567, format: "chips" })).toBe("1,234,567");
    expect(formatAmount({ minorUnits: 5, format: "cents" })).toBe("$0.05");
    expect(formatAmount({ minorUnits: 139986, format: "cents" })).toBe("$1,399.86");
  });
  it("round-trips with parseAmount", () => {
    for (const t of ["0", "999", "1,000", "$0.00", "$999.99", "$1,000.00"]) {
      const r = parseAmount(t, both);
      expect(r.ok && formatAmount(r.amount)).toBe(t);
    }
  });
});
