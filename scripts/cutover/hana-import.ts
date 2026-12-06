/**
 * Cutover, step 2: imports the CSV files of hana-export.ts into the HDI container in the current cf space.
 *
 *   cf login && cf target -o <org> -s <space>     (target: the new system line, app already deployed)
 *   npm run cutover:import -- [--in cutover-data/<dir>] [--service aem-suite-db] [--truncate] [--dry-run] [--yes]
 *                              [--tables A,B] [--exclude A,B] [--batch-size 500] [--key-name cutover-import] [--keep-key]
 *
 * The tables must exist (deploy the MTA to the new space first, the db-deployer creates them).
 * Tables that already contain rows are skipped - with --truncate their rows are deleted first.
 * Code lists from db/data (CredentialModes, ...) are deployed with the app: they are skipped unless --truncate.
 * Each table is one transaction: a failing table is rolled back (including the --truncate delete) and the
 * import stops; tables imported before stay committed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  cfTarget,
  type ColumnInfo,
  confirm,
  deleteServiceKey,
  fromText,
  getServiceKey,
  Hana,
  type Manifest,
  MANIFEST_FILE,
  type ManifestTable,
  printTarget,
  quoteIdent,
  readCsv,
  tableFilter
} from './hana'

const { values: args } = parseArgs({
  options: {
    in: { type: 'string' },
    service: { type: 'string', default: 'aem-suite-db' },
    truncate: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    yes: { type: 'boolean', short: 'y', default: false },
    tables: { type: 'string' },
    exclude: { type: 'string' },
    'batch-size': { type: 'string', default: '500' },
    'key-name': { type: 'string', default: 'cutover-import' },
    'keep-key': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false }
  }
})

/** A batch is also sent when its values reach this size (payload columns hold up to 10 MB) */
const MAX_BATCH_BYTES = 16 * 1024 * 1024

type Outcome = { table: string; status: 'imported' | 'skipped' | 'would import'; rows: number; note?: string }

async function main(): Promise<void> {
  if (args.help) {
    console.log('Usage: npm run cutover:import -- [--in <export dir>] [--service aem-suite-db] [--truncate] [--dry-run] [--yes] [--tables A,B] [--exclude A,B] [--batch-size 500] [--key-name cutover-import] [--keep-key]')
    return
  }
  const inDir = args.in ? resolve(args.in) : latestExport()
  console.log(`Import from ${inDir}`)
  const manifest = JSON.parse(readFileSync(join(inDir, MANIFEST_FILE), 'utf8')) as Manifest
  const service = args.service!
  const keyName = args['key-name']!
  const batchSize = Number(args['batch-size'])
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('--batch-size must be a positive integer')

  const target = cfTarget()
  printTarget(target)
  const { source } = manifest
  console.log(`Export from org "${source.org}", space "${source.space}" (${source.service}), ${manifest.exportedAt}`)
  if (source.api === target.api && source.org === target.org && source.space === target.space && source.service === service) {
    throw new Error('The target is the system the data was exported from - "cf target" the new space first')
  }
  if (!args['dry-run'] && !args.yes) {
    const mode = args.truncate ? ' DELETING the existing rows of the imported tables' : ''
    if (!(await confirm(`Import into "${service}" in org "${target.org}", space "${target.space}"${mode}?`))) {
      console.log('Cancelled')
      return
    }
  }

  const { credentials, created } = getServiceKey(service, keyName)
  try {
    const db = await Hana.connect(credentials)
    try {
      console.log(`Connected to ${credentials.host}, schema ${db.schema}\n`)
      const outcomes = await importTables(db, inDir, manifest, batchSize)
      printSummary(outcomes)
    } finally {
      db.close()
    }
  } finally {
    if (created && !args['keep-key']) deleteServiceKey(service, keyName)
  }
}

/** Without --in: the newest export below cutover-data/ (the default output of hana-export.ts) */
function latestExport(): string {
  const root = resolve('cutover-data')
  const exports = existsSync(root)
    ? readdirSync(root)
        .map((name) => join(root, name))
        .filter((dir) => existsSync(join(dir, MANIFEST_FILE)))
        .sort((a, b) => statSync(join(b, MANIFEST_FILE)).mtimeMs - statSync(join(a, MANIFEST_FILE)).mtimeMs)
    : []
  if (exports.length === 0) throw new Error(`No export found in ${root} - run "npm run cutover:export" or pass --in <dir>`)
  return exports[0]
}

async function importTables(db: Hana, inDir: string, manifest: Manifest, batchSize: number): Promise<Outcome[]> {
  const targetTables = await db.tables()
  const selected = tableFilter(args.tables, args.exclude)
  const outcomes: Outcome[] = []
  db.setAutoCommit(false)

  for (const table of manifest.tables.filter((t) => selected(t.name))) {
    const targetColumns = targetTables.get(table.name)
    if (!targetColumns) {
      outcomes.push({ table: table.name, status: 'skipped', rows: 0, note: 'table does not exist in the target' })
      continue
    }
    const { columns, notes } = matchColumns(table, targetColumns)
    const existing = await db.count(table.name)
    if (existing > 0 && !args.truncate) {
      outcomes.push({ table: table.name, status: 'skipped', rows: 0, note: `target has ${existing} rows (--truncate replaces them)` })
      continue
    }
    if (args['dry-run']) {
      const what = existing > 0 ? `would delete ${existing} rows first` : ''
      outcomes.push({ table: table.name, status: 'would import', rows: table.rows, note: [what, ...notes].filter(Boolean).join('; ') })
      continue
    }

    try {
      if (existing > 0) await db.exec(`DELETE FROM ${quoteIdent(table.name)}`)
      const rows = await insertRows(db, join(inDir, table.file), table, columns, batchSize)
      if (rows !== table.rows) throw new Error(`read ${rows} rows from ${table.file}, the manifest says ${table.rows}`)
      await db.commit()
      const deleted = existing > 0 ? `replaced ${existing} rows` : ''
      outcomes.push({ table: table.name, status: 'imported', rows, note: [deleted, ...notes].filter(Boolean).join('; ') })
      console.log(`  ${table.name.padEnd(50)} ${String(rows).padStart(8)} rows`)
    } catch (err) {
      await db.rollback()
      throw new Error(`Table ${table.name} (rolled back): ${(err as Error).message}`)
    }
  }
  return outcomes
}

/** The exported columns that also exist in the target; columns only on one side are reported, not fatal */
function matchColumns(table: ManifestTable, targetColumns: ColumnInfo[]): { columns: ColumnInfo[]; notes: string[] } {
  const targetNames = new Set(targetColumns.map((c) => c.name))
  const exportedNames = new Set(table.columns.map((c) => c.name))
  const dropped = table.columns.filter((c) => !targetNames.has(c.name)).map((c) => c.name)
  const missing = targetColumns.filter((c) => !exportedNames.has(c.name)).map((c) => c.name)
  const notes = [
    dropped.length ? `not in target, dropped: ${dropped.join(', ')}` : '',
    missing.length ? `not in export, default/NULL: ${missing.join(', ')}` : ''
  ].filter(Boolean)
  // the target's type decides the conversion (a column may have changed e.g. from NVARCHAR to NCLOB)
  const targetType = new Map(targetColumns.map((c) => [c.name, c.type]))
  const columns = table.columns.filter((c) => targetNames.has(c.name)).map((c) => ({ name: c.name, type: targetType.get(c.name)! }))
  return { columns, notes }
}

async function insertRows(db: Hana, file: string, table: ManifestTable, columns: ColumnInfo[], batchSize: number): Promise<number> {
  const records = readCsv(file)
  const header = (await records.next()).value as (string | null)[] | undefined
  const expected = table.columns.map((c) => c.name)
  if (!header || header.join(',') !== expected.join(',')) throw new Error(`header of ${table.file} does not match the manifest`)
  const indexes = columns.map((c) => expected.indexOf(c.name))

  const statement = await db.prepare(
    `INSERT INTO ${quoteIdent(table.name)} (${columns.map((c) => quoteIdent(c.name)).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
  )
  let rows = 0
  let batch: unknown[][] = []
  let batchBytes = 0
  const flush = async () => {
    if (batch.length === 0) return
    await statement.execBatch(batch)
    batch = []
    batchBytes = 0
  }
  try {
    for await (const record of records) {
      if (record.length !== expected.length) throw new Error(`${table.file}, record ${rows + 1}: ${record.length} fields, expected ${expected.length}`)
      batch.push(indexes.map((index, i) => fromText(record[index], columns[i])))
      batchBytes += record.reduce((sum, v) => sum + (v?.length ?? 0), 0)
      rows++
      if (batch.length >= batchSize || batchBytes >= MAX_BATCH_BYTES) await flush()
    }
    await flush()
  } finally {
    await statement.drop()
  }
  return rows
}

function printSummary(outcomes: Outcome[]): void {
  console.log('\nSummary')
  for (const o of outcomes) {
    console.log(`  ${o.table.padEnd(50)} ${o.status.padEnd(12)} ${String(o.rows).padStart(8)}${o.note ? `  (${o.note})` : ''}`)
  }
  const imported = outcomes.filter((o) => o.status !== 'skipped')
  const verb = args['dry-run'] ? 'Would import' : 'Imported'
  console.log(`\n${verb} ${imported.length} tables, ${imported.reduce((s, o) => s + o.rows, 0)} rows; skipped ${outcomes.length - imported.length}`)
}

main().catch((err: Error) => {
  console.error(`\nImport failed: ${err.message}`)
  process.exitCode = 1
})
