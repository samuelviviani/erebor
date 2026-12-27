import { expect, test } from "vitest";
import { parseLine } from "./SessionLog";

test("a log line: its time apart, and only real problems stand out", () => {
  expect(parseLine("[2026-12-26 22:01:12.027]  net  read error: reset")).toEqual({
    time: "22:01:12",
    text: "net  read error: reset",
    problem: true,
  });
  expect(parseLine("GPU0: 10 accepted, 0 rejected, errors: 0")).toMatchObject({
    time: "",
    problem: false,
  });
  expect(parseLine("[22:01:12] share rejected").problem).toBe(true);
});
