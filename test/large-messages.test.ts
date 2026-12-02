import cds from '@sap/cds'
import { setSessionFactory, stopAll } from '../srv/lib/solace/subscription-hub'
import { FakeSubscriberSession } from './fakes/solace'
import { createActive, resetDatabase, startServer, users, withAemSuiteConfig } from './helpers'

// Large messages in the live subscriber (user feedback: an 8 MB SalesOrder message broke the live view - the
// websocket handshake failed with 502/503 while the server restarted). The browser gets a preview of a large
// payload only; the server holds the full payload for a while, and "Save" stores the full message from there.

const { GET, POST } = startServer()
const { admin, tester } = users
const MB = 1024 * 1024
const PREVIEW = 512 * 1024

describe('large messages in the live subscriber', () => {
  let brokerId: string
  let sessions: FakeSubscriberSession[]
  let emitted: { event: string; data: Record<string, unknown> }[]

  /** a JSON payload of about this many bytes, like a big SalesOrder */
  const order = (bytes: number) => JSON.stringify({ salesOrder: '2500000634', items: 'x'.repeat(bytes - 40) })
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise(setImmediate)
  }
  const start = async () => {
    const res = await POST('/odata/v4/subscribe/start', { brokerId, sourceType: 'TOPIC', topics: ['siec/>'], password: 'pw' }, tester)
    expect(res.status).toBe(200)
    return res.data.subscriptionId as string
  }
  const deliver = async (payload: string) => {
    sessions[0].deliver({ topic: 'siec/s4hana/s4r100/SalesOrder/Changed/v1/2500000634', payload, contentType: 'application/json' })
    await settle()
  }
  const messages = () => emitted.filter((e) => e.event === 'message').map((e) => e.data)
  const fields = {
    broker_ID: '',
    source: 'siec/>',
    sourceType: 'TOPIC',
    topic: 'siec/s4hana/s4r100/SalesOrder/Changed/v1/2500000634',
    contentType: 'application/json',
    userProperties: '{}',
    deliveryMode: 'DIRECT'
  }
  /** "Save" of a message the live view got a preview of: the server takes the payload it holds */
  const saveFull = (subscriptionId: string, seq: number, auth: object = tester) =>
    POST('/odata/v4/subscribe/saveFullMessage', { ...fields, broker_ID: brokerId, subscriptionId, seq }, auth)
  /** "Save" of a message the live view shows in full */
  const save = (payload: string) => POST('/odata/v4/subscribe/ReceivedMessages', { ...fields, broker_ID: brokerId, payload }, tester)
  /** the stored payload - compared, not printed (a failure would print megabytes) */
  const stored = async (id: string) => ((await SELECT.one.from('aem.suite.ReceivedMessages', id).columns('payload', 'brokerName')) as { payload: string; brokerName: string })

  beforeAll(async () => {
    await resetDatabase()
    ;({ ID: brokerId } = await createActive(
      POST,
      'admin',
      'Brokers',
      { name: 'qa', credentialMode: 'DIRECT', url: 'qa.example', msgVpn: 'qa-vpn', username: 'solace-cloud-client' },
      admin
    ))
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

  it('sends the browser only a preview of an 8 MB message, with the real size', async () => {
    await start()
    const full = order(8 * MB)
    await deliver(full)
    const [m] = messages()
    expect(m.truncated).toBe(true)
    expect(Buffer.byteLength(String(m.payload))).toBeLessThanOrEqual(PREVIEW + 100)
    // the Size column shows the size of the message, not of the preview
    expect(m.size).toBe(Buffer.byteLength(full))
  })

  it('saves the full payload of a message the live view only shows in part', async () => {
    const subscriptionId = await start()
    const full = order(8 * MB)
    await deliver(full)
    const res = await saveFull(subscriptionId, 1)
    expect(res.status).toBe(200)
    const row = await stored(res.data.ID)
    expect(row.payload === full).toBe(true)
    // like any saved message
    expect(row.brokerName).toBe('qa')
  })

  it('saves a message of a few hundred KB that the live view shows in full', async () => {
    await start()
    const payload = order(400 * 1024)
    await deliver(payload)
    expect(messages()[0].truncated).toBe(false)
    const res = await save(payload)
    expect(res.status).toBe(201)
    expect((await stored(res.data.ID)).payload === payload).toBe(true)
  })

  it('gives the held payload only to the owner of the subscription', async () => {
    const subscriptionId = await start()
    await deliver(order(2 * MB))
    const res = await saveFull(subscriptionId, 1, admin)
    expect(res.status).toBe(403)
  })

  it('holds full payloads up to a limit; a message dropped from there cannot be saved in full', async () =>
    withAemSuiteConfig({ subscriptions: { maxPayloadBytes: 1024, maxHeldBytes: 5 * 1024 } }, async () => {
      const subscriptionId = await start()
      for (let i = 0; i < 3; i++) await deliver(order(2 * 1024))
      // 3 x 2 KB do not fit into 5 KB: the oldest is gone
      const gone = await saveFull(subscriptionId, 1)
      expect(gone.status).toBe(410)
      expect(gone.data.error.message).toMatch(/no longer held/)
      const kept = await saveFull(subscriptionId, 3)
      expect(kept.status).toBe(200)
      expect((await stored(kept.data.ID)).payload).toHaveLength(order(2 * 1024).length)
    }))

  describe('"Download JSON": the full payload of a previewed message', () => {
    const fullPayload = (subscriptionId: string, seq: number, auth: object = tester) =>
      GET(`/odata/v4/subscribe/fullPayload(subscriptionId=${subscriptionId},seq=${seq})`, auth)

    it('returns the full 8 MB payload to the owner of the subscription', async () => {
      const subscriptionId = await start()
      const full = order(8 * MB)
      await deliver(full)
      const res = await fullPayload(subscriptionId, 1)
      expect(res.status).toBe(200)
      expect(res.data.value === full).toBe(true)
    })

    it('refuses other users, and says so when the payload is no longer held', async () =>
      withAemSuiteConfig({ subscriptions: { maxPayloadBytes: 1024, maxHeldBytes: 3 * 1024 } }, async () => {
        const subscriptionId = await start()
        for (let i = 0; i < 2; i++) await deliver(order(2 * 1024))
        expect((await fullPayload(subscriptionId, 2, admin)).status).toBe(403)
        const gone = await fullPayload(subscriptionId, 1)
        expect(gone.status).toBe(410)
        expect(gone.data.error.message).toMatch(/no longer held/)
      }))
  })
})
