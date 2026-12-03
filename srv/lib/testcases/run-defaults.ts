import { Brokers, TestCases } from '#cds-models/aem/suite'
import { config } from '../core/config'
import { loadTree } from './tree'

/** The default broker of a selection, with what the Run dialog needs to decide whether to ask. */
export interface DefaultBroker {
  ID: string
  name: string
  credentialMode: string
  production: boolean
  /** true: Run starts on it right away - it needs no password (BTP destination) and is no production broker */
  direct: boolean
}

/** What the Run dialog starts with (TestService.runDefaults); null = the test cases differ, or none is set. */
export interface RunDefaults {
  broker: DefaultBroker | null
  repetitions: number | null
  delayMs: number | null
  stopOnFailure: boolean | null
}

/** The elements of aem.suite.TestCases in the Run section of the object page. */
const COLUMNS = ['defaultBroker_ID', 'defaultRepetitions', 'defaultDelayMs', 'defaultStopOnFailure'] as const
type Column = (typeof COLUMNS)[number]
type Row = { ID: string } & { [C in Column]?: string | number | boolean | null }

/**
 * The run defaults of the given test cases and folders: for each setting a test case's own value, else the one of
 * the nearest folder above it. Folders stand for every test case below them. A setting is null when the test cases
 * have different (or no) values; the broker also when it is not active (or no longer exists).
 */
export async function runDefaultsOf(ids: string[]): Promise<RunDefaults> {
  const none: RunDefaults = { broker: null, repetitions: null, delayMs: null, stopOnFailure: null }
  const tree = await loadTree()
  const tests = tree.expandToTests(ids ?? [])
  if (!tests.length) return none
  const rows = (await SELECT.from(TestCases).columns('ID', ...COLUMNS)) as Row[]
  const own = new Map(rows.map((r) => [r.ID, r]))
  /** the value the test case runs with: its own, else the one of its folders from the nearest up */
  const effective = (id: string, column: Column) => {
    for (const n of [id, ...tree.ancestors(id).map((a) => a.ID).reverse()]) {
      const v = own.get(n)?.[column]
      if (v !== null && v !== undefined) return v
    }
    return null
  }
  /** the value all test cases agree on, else null */
  const common = (column: Column) => {
    const values = new Set(tests.map((t) => effective(t, column)))
    return values.size === 1 ? [...values][0] : null
  }
  return {
    broker: await brokerOf(common('defaultBroker_ID') as string | null),
    repetitions: common('defaultRepetitions') as number | null,
    delayMs: common('defaultDelayMs') as number | null,
    stopOnFailure: common('defaultStopOnFailure') as boolean | null
  }
}

async function brokerOf(brokerId: string | null): Promise<DefaultBroker | null> {
  if (!brokerId) return null
  const broker = (await SELECT.one.from(Brokers).columns('ID', 'name', 'credentialMode', 'production').where({ ID: brokerId, active: true })) as
    | { ID: string; name: string; credentialMode: string; production: boolean | null }
    | undefined
  if (!broker) return null
  const production = !!broker.production
  return { ...broker, production, direct: broker.credentialMode === 'DESTINATION' && !production }
}

/** Checks repetitions and delay of the Run section against the limits of a run (cds.aemSuite.runs). */
export function validateRunDefaults(
  d: { defaultRepetitions?: number | null; defaultDelayMs?: number | null },
  reject: (status: number, message: string, target: string) => void
): void {
  const { maxRepetitions, maxDelayMs } = config().runs
  const r = d.defaultRepetitions
  if (r !== null && r !== undefined && (!Number.isInteger(r) || r < 1 || r > maxRepetitions))
    reject(400, `Repetitions must be a whole number from 1 to ${maxRepetitions}`, 'defaultRepetitions')
  const ms = d.defaultDelayMs
  if (ms !== null && ms !== undefined && (!Number.isInteger(ms) || ms < 0 || ms > maxDelayMs))
    reject(400, `The delay between messages must be from 0 to ${maxDelayMs} ms`, 'defaultDelayMs')
}
