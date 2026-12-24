import { ownWorks } from "./store";

type S = Parameters<typeof ownWorks>[0];
const s = (o: object) => ({ target: null, status: null, fleet: null, ...o }) as unknown as S;

test("endless animations rest while this computer works, whichever is shown", () => {
  expect(ownWorks(s({}))).toBe(true); // not known yet
  expect(ownWorks(s({ status: { state: "running", job: null } }))).toBe(true);
  expect(ownWorks(s({ status: { state: "stopped", job: null } }))).toBe(false);
  const job = (kind: string, done = false) =>
    s({ status: { state: "stopped", job: { kind, done } } });
  expect(ownWorks(job("benchmark"))).toBe(true);
  expect(ownWorks(job("benchmark", true))).toBe(false);
  expect(ownWorks(job("install"))).toBe(false);
  // Another computer shown: this one's row tells, not the shown one's status.
  const shown = (mining: string) =>
    s({ target: "x", status: { state: "running" }, fleet: { devices: [{ id: "local", mining }] } });
  expect(ownWorks(shown("mining"))).toBe(true);
  expect(ownWorks(shown("stopped"))).toBe(false);
  expect(ownWorks(s({ target: "x" }))).toBe(true); // the list isn't here yet
  // It only manages the others: the engine leaves its row out, and it never mines.
  const others = { devices: [{ id: "x", mining: "mining" }] };
  expect(ownWorks(s({ target: "x", fleet: others }))).toBe(false);
});
