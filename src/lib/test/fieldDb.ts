import { readFileSync } from 'node:fs'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type { Env, Result, Statement } from '../../../fulfillment/hosted/types'

type Prepared = Statement & { execute: () => Result }

/** Exercise Worker statements against the real schema, including atomic D1 batches. */
export function testDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('../../../fulfillment/hosted/schema.sql', import.meta.url), 'utf8'))
  const changes = sqlite.prepare('SELECT total_changes() AS n')
  function prepare(sql: string, params: SQLInputValue[] = []): Prepared {
    const statement = sqlite.prepare(sql)
    const execute = <T>(): Result<T> => {
      const before = Number(changes.get()!.n)
      const results = statement.all(...params) as T[]
      return { results, meta: { changes: Number(changes.get()!.n) - before } }
    }
    return {
      execute,
      bind: (...values) => prepare(sql, values),
      first: async <T>() => (statement.get(...params) as T | undefined) ?? null,
      all: async <T>() => execute<T>(),
      run: async <T>() => execute<T>(),
    }
  }
  const db: Env['DB'] = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const result = statements.map(statement => (statement as Prepared).execute())
        sqlite.exec('COMMIT')
        return result
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  return { db, sqlite }
}
