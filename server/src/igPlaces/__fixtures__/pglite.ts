import { PGlite } from '@electric-sql/pglite';

export async function snapshotDatabase(prepare: (db: PGlite) => Promise<void>): Promise<Blob> {
  const db = new PGlite();
  try {
    await prepare(db);
    return await db.dumpDataDir('none');
  } finally {
    await db.close();
  }
}
