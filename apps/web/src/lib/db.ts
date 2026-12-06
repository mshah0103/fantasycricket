import 'server-only';
import { createDb, type Db } from '@fc/db';

// One pool per server process (and one across dev hot reloads).
const g = globalThis as unknown as { __fcDb?: Db };
export const db: Db = (g.__fcDb ??= createDb(process.env.DATABASE_URL ?? 'postgres://localhost:5432/fantasy').db);
