import cds from '@sap/cds'
import { config } from './lib/core/config'
import { activeRunIds, cancelRun, runActivity } from './lib/runs/test-runner'
import { heldPayloadUsage, stopSubscriptionByOperator, subscriptionActivity } from './lib/solace/subscription-hub'

const round1 = (n: number) => Math.round(n * 10) / 10

export default class ActivityService extends cds.ApplicationService {
  async init() {
    this.on('overview', () => overview())

    this.on('stopSubscription', (req) => stopSubscriptionByOperator((req.data as { subscriptionId: string }).subscriptionId, req.user.id))

    this.on('stopRun', (req) => stopRun((req.data as { runId: string }).runId, req.user))

    this.on('stopAllSubscriptions', async (req) => {
      const ids = subscriptionActivity()
        .map((s) => s.subscriptionId)
        .filter((id): id is string => !!id)
      const stopped = await Promise.all(ids.map((id) => stopSubscriptionByOperator(id, req.user.id)))
      return stopped.filter(Boolean).length
    })

    this.on('stopAllRuns', async (req) => {
      const stopped = await Promise.all(activeRunIds().map((id) => stopRun(id, req.user)))
      return stopped.filter(Boolean).length
    })

    return super.init()
  }
}

/** False when the run is not running (any more): it ended between the page's refresh and the click. */
async function stopRun(runId: string, user: cds.User): Promise<boolean> {
  try {
    await cancelRun(runId, user)
    return true
  } catch (e) {
    if ((e as { status?: number }).status === 409) return false
    throw e
  }
}

async function overview() {
  const subscriptions = subscriptionActivity()
  const runIds = activeRunIds()
  const runRows = runIds.length
    ? ((await SELECT.from('aem.suite.TestRuns').columns('ID', 'summary', 'createdBy', 'startedAt', 'totalCount').where({ ID: { in: runIds } }).orderBy('startedAt')) as {
        ID: string
        summary: string | null
        createdBy: string | null
        startedAt: string | null
        totalCount: number | null
      }[])
    : []
  const brokersOfRuns = runIds.length
    ? ((await SELECT.from('aem.suite.RunResults').columns('run_ID', 'brokerName').where({ run_ID: { in: runIds } }).groupBy('run_ID', 'brokerName')) as {
        run_ID: string
        brokerName: string | null
      }[])
    : []
  const users = [...new Set([...subscriptions.map((s) => s.owner), ...runRows.map((r) => r.createdBy ?? '')].filter(Boolean))]
  const names = new Map(
    users.length ? ((await SELECT.from('aem.suite.Users').columns('ID', 'name').where({ ID: { in: users } })) as { ID: string; name: string | null }[]).map((u) => [u.ID, u.name]) : []
  )
  // subscriptions still connecting have no broker name yet
  const missingBrokers = [...new Set(subscriptions.filter((s) => !s.brokerName).map((s) => s.brokerId))]
  const brokerNames = new Map(
    missingBrokers.length
      ? ((await SELECT.from('aem.suite.Brokers').columns('ID', 'name').where({ ID: { in: missingBrokers } })) as { ID: string; name: string }[]).map((b) => [b.ID, b.name])
      : []
  )

  const runs = runRows.map((r) => {
    const live = runActivity(r.ID)
    return {
      runId: r.ID,
      summary: r.summary,
      startedBy: r.createdBy,
      startedByName: names.get(r.createdBy ?? '') ?? null,
      startedAt: r.startedAt,
      total: live?.total ?? r.totalCount ?? 0,
      done: live?.done ?? 0,
      passed: live?.passed ?? 0,
      failed: live?.failed ?? 0,
      skipped: live?.skipped ?? 0,
      messagesPerSecond: live?.messagesPerSecond ?? 0,
      brokers: brokersOfRuns
        .filter((b) => b.run_ID === r.ID && b.brokerName)
        .map((b) => b.brokerName)
        .sort()
        .join(', ')
    }
  })

  const { subscriptions: subs, runs: runLimits } = config()
  const memory = process.memoryUsage()
  const held = heldPayloadUsage()
  const uptime = process.uptime()
  return {
    at: new Date().toISOString(),
    startedAt: new Date(Date.now() - uptime * 1000).toISOString(),
    uptimeSeconds: Math.floor(uptime),
    heapUsedBytes: memory.heapUsed,
    heapTotalBytes: memory.heapTotal,
    rssBytes: memory.rss,
    webSocketConnections: webSocketConnections(),
    maxSubscriptionsPerUser: subs.maxPerUser,
    maxMessagesPerSecond: subs.maxMessagesPerSecond,
    maxBytesPerSecond: subs.maxBytesPerSecond,
    idleTimeoutSeconds: Math.round(subs.idleTimeoutMs / 1000),
    consumeIdleTimeoutSeconds: Math.round(Math.min(subs.consumeIdleTimeoutMs, subs.idleTimeoutMs) / 1000),
    heldPayloadBytes: held.bytes,
    maxHeldPayloadBytes: held.max,
    maxActiveRuns: runLimits.maxActive,
    maxActiveRunsPerUser: runLimits.maxActivePerUser,
    subscriptionMessagesPerSecond: round1(subscriptions.reduce((sum, s) => sum + s.messagesPerSecond, 0)),
    runMessagesPerSecond: round1(runs.reduce((sum, r) => sum + r.messagesPerSecond, 0)),
    subscriptions: subscriptions.map((s) => ({ ...s, ownerName: names.get(s.owner) ?? null, brokerName: s.brokerName ?? brokerNames.get(s.brokerId) ?? null })),
    runs
  }
}

/** The clients of the websocket server of @cap-js-community/websocket (cds.wss, a "ws" server); null without one. */
function webSocketConnections(): number | null {
  const wss = (cds as unknown as { wss?: { clients?: Set<unknown> } }).wss
  return wss?.clients ? wss.clients.size : null
}
