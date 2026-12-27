import { together } from "./together";

const later = <T>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms));

test("answers come in one go; past the wait, the slow one follows", async () => {
  vi.useFakeTimers();
  const put = vi.fn();
  together([later("a", 10), later("b", 50), Promise.reject(new Error("off"))], 1000, put);
  await vi.advanceTimersByTimeAsync(20);
  expect(put).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  expect(put.mock.calls).toEqual([[["a", "b"]]]);

  put.mockClear();
  together([later("a", 10), later("slow", 1500)], 1000, put);
  await vi.advanceTimersByTimeAsync(2000);
  expect(put.mock.calls).toEqual([[["a"]], [["slow"]]]);
  vi.useRealTimers();
});
