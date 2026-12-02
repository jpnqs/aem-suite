import { Brokers, TestCases } from '#cds-models/aem/suite'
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

/**
 * The broker the given test cases and folders run on by default: a test case's own default broker, else the one of
 * the nearest folder above it. Folders stand for every test case below them. Returns null when the test cases have
 * different (or no) default brokers, or the broker is not active (or no longer exists).
 */
export async function defaultBrokerOf(ids: string[]): Promise<DefaultBroker | null> {
  const tree = await loadTree()
  const tests = tree.expandToTests(ids ?? [])
  if (!tests.length) return null
  const rows = (await SELECT.from(TestCases).columns('ID', 'defaultBroker_ID').where({ defaultBroker_ID: { '!=': null } })) as {
    ID: string
    defaultBroker_ID: string
  }[]
  const own = new Map(rows.map((r) => [r.ID, r.defaultBroker_ID]))
  // the node itself, then its folders from the nearest up
  const effective = (id: string) => [id, ...tree.ancestors(id).map((a) => a.ID).reverse()].map((n) => own.get(n)).find(Boolean) ?? null
  const brokerIds = new Set(tests.map(effective))
  if (brokerIds.size !== 1) return null
  const [brokerId] = brokerIds
  if (!brokerId) return null
  const broker = (await SELECT.one.from(Brokers).columns('ID', 'name', 'credentialMode', 'production').where({ ID: brokerId, active: true })) as
    | { ID: string; name: string; credentialMode: string; production: boolean | null }
    | undefined
  if (!broker) return null
  const production = !!broker.production
  return { ...broker, production, direct: broker.credentialMode === 'DESTINATION' && !production }
}
