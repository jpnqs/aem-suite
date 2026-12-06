import cds from '@sap/cds'
import { Brokers, ReceivedMessages, TestCases, TestRuns } from '#cds-models/aem/suite'
import { listSubscriptions, subscriptionActivity } from './lib/solace/subscription-hub'
import { runOutcome } from './lib/runs/test-runner'

const DAY_MS = 24 * 60 * 60 * 1000
const RECENT_DAYS = 7
const LAST_RUNS = 5

/** count(1) of an entity (the typed query API has no overload for a union of entities, hence the cast) */
const count = async (entity: typeof TestCases | typeof TestRuns | typeof ReceivedMessages, where?: Record<string, unknown>): Promise<number> => {
  const query = SELECT.one.from(entity as typeof TestCases).columns('count(1) as n')
  const row = (await (where ? query.where(where) : query)) as { n: number } | undefined
  return Number(row?.n ?? 0)
}

export default class HomeService extends cds.ApplicationService {
  async init() {
    this.on('overview', async (req) => {
      const user = req.user.id
      // the login's first name (XSUAA / IAS token: given_name); mocked and technical users have none
      const firstName = String((req.user.attr as { givenName?: string } | undefined)?.givenName ?? '').trim() || null
      const tester = req.user.is('Tester')
      const configurator = req.user.is('Configurator')
      const operator = req.user.is('Operator')
      // without a role of the suite there is nothing to show but the help
      if (!tester) return { user, firstName, tester, configurator, operator, lastRuns: [] }

      const since = new Date(Date.now() - RECENT_DAYS * DAY_MS).toISOString()
      const [testCases, folders, myTestCases, savedMessages, recent, lastRuns, brokers] = await Promise.all([
        count(TestCases, { kind: 'TEST' }),
        count(TestCases, { kind: 'FOLDER' }),
        count(TestCases, { kind: 'TEST', createdBy: user }),
        count(ReceivedMessages),
        SELECT.from(TestRuns).columns('status', 'passedCount', 'failedCount').where({ startedAt: { '>=': since } }),
        SELECT.from(TestRuns)
          .columns('ID', 'summary', 'startedAt', 'createdBy', 'status', 'totalCount', 'passedCount', 'failedCount')
          .orderBy('startedAt desc')
          .limit(LAST_RUNS),
        SELECT.from(Brokers).columns('name', 'lastConnectionStatus').where({ active: true }).orderBy('name')
      ])

      const resultsPassed = recent.reduce((s, r) => s + (r.passedCount ?? 0), 0)
      const resultsFailed = recent.reduce((s, r) => s + (r.failedCount ?? 0), 0)
      return {
        user,
        firstName,
        tester,
        configurator,
        operator,
        testCases,
        folders,
        myTestCases,
        runsLast7Days: recent.length,
        runningRuns: await count(TestRuns, { status: 'RUNNING' }),
        resultsPassed,
        resultsFailed,
        lastRuns: lastRuns.map((r) => ({
          ID: r.ID,
          summary: r.summary,
          startedAt: r.startedAt,
          startedBy: r.createdBy,
          outcome: runOutcome(r),
          totalCount: r.totalCount,
          passedCount: r.passedCount,
          failedCount: r.failedCount
        })),
        brokers: brokers.length,
        brokersOk: brokers.filter((b) => b.lastConnectionStatus === 'OK').length,
        brokersFailing: brokers.filter((b) => b.lastConnectionStatus === 'ERROR').length,
        brokersUntested: brokers.filter((b) => !b.lastConnectionStatus).length,
        failingBrokers: brokers.filter((b) => b.lastConnectionStatus === 'ERROR').map((b) => b.name),
        savedMessages,
        liveSubscriptions: listSubscriptions(user).length,
        serverSubscriptions: operator ? subscriptionActivity().length : null
      }
    })
    return super.init()
  }
}
