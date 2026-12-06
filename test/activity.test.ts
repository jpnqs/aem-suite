import cds from '@sap/cds'
import { RateMeter } from '../srv/lib/core/rate-meter'
import { waitForRun } from '../srv/lib/runs/test-runner'
import { setSessionFactory, startSubscription, stopAll } from '../srv/lib/solace/subscription-hub'
import { FakeSubscriberSession } from './fakes/solace'
import { createActive, fakeBroker, resetDatabase, startServer, users, waitFor } from './helpers'

// Server Activity app: every user's live subscriptions and runs, the limits and the server - and Stop for any of them.

const { GET, POST } = startServer()
const { admin, tester, operator, configurator } = users
const ACTIVITY = '/odata/v4/activity'

type Overview = {
  subscriptions: Record<string, unknown>[]
  runs: Record<string, unknown>[]
  [k: string]: unknown
}
const overview = async (auth: object = operator) => (await GET(`${ACTIVITY}/overview()`, auth)).data as Overview

describe('rate meter', () => {
  it('averages the events of the last seconds, older ones fall out', () => {
    let now = 1_000_000
    const meter = new RateMeter(10, () => now)
    for (let i = 0; i < 20; i++) meter.add()
    expect(meter.perSecond()).toBe(2)
    now += 5000
    meter.add(10)
    expect(meter.perSecond()).toBe(3)
    now += 6000
    // the first 20 are older than 10 s now
    expect(meter.perSecond()).toBe(1)
    now += 20_000
    expect(meter.perSecond()).toBe(0)
  })
})

describe('server activity', () => {
  const { published } = fakeBroker(1)
  let broker: { ID: string }
  let sessions: FakeSubscriberSession[]
  let emitted: { event: string; data: Record<string, unknown> }[]

  const subscribe = (owner: string) => startSubscription({ brokerId: broker.ID, sourceType: 'TOPIC', topics: ['acme/>'], owner, password: 'pw' })

  beforeAll(async () => {
    await resetDatabase()
    broker = await createActive(POST, 'admin', 'Brokers', { name: 'dev', credentialMode: 'DIRECT', url: 'dev.example', msgVpn: 'vpn', username: 'u' }, admin)
    await INSERT.into('aem.suite.Users').entries({ ID: 'tester', name: 'Tess Tester' })
    const live = await cds.connect.to('LiveService')
    jest.spyOn(live, 'emit').mockImplementation((async (event: string, data: Record<string, unknown>) => {
      emitted.push({ event, data })
    }) as never)
  })

  beforeEach(() => {
    sessions = []
    emitted = []
    setSessionFactory(async () => {
      const s = new FakeSubscriberSession()
      sessions.push(s)
      return s
    })
  })

  afterEach(async () => {
    await stopAll()
    setSessionFactory()
  })

  afterAll(() => jest.restoreAllMocks())

  it('is for operators (and admins) only', async () => {
    for (const auth of [tester, configurator]) expect((await GET(`${ACTIVITY}/overview()`, auth)).status).toBe(403)
    for (const auth of [operator, admin]) expect((await GET(`${ACTIVITY}/overview()`, auth)).status).toBe(200)
    expect((await POST(`${ACTIVITY}/stopAllRuns`, {}, tester)).status).toBe(403)
  })

  it('shows every user\'s subscriptions with their figures, the limits and the server', async () => {
    const id = await subscribe('tester')
    await subscribe('ada')
    for (let i = 0; i < 3; i++) sessions[0].deliver({ topic: 'acme/orders', payload: '{"a":1}' })

    const data = await overview()
    expect(data.subscriptions).toHaveLength(2)
    const mine = data.subscriptions.find((s) => s.subscriptionId === id)!
    expect(mine).toMatchObject({
      owner: 'tester',
      ownerName: 'Tess Tester',
      brokerName: 'dev',
      sourceType: 'TOPIC',
      source: 'acme/>',
      state: 'ACTIVE',
      messageCount: 3,
      dropped: 0
    })
    expect(Number(mine.bytes)).toBe(21)
    expect(Number(mine.messagesPerSecond)).toBeGreaterThan(0)
    expect(new Date(String(mine.idleClosesAt)).getTime()).toBeGreaterThan(Date.now())
    expect(mine.lastMessageAt).toBeTruthy()
    expect(data).toMatchObject({ maxSubscriptionsPerUser: 5, maxActiveRuns: 20, maxActiveRunsPerUser: 5, maxMessagesPerSecond: 100 })
    expect(Number(data.subscriptionMessagesPerSecond)).toBeGreaterThan(0)
    expect(data.uptimeSeconds).toBeGreaterThanOrEqual(0)
    expect(Number(data.heapUsedBytes)).toBeGreaterThan(0)
    expect(Number(data.rssBytes)).toBeGreaterThan(0)
  })

  it('stops anyone\'s subscription, tells its page who did it and logs it', async () => {
    const id = await subscribe('tester')
    const res = await POST(`${ACTIVITY}/stopSubscription`, { subscriptionId: id }, operator)
    expect(res.data.value).toBe(true)
    expect(emitted).toContainEqual({
      event: 'subscriptionStatus',
      data: expect.objectContaining({ subscriptionId: id, status: 'STOPPED_BY_OPERATOR', message: 'Stopped by operator operator' })
    })
    expect((await overview()).subscriptions).toHaveLength(0)
    // already gone
    expect((await POST(`${ACTIVITY}/stopSubscription`, { subscriptionId: id }, operator)).data.value).toBe(false)
    const logged = await SELECT.from('aem.suite.AuditLog').where({ action: 'stopSubscription', user: 'operator' })
    expect(logged[0]).toMatchObject({ actionText: 'Stopped a subscription (operator)', service: 'ActivityService' })
    expect(logged[0].details).toContain(id)
  })

  it('stops all subscriptions at once', async () => {
    await subscribe('tester')
    await subscribe('ada')
    expect((await POST(`${ACTIVITY}/stopAllSubscriptions`, {}, operator)).data.value).toBe(2)
    expect((await overview()).subscriptions).toHaveLength(0)
  })

  it('shows running runs with their progress and stops them with the operator as the reason', async () => {
    const tc = await createActive(POST, 'test', 'TestCases', { name: 'Slow', topic: 'run/slow', payload: '{}', deliveryMode: 'PERSISTENT' })
    const started = await POST(
      '/odata/v4/test/runTests',
      { testCaseIds: [tc.ID], brokerIds: [broker.ID], credentials: [{ brokerId: broker.ID, password: 'pw' }], options: { repetitions: 100, delayMs: 200 } },
      tester
    )
    const runId = started.data.runId as string
    await waitFor(() => published.length > 1, 5000, 'the first messages')

    const run = (await overview()).runs.find((r) => r.runId === runId)!
    expect(run).toMatchObject({ startedBy: 'tester', startedByName: 'Tess Tester', total: 100, brokers: 'dev' })
    expect(Number(run.done)).toBeGreaterThan(0)
    expect(Number(run.messagesPerSecond)).toBeGreaterThan(0)

    expect((await POST(`${ACTIVITY}/stopRun`, { runId }, operator)).data.value).toBe(true)
    await waitForRun(runId)
    const skipped = await SELECT.one.from('aem.suite.RunResults').columns('errorMessage').where({ run_ID: runId, status: 'SKIPPED' })
    expect(skipped.errorMessage).toBe('Skipped: the run was stopped by operator operator')
    expect((await overview()).runs).toHaveLength(0)
    expect((await POST(`${ACTIVITY}/stopRun`, { runId }, operator)).data.value).toBe(false)
    const logged = await SELECT.one.from('aem.suite.AuditLog').where({ action: 'stopRun' })
    expect(logged).toMatchObject({ target: 'TestRuns', targetId: runId, runId })
  })

  it('counts the server\'s subscriptions on the operator\'s start page', async () => {
    await subscribe('tester')
    const home = async (auth: object) => (await GET('/odata/v4/home/overview()', auth)).data as Record<string, unknown>
    expect((await home(operator)).serverSubscriptions).toBe(1)
    expect((await home(tester)).serverSubscriptions ?? null).toBeNull()
  })
})
