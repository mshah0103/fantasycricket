import type { Db } from '@fc/db';

/** Runs `fn` in a transaction; the transaction is typed as a plain Db so services compose. */
export function inTx<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction((tx) => fn(tx as unknown as Db));
}
