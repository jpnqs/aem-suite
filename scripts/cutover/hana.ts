/**
 * Shared helpers of the cutover scripts (hana-export.ts, hana-import.ts):
 * HANA credentials from a service key of the HDI container (via the logged-in cf CLI), the database connection
 * and the CSV format of the export.
 *
 * CSV format: RFC 4180, comma separated, UTF-8, header row with the column names, "\n" line ends.
 * Every value is quoted; an empty UNQUOTED field is NULL, so NULL and '' survive the round trip.
 * Binary columns are base64, dates and timestamps 'YYYY-MM-DD HH24:MI:SS.FF7'.
 */
import { execFileSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import hdb from 'hdb'

/** The cf CLI binary: CF_CLI=cf8 if only cf8 is installed */
const CF = process.env.CF_CLI ?? 'cf'

// ---------------------------------------------------------------------------------------------------------------
// cf CLI

function cf(args: string[]): string {
  try {
    return execFileSync(CF, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string }
    const output = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim() || err.message
    throw new Error(`"${CF} ${args.join(' ')}" failed:\n${output}`)
  }
}

export interface CfTarget {
  api: string
  org: string
  space: string
  user: string
}

/** The org/space of the current `cf login`; throws if nobody is logged in or no space is targeted */
export function cfTarget(): CfTarget {
  const out = cf(['target'])
  const field = (name: string) => out.match(new RegExp(`^${name}:\\s*(.+)$`, 'mi'))?.[1].trim() ?? ''
  const target = { api: field('API endpoint'), org: field('org'), space: field('space'), user: field('user') }
  if (!target.org || !target.space) throw new Error(`No org/space targeted. Run "cf login" (or "cf target -o <org> -s <space>") first.\n${out}`)
  return target
}

export interface HanaCredentials {
  host: string
  port: string | number
  user: string
  password: string
  schema: string
  certificate?: string
}

/**
 * Credentials of the HDI container's runtime user: reads the service key, creates it first if it does not exist.
 * `created` tells the caller whether to delete the key again (deleting it drops the database user).
 */
export function getServiceKey(instance: string, keyName: string): { credentials: HanaCredentials; created: boolean } {
  let created = false
  let out: string
  try {
    out = cf(['service-key', instance, keyName])
  } catch {
    console.log(`Creating service key "${keyName}" for "${instance}" ...`)
    cf(['create-service-key', instance, keyName])
    created = true
    out = cf(['service-key', instance, keyName])
  }
  const start = out.indexOf('{')
  if (start < 0) throw new Error(`Unexpected output of "cf service-key":\n${out}`)
  const json = JSON.parse(out.slice(start))
  // cf CLI v8 prints {"credentials": {...}}, older versions the credentials directly
  const credentials = (json.credentials ?? json) as HanaCredentials
  for (const prop of ['host', 'port', 'user', 'password', 'schema'] as const) {
    if (!credentials[prop]) throw new Error(`Service key "${keyName}" of "${instance}" has no "${prop}" - is it an HDI container (hana / hdi-shared)?`)
  }
  return { credentials, created }
}

export function deleteServiceKey(instance: string, keyName: string): void {
  console.log(`Deleting service key "${keyName}" of "${instance}" ...`)
  cf(['delete-service-key', instance, keyName, '-f'])
}

// ---------------------------------------------------------------------------------------------------------------
// HANA

type Callback<T> = (err: Error | null, result?: T) => void

function call<T = unknown>(fn: (cb: Callback<T>) => void): Promise<T> {
  return new Promise((resolve, reject) => fn((err, result) => (err ? reject(err) : resolve(result as T))))
}

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`

export interface PreparedStatement {
  /** Batch execution: one array of values per row */
  execBatch(rows: unknown[][]): Promise<void>
  drop(): Promise<void>
}

export class Hana {
  private constructor(
    private readonly client: any,
    readonly schema: string
  ) {}

  static async connect(c: HanaCredentials): Promise<Hana> {
    const client = hdb.createClient({
      host: c.host,
      port: Number(c.port),
      user: c.user,
      password: c.password,
      useTLS: true,
      ...(c.certificate ? { ca: [c.certificate] } : {})
    })
    client.on('error', (err: Error) => console.error('HANA connection error:', err.message))
    await call((cb) => client.connect(cb))
    const db = new Hana(client, c.schema)
    await db.exec(`SET SCHEMA ${quoteIdent(c.schema)}`)
    return db
  }

  exec(sql: string): Promise<unknown> {
    return call((cb) => this.client.exec(sql, cb))
  }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const statement = await call<any>((cb) => this.client.prepare(sql, cb))
    try {
      return await call<T[]>((cb) => statement.exec(params, cb))
    } finally {
      await call((cb) => statement.drop(cb))
    }
  }

  /** Rows one by one, without holding the whole table in memory */
  async *stream(sql: string): AsyncGenerator<Record<string, unknown>> {
    const resultSet = await call<any>((cb) => this.client.execute(sql, cb))
    try {
      for await (const row of resultSet.createObjectStream()) yield row as Record<string, unknown>
    } finally {
      if (!resultSet.closed) await call((cb) => resultSet.close(cb))
    }
  }

  async prepare(sql: string): Promise<PreparedStatement> {
    const statement = await call<any>((cb) => this.client.prepare(sql, cb))
    return {
      execBatch: (rows) => call((cb) => statement.exec(rows, cb)).then(() => undefined),
      drop: () => call((cb) => statement.drop(cb)).then(() => undefined)
    }
  }

  setAutoCommit(autoCommit: boolean): void {
    this.client.setAutoCommit(autoCommit)
  }

  commit(): Promise<unknown> {
    return call((cb) => this.client.commit(cb))
  }

  rollback(): Promise<unknown> {
    return call((cb) => this.client.rollback(cb))
  }

  close(): void {
    this.client.end()
  }

  /** Columns (in table order) of all tables of the container schema */
  async tables(): Promise<Map<string, ColumnInfo[]>> {
    const rows = await this.query<{ TABLE_NAME: string; COLUMN_NAME: string; DATA_TYPE_NAME: string }>(
      `SELECT c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE_NAME
         FROM SYS.TABLE_COLUMNS c
         JOIN SYS.TABLES t ON t.SCHEMA_NAME = c.SCHEMA_NAME AND t.TABLE_NAME = c.TABLE_NAME
        WHERE c.SCHEMA_NAME = ? AND t.IS_TEMPORARY = 'FALSE' AND t.IS_SYSTEM_TABLE = 'FALSE'
        ORDER BY c.TABLE_NAME, c.POSITION`,
      [this.schema]
    )
    const tables = new Map<string, ColumnInfo[]>()
    for (const row of rows) {
      const columns = tables.get(row.TABLE_NAME) ?? []
      columns.push({ name: row.COLUMN_NAME, type: row.DATA_TYPE_NAME })
      tables.set(row.TABLE_NAME, columns)
    }
    return tables
  }

  async count(table: string): Promise<number> {
    const [row] = await this.query<{ N: number | string }>(`SELECT COUNT(*) AS N FROM ${quoteIdent(table)}`)
    return Number(row.N)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Export / import manifest

export interface ColumnInfo {
  name: string
  /** HANA DATA_TYPE_NAME, e.g. NVARCHAR, NCLOB, TIMESTAMP, BOOLEAN */
  type: string
}

export interface ManifestTable {
  name: string
  file: string
  rows: number
  columns: ColumnInfo[]
}

export interface Manifest {
  exportedAt: string
  source: CfTarget & { service: string; schema: string }
  tables: ManifestTable[]
}

export const MANIFEST_FILE = 'manifest.json'

/** CAP draft tables: in-progress edits and locks of the old system, not exported by default */
export const isDraftTable = (name: string) => name.endsWith('_DRAFTS') || name === 'DRAFT_DRAFTADMINISTRATIVEDATA'

/** Table filter of --tables / --exclude (comma separated, case-insensitive) */
export function tableFilter(include?: string, exclude?: string): (name: string) => boolean {
  const list = (value?: string) => new Set((value ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))
  const included = list(include)
  const excluded = list(exclude)
  return (name) => (included.size === 0 || included.has(name.toUpperCase())) && !excluded.has(name.toUpperCase())
}

// ---------------------------------------------------------------------------------------------------------------
// Value conversion

const BINARY_TYPES = new Set(['BLOB', 'VARBINARY', 'BINARY'])
const INTEGER_TYPES = new Set(['TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT'])
const FLOAT_TYPES = new Set(['DOUBLE', 'REAL', 'FLOAT', 'SMALLDECIMAL'])
const DATE_FORMATS: Record<string, string> = {
  DATE: 'YYYY-MM-DD',
  TIME: 'HH24:MI:SS',
  SECONDDATE: 'YYYY-MM-DD HH24:MI:SS',
  TIMESTAMP: 'YYYY-MM-DD HH24:MI:SS.FF7'
}

/** SELECT expression of a column: dates as text with full precision, decimals as text (no float rounding) */
export function selectExpression(column: ColumnInfo): string {
  const ident = quoteIdent(column.name)
  if (DATE_FORMATS[column.type]) return `TO_VARCHAR(${ident}, '${DATE_FORMATS[column.type]}') AS ${ident}`
  if (column.type === 'DECIMAL') return `TO_VARCHAR(${ident}) AS ${ident}`
  return ident
}

/** Database value -> CSV text (null stays null) */
export function toText(value: unknown, column: ColumnInfo): string | null {
  if (value === null || value === undefined) return null
  if (Buffer.isBuffer(value)) return BINARY_TYPES.has(column.type) ? value.toString('base64') : value.toString('utf8')
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

/** CSV text -> parameter value of the INSERT */
export function fromText(text: string | null, column: ColumnInfo): unknown {
  if (text === null) return null
  if (column.type === 'BOOLEAN') return text.toLowerCase() === 'true' || text === '1'
  if (BINARY_TYPES.has(column.type)) return Buffer.from(text, 'base64')
  if (INTEGER_TYPES.has(column.type)) {
    const n = Number(text)
    if (!Number.isSafeInteger(n)) throw new Error(`Column ${column.name}: "${text}" is not a safe integer`)
    return n
  }
  if (FLOAT_TYPES.has(column.type)) return Number(text)
  return text
}

// ---------------------------------------------------------------------------------------------------------------
// CSV

export function csvLine(values: (string | null)[]): string {
  return values.map((v) => (v === null ? '' : `"${v.replace(/"/g, '""')}"`)).join(',') + '\n'
}

/** Streaming CSV reader: yields one array per record, null for empty unquoted fields */
export async function* readCsv(file: string): AsyncGenerator<(string | null)[]> {
  let record: (string | null)[] = []
  let field = ''
  let quoted = false // the current field started with a quote
  let inQuotes = false
  let quotePending = false // saw a quote inside quotes: either "" (escaped) or the closing quote

  const endField = () => {
    record.push(quoted ? field : field === '' ? null : field)
    field = ''
    quoted = false
  }

  for await (const chunk of createReadStream(file, { encoding: 'utf8' }) as AsyncIterable<string>) {
    const records: (string | null)[][] = []
    let i = 0
    while (i < chunk.length) {
      if (inQuotes) {
        if (quotePending) {
          quotePending = false
          if (chunk[i] === '"') {
            field += '"'
            i++
            continue
          }
          inQuotes = false // closing quote: handle this character below
        } else {
          // copy everything up to the next quote at once (payloads can be megabytes)
          const next = chunk.indexOf('"', i)
          if (next < 0) {
            field += chunk.slice(i)
            break
          }
          field += chunk.slice(i, next)
          quotePending = true
          i = next + 1
          continue
        }
      }
      const ch = chunk[i++]
      if (ch === '"' && field === '' && !quoted) {
        inQuotes = true
        quoted = true
      } else if (ch === ',') {
        endField()
      } else if (ch === '\n') {
        endField()
        records.push(record)
        record = []
      } else if (ch !== '\r') {
        field += ch
      }
    }
    yield* records
  }
  if (inQuotes && !quotePending) throw new Error(`${file}: unterminated quoted field at the end of the file`)
  if (field !== '' || quoted || record.length > 0) {
    endField()
    yield record
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Console

export async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} (y/N) `)).trim())
  } finally {
    rl.close()
  }
}

export function printTarget(target: CfTarget): void {
  console.log(`cf target: org "${target.org}", space "${target.space}" (${target.api}, ${target.user})`)
}
