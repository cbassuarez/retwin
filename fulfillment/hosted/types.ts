// Only the Worker runtime features used by this service. Mocked with node:sqlite in tests.
export interface Result<T = Record<string, unknown>> {
  results: T[]
  meta: { changes: number }
}
export interface Statement {
  bind(...values: (string | number | null)[]): Statement
  first<T = Record<string, unknown>>(): Promise<T | null>
  run<T = Record<string, unknown>>(): Promise<Result<T>>
  all<T = Record<string, unknown>>(): Promise<Result<T>>
}
export interface Database {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<Result[]>
}
export interface Env {
  DB: Database
  ENVIRONMENT: 'test' | 'live'
  ORIGIN: string
  APP_ORIGIN: string
  MAIL_MODE: 'off' | 'test' | 'live'
  TEST_RECIPIENT?: string
  RESEND_API_KEY?: string
  FROM_EMAIL: string
  PRODUCT_ID: string
  PRICE_ID: string
  LINK_ID: string
  STRIPE_SECRET_KEY: string
  STRIPE_WEBHOOK_SECRET: string
  TOKEN_SECRET: string
  SIGNING_KEY: string
  VERIFY_KEY: string
}
export type Context = { waitUntil(task: Promise<unknown>): void }
export type Order = {
  id: string
  payment_intent: string
  buyer_email: string
  operator_email: string | null
  status: 'paid' | 'hold' | 'disputed' | 'refunded'
  license_id: string
  operator_id: string
  code: string | null
  revision: number
}
