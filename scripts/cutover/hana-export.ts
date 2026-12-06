/**
 * Cutover, step 1: exports all tables of the HDI container in the current cf space to CSV files.
 *
 *   cf login && cf target -o <org> -s <space>     (source: the old system line)
 *   npm run cutover:export -- [--service aem-suite-db] [--out <dir>] [--tables A,B] [--exclude A,B]
 *                              [--include-drafts] [--key-name cutover-export] [--keep-key]
 *
 * Connects with a service key of the HDI container (created if missing, deleted afterwards unless --keep-key).
 * Writes one <TABLE>.csv per table plus manifest.json (column types, row counts) - the input of hana-import.ts.
 * Default output: cutover-data/<service>-<timestamp> (git-ignored). The files contain the test data in clear
 * text: delete them after the import.
 */
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  cfTarget,
  csvLine,
  deleteServiceKey,
  getServiceKey,
  Hana,
  isDraftTable,
  type Manifest,
  MANIFEST_FILE,
  type ManifestTable,
  printTarget,
  quoteIdent,
  selectExpression,
  tableFilter,
  toText
} from './hana'

const { values: args } = parseArgs({
  options: {
    service: { type: 'string', default: 'aem-suite-db' },
    out: { type: 'string' },
    tables: { type: 'string' },
    exclude: { type: 'string' },
    'include-drafts': { type: 'boolean', default: false },
    'key-name': { type: 'string', default: 'cutover-export' },
    'keep-key': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false }
  }
})

async function main(): Promise<void> {
  if (args.help) {
    console.log('Usage: npm run cutover:export -- [--service aem-suite-db] [--out <dir>] [--tables A,B] [--exclude A,B] [--include-drafts] [--key-name cutover-export] [--keep-key]')
    return
  }
  const service = args.service!
  const keyName = args['key-name']!
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const outDir = resolve(args.out ?? join('cutover-data', `${service}-${stamp}`))
  if (existsSync(outDir) && readdirSync(outDir).length > 0) throw new Error(`Output directory ${outDir} is not empty`)

  const target = cfTarget()
  printTarget(target)

  const { credentials, created } = getServiceKey(service, keyName)
  try {
    const db = await Hana.connect(credentials)
    try {
      console.log(`Connected to ${credentials.host}, schema ${db.schema}`)
      const manifest = await exportTables(db, outDir, {
        ...target,
        service,
        schema: db.schema
      })
      const total = manifest.tables.reduce((sum, t) => sum + t.rows, 0)
      console.log(`\nExported ${manifest.tables.length} tables, ${total} rows to ${outDir}`)
    } finally {
      db.close()
    }
  } finally {
    if (created && !args['keep-key']) deleteServiceKey(service, keyName)
  }
}

async function exportTables(db: Hana, outDir: string, source: Manifest['source']): Promise<Manifest> {
  const selected = tableFilter(args.tables, args.exclude)
  const tables = [...(await db.tables())].filter(([name]) => selected(name) && (args['include-drafts'] || !isDraftTable(name)))
  if (tables.length === 0) throw new Error(`No tables found in schema ${db.schema} (check --tables / --exclude)`)

  mkdirSync(outDir, { recursive: true })
  const manifest: Manifest = { exportedAt: new Date().toISOString(), source, tables: [] }

  for (const [name, columns] of tables) {
    const file = `${name.replace(/[^\w.-]/g, '_')}.csv`
    const out = createWriteStream(join(outDir, file), { encoding: 'utf8' })
    const write = async (line: string) => {
      if (!out.write(line)) await once(out, 'drain')
    }
    let rows = 0
    try {
      await write(csvLine(columns.map((c) => c.name)))
      const sql = `SELECT ${columns.map(selectExpression).join(', ')} FROM ${quoteIdent(name)}`
      for await (const row of db.stream(sql)) {
        await write(csvLine(columns.map((c) => toText(row[c.name], c))))
        rows++
      }
    } finally {
      out.end()
      await once(out, 'close')
    }
    const entry: ManifestTable = { name, file, rows, columns }
    manifest.tables.push(entry)
    console.log(`  ${name.padEnd(50)} ${String(rows).padStart(8)} rows`)
  }

  writeFileSync(join(outDir, MANIFEST_FILE), JSON.stringify(manifest, null, 2))
  return manifest
}

main().catch((err: Error) => {
  console.error(`\nExport failed: ${err.message}`)
  process.exitCode = 1
})
