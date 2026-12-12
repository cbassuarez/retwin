import { randomUUID, sign, type KeyObject } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

type Order = { id: string; scope: string; email: string }

/** Local Stripe sandbox only. The license and its one delivery job share a row,
 * so one atomic insert commits both. A replay never changes the code or recipient. */
export function openOrders(filename: string, privateKey: KeyObject) {
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519')
    throw new Error('Expected a Retwin Ed25519 test signing key')
  if (filename !== ':memory:') {
    // Closing a second descriptor for an existing SQLite file can release POSIX locks.
    try { closeSync(openSync(filename, 'wx', 0o600)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
  }
  const db = new DatabaseSync(filename, { timeout: 5000 })
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS orders (
      order_id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      email TEXT NOT NULL,
      delivery TEXT NOT NULL DEFAULT 'queued',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    ) STRICT`)
    const insert = db.prepare(`INSERT INTO orders (order_id, code, email) VALUES (?, ?, ?)
      ON CONFLICT(order_id) DO NOTHING`)
    return {
      record({ id, scope, email }: Order) {
        if (scope !== 'retwin.field.v1' || typeof id !== 'string' || !/^retwin:test:cs_test_[A-Za-z0-9_-]+$/.test(id) ||
            typeof email !== 'string' || !/^[^\s@,;<>\x00-\x1f]+@[^\s@,;<>\x00-\x1f]+$/.test(email))
          throw new Error('Invalid Retwin test order')
        const message = Buffer.from(JSON.stringify({
          scope, environment: 'test', operatorId: randomUUID(), licenseId: randomUUID(),
        }))
        const code = message.toString('base64url') + '.' + sign(null, message, privateKey).toString('base64url')
        return insert.run(id, code, email).changes === 1
      },
      close() { db.close() },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
