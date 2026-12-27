/**
 * What several computers answer, handed over in one go so the page is drawn once: when all
 * have answered or failed, or after `wait` ms with those there. The slower ones follow one
 * by one.
 */
export function together<T>(jobs: Promise<T>[], wait: number, put: (got: T[]) => void) {
  const got: T[] = [];
  let open = false;
  const hand = () => {
    if (open && got.length) put(got.splice(0));
  };
  const start = () => {
    open = true;
    hand();
  };
  const timer = setTimeout(start, wait);
  void Promise.allSettled(
    jobs.map((j) =>
      j.then((v) => {
        got.push(v);
        hand();
      }),
    ),
  ).then(() => (clearTimeout(timer), start()));
}
