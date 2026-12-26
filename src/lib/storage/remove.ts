/** Removes files whose records are gone. Nobody can reach one that is left over. */
export async function removeStored(
  storageKeys: readonly string[],
  remove?: (storageKey: string) => Promise<void>,
): Promise<void> {
  if (!storageKeys.length) return;
  const { getStorage } = await import('./config');
  const from = remove ?? ((key: string) => getStorage().delete(key));
  await Promise.all(storageKeys.map((key) => from(key).catch(() => undefined)));
}
