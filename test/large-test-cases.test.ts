import cds from '@sap/cds'
import { loadRunTestCases } from '../srv/lib/runs/test-case-spec'
import { createActive, draft, fakeBroker, resetDatabase, runAndWait, startServer, users } from './helpers'

// Test cases with large payloads (user feedback: an 8 MB SalesOrder message, downloaded from the live view as
// JSON, should become a test case). Payloads up to 10 MB are saved and sent in full; a run result keeps only the
// first 1 MB of what it sent, so repeated runs of a large test case do not fill the database.

const { POST, PATCH } = startServer()
const { admin, tester } = users
const MB = 1024 * 1024

describe('test cases with large payloads', () => {
  const { published } = fakeBroker()
  let brokerId: string

  /** a JSON payload of about this many bytes, like a big SalesOrder */
  const order = (bytes: number) => JSON.stringify({ salesOrder: '2500000634', items: 'x'.repeat(bytes - 40) })
  const payloadOf = async (id: string) => ((await SELECT.one.from('aem.suite.TestCases', id).columns('payload')) as { payload: string }).payload

  beforeAll(async () => {
    await resetDatabase()
    ;({ ID: brokerId } = await createActive(
      POST,
      'admin',
      'Brokers',
      { name: 'qa', credentialMode: 'DIRECT', url: 'qa.example', msgVpn: 'qa-vpn', username: 'solace-cloud-client' },
      admin
    ))
  })

  it('saves an 8 MB payload in a test case', async () => {
    const payload = order(8 * MB)
    const { data: created } = await POST('/odata/v4/test/TestCases', {}, tester)
    const edited = await PATCH(`/odata/v4/test/TestCases(ID=${created.ID},IsActiveEntity=false)`, { name: 'Big order', topic: 'siec/orders/big', payload }, tester)
    expect(edited.status).toBe(200)
    const saved = await draft.activate(POST, 'test', 'TestCases', created.ID)
    expect(saved.status).toBe(201)
    // compared, not printed (a failure would print megabytes)
    expect((await payloadOf(created.ID)) === payload).toBe(true)
  })

  it('refuses a payload above 10 MB with the limit in the message', async () => {
    const { data: created } = await POST('/odata/v4/test/TestCases', {}, tester)
    await PATCH(`/odata/v4/test/TestCases(ID=${created.ID},IsActiveEntity=false)`, { name: 'Too big', topic: 'siec/orders/big', payload: order(11 * MB) }, tester)
    const saved = await draft.activate(POST, 'test', 'TestCases', created.ID)
    expect(saved.status).toBe(400)
    expect(saved.data.error.message).toMatch(/at most 10485760/)
  })

  it('sends an 8 MB test case in full; its run result keeps the first 1 MB', async () => {
    const payload = order(8 * MB)
    const tc = await createActive(POST, 'test', 'TestCases', { name: 'Big order run', topic: 'siec/orders/run', payload })
    const res = await runAndWait(POST, { testCaseIds: [tc.ID], brokerIds: [brokerId] })
    expect(res.status).toBe(200)
    expect(published.at(-1)!.spec.payload === payload).toBe(true)
    const [result] = (await SELECT.from('aem.suite.RunResults').columns('status', 'resolvedPayload').where({ run_ID: res.data.runId })) as {
      status: string
      resolvedPayload: string
    }[]
    expect(result.status).toBe('PASSED')
    expect(Buffer.byteLength(result.resolvedPayload)).toBeLessThanOrEqual(MB + 100)
    expect(result.resolvedPayload).toMatch(/\[truncated\]$/)
  })

  it('sends several large test cases in full without holding their payloads for the whole run', async () => {
    const payloads = [order(3 * MB), order(4 * MB), order(5 * MB)]
    const ids: string[] = []
    for (const [i, payload] of payloads.entries()) ids.push((await createActive(POST, 'test', 'TestCases', { name: `Big ${i}`, topic: `siec/orders/many/${i}`, payload })).ID)
    const small = await createActive(POST, 'test', 'TestCases', { name: 'Small', topic: 'siec/orders/small', payload: '{"a":1}' })

    // what a run keeps in memory: small payloads, not the large ones (they are read when they are sent)
    const kept = await cds.db.tx(() => loadRunTestCases([...ids, small.ID]))
    expect(kept.map((t) => t.payload ?? null)).toEqual([null, null, null, '{"a":1}'])

    const before = published.length
    const res = await runAndWait(POST, { testCaseIds: [...ids, small.ID], brokerIds: [brokerId] })
    expect(res.status).toBe(200)
    const sent = published.slice(before).map((p) => p.spec.payload)
    expect(sent.map((p) => p.length)).toEqual([...payloads, '{"a":1}'].map((p) => p.length))
    expect(sent.every((p, i) => p === [...payloads, '{"a":1}'][i])).toBe(true)
  })

  it('turns a saved 8 MB message into a test case', async () => {
    const ID = cds.utils.uuid()
    const payload = order(8 * MB)
    await INSERT.into('aem.suite.ReceivedMessages').entries({ ID, topic: 'siec/orders/saved', payload, contentType: 'application/json', source: 'siec/>', sourceType: 'TOPIC' })
    const res = await POST(`/odata/v4/subscribe/ReceivedMessages(${ID})/SubscribeService.createTestCase`, {}, tester)
    expect(res.status).toBe(200)
    // pretty-printed, like every test case made from a message
    expect(JSON.parse(await payloadOf(res.data.ID))).toEqual(JSON.parse(payload))
  })
})
