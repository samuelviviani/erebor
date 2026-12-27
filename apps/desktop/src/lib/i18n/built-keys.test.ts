import { expect, it } from "vitest";
import { en } from "./en";

// Texts picked with a code of the engine: a missing one shows its key on screen, and
// neither compiler can tell. The codes are read from the engine's own source.
const files = import.meta.glob<string>("../../../../../crates/erebor-core/src/engine/*.rs", {
  query: "?raw",
  import: "default",
  eager: true,
});
const engine = Object.entries(files)
  .filter(([name]) => !name.endsWith("tests.rs"))
  .map(([, text]) => text)
  .join();
const codes = (text: string, re: RegExp) => [...new Set([...text.matchAll(re)].map((m) => m[1]))];

it("has a text for every reason mining waits and every way a session ends", () => {
  const why = engine.slice(engine.indexOf("fn hold_reason"), engine.indexOf("fn apply_holds"));
  const holds = codes(why, /Some\("(\w+)"\)/g);
  const ends = codes(engine, /(?:\.stop|end_session)\("(\w+)"\)/g);
  expect(holds).toContain("app");
  expect(ends).toContain("overheat");
  const keys = [
    ...holds.flatMap((h) => [`held.${h}`, `home.sub.held.${h}`, `day.held.${h}`, `earn.end.${h}`]),
    ...ends.map((e) => `earn.end.${e}`),
  ];
  expect(keys.filter((k) => !(k in en))).toEqual([]);
});
