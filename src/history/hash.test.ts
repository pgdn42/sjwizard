import { describe, expect, it } from "vitest";
import { fnv1a } from "./hash";

describe("fnv1a", () => {
  it("matches the published 32-bit FNV-1a vectors", () => {
    expect(fnv1a("")).toBe("811c9dc5");
    expect(fnv1a("a")).toBe("e40c292c");
    expect(fnv1a("foobar")).toBe("bf9cf968");
  });

  it("is always eight hex digits and never the text", () => {
    const line = "tack anna, jag har nu bokat om din resa till 14:05.";
    const hash = fnv1a(line);
    expect(hash).toMatch(/^[0-9a-f]{8}$/);
    expect(hash).not.toContain("tack");
  });

  it("tells apart lines that differ by one letter", () => {
    expect(fnv1a("hej då!")).not.toBe(fnv1a("hej da!"));
  });
});
