/** Everybody has come this far before anybody goes on. */
export function meeting(people: number) {
  const { promise, resolve } = Promise.withResolvers<void>();
  return () => {
    if (!--people) resolve();
    return promise;
  };
}
