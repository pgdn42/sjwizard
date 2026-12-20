import { expect, it } from "vitest";
import { rowsFor } from "./layout";

it.each([
  ["first", [{ id: "notes" }, { id: "chat" }], "1fr"],
  ["after whole rows", [{ id: "ersattning" }, { id: "ticket" }, { id: "notes" }], "repeat(2, auto) 1fr"],
  ["beside another", [{ id: "chat" }, { id: "ticket", span: "1/2" }, { id: "notes", span: "1/2" }], "repeat(1, auto) 1fr"],
  ["where a row is too full", [{ id: "chat", span: "2/3" }, { id: "notes", span: "1/2" }], "repeat(1, auto) 1fr"],
  ["not there", [{ id: "chat" }], undefined],
  ["collapsed", [{ id: "notes", isCollapsed: true }], undefined],
  ["with a height of its own", [{ id: "notes", bodyHeight: 100 }], undefined],
] as const)("gives Noteringar what is left: %s", (_, modules, rows) => {
  expect(rowsFor([...modules])).toBe(rows);
});
