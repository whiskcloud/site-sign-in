export const inTurn = <T>(items: readonly T[], run: (item: T) => Promise<unknown>) =>
  items.reduce<Promise<unknown>>((done, item) => done.then(() => run(item)), Promise.resolve());

export const readIf = <K, T>(key: K | null | undefined | 0 | "", read: (key: K) => Promise<T>): Promise<T | undefined> => (key ? read(key) : Promise.resolve(undefined));
