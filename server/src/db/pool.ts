import pg from 'pg';

// Postgres bigints arrive as text by default. Ours (seq, ids) stay far below
// the largest whole number JavaScript can hold exactly, so read them as numbers.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString: string, max = 10): Db {
  const pool = new pg.Pool({
    connectionString, max, statement_timeout: 5_000, connectionTimeoutMillis: 5_000,
    // Postgres enforces statement_timeout, which is no help if Postgres itself has vanished.
    // This one is our own clock, so nothing here can wait forever.
    query_timeout: 8_000, keepAlive: true,
  });
  // Node stops the whole program when an error event has no listener. The pool listens only while a
  // connection is idle, so without this, losing one between two queries would crash the server.
  // Nothing is hidden: the next query on that connection fails, and the pool throws it away.
  pool.on('connect', (client) => client.on('error', () => {}));
  return pool;
}

/** Runs `work` so that either every change in it is saved, or none is. */
export async function inTransaction<T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  let broken: Error | undefined;
  try {
    await tx.query('BEGIN');
    const result = await work(tx);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    await tx.query('ROLLBACK').catch((e: Error) => { broken = e; });
    throw error;
  } finally {
    // Passing an error throws the connection away instead of reusing a broken one.
    tx.release(broken);
  }
}
