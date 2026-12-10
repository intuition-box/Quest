/** A name that is only the address, shortened: the account has no name. */
const isBareAddress = (name: string) =>
  /^0x[0-9a-f]{2,}(\.{3}|…)[0-9a-f]+$/i.test(name) ||
  /^0x[0-9a-f]{40}$/i.test(name);

/** The accounts with a name first (user, 2026-12-08), each group in the order it came: members lead both. */
export function namedFirst<T extends string>(
  accounts: readonly T[],
  nameOf: (address: string) => string,
): T[] {
  return [
    ...accounts.filter((a) => !isBareAddress(nameOf(a))),
    ...accounts.filter((a) => isBareAddress(nameOf(a))),
  ];
}
