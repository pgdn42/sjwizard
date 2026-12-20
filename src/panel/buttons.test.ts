import { describe, expect, it } from "vitest";
import type { CustomButton } from "../types";
import { buttonsOf, linkFrom, positionOf, showsOn } from "./buttons";

const button = (id: string, more: Partial<CustomButton> = {}): CustomButton => ({
  id,
  label: id,
  icon: "CopyIcon",
  type: "copy",
  displayType: "icon",
  template: "",
  ...more,
});

describe("linkFrom", () => {
  it.each([
    ["https://exempel.se/a?b=c", "https://exempel.se/a?b=c"],
    ["HTTP://exempel.se", "HTTP://exempel.se"],
    ["exempel.se/tag/421", "https://exempel.se/tag/421"],
    ["exempel.se:8080/tag", "https://exempel.se:8080/tag"],
    ["  exempel.se\n", "https://exempel.se"],
    ["\nexempel.se/1\nexempel.se/2", "https://exempel.se/1"],
  ])("opens %j", (text, url) => {
    expect(linkFrom(text)).toBe(url);
  });

  it.each(["", "  \n", "javascript:alert(1)", "data:text/html,hej", "file:///c:/x", "mailto:a@b.se", "ftp://x.se"])(
    "does not open %j",
    (text) => {
      expect(linkFrom(text)).toBeNull();
    }
  );
});

describe("where buttons show", () => {
  const config = {
    ersattning: [button("a"), button("b", { showMain: false, showSub: true })],
    ersattning_sub: [button("c"), button("d", { showMain: true, showSub: false })],
  };
  const on = (row: "main" | "sub") =>
    buttonsOf(config, "ersattning")
      .filter((ref) => showsOn(ref, row))
      .map((ref) => ref.button.id);

  it("goes by the list, unless the button says otherwise", () => {
    expect(on("main")).toEqual(["a", "d"]);
    expect(on("sub")).toEqual(["b", "c"]);
  });

  it("remembers the list and the place in it", () => {
    expect(buttonsOf(config, "ersattning").map((r) => [r.list, r.index])).toEqual([
      ["ersattning", 0],
      ["ersattning", 1],
      ["ersattning_sub", 0],
      ["ersattning_sub", 1],
    ]);
    expect(buttonsOf(config, "ticket")).toEqual([]);
  });

  it("finds a button that has moved since", () => {
    const ref = { list: "ersattning", index: 0, button: button("a") };
    expect(positionOf(ref, [button("x"), button("a")])).toBe(1);
    expect(positionOf(ref, [button("x")])).toBe(-1);
  });
});
