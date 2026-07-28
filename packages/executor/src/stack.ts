/** Length of the shared bottom prefix of two stack snapshots. */
export function sharedStackPrefix(a: readonly string[], b: readonly string[]): number {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  return prefix;
}
