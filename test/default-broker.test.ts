import cds from '@sap/cds'
import { createActive, draft, resetDatabase, startServer, users } from './helpers'

const { GET, POST, PATCH } = startServer()
const { tester } = users

// TestCases.defaultBroker: the Run dialog starts on it without the broker selection (lib/testcases/default-broker.ts)
describe('default broker of test cases and folders', () => {
  const dest = cds.utils.uuid()
  const other = cds.utils.uuid()
  const direct = cds.utils.uuid()
  const prod = cds.utils.uuid()
  const off = cds.utils.uuid()

  const defaultOf = async (...testCaseIds: string[]) => {
    const res = await POST('/odata/v4/test/defaultBroker', { testCaseIds }, tester)
    // null: 204 No Content
    expect([200, 204]).toContain(res.status)
    if (res.status === 204) return null
    const { '@odata.context': _, ...broker } = res.data
    return broker
  }
  const test = (data: object) => createActive(POST, 'test', 'TestCases', { topic: 'db/t', payload: '{}', ...data })

  beforeAll(async () => {
    await resetDatabase()
    await INSERT.into('aem.suite.Brokers').entries([
      { ID: dest, name: 'dest', credentialMode: 'DESTINATION', destinationName: 'd', active: true },
      { ID: other, name: 'other', credentialMode: 'DESTINATION', destinationName: 'd', active: true },
      { ID: direct, name: 'direct', credentialMode: 'DIRECT', url: 'wss://x', msgVpn: 'v', username: 'u', active: true },
      { ID: prod, name: 'prod', credentialMode: 'DESTINATION', destinationName: 'd', active: true, production: true },
      { ID: off, name: 'off', credentialMode: 'DESTINATION', destinationName: 'd', active: false }
    ])
  })

  it('is the own one, else the one of the nearest folder above', async () => {
    const top = await createActive(POST, 'test', 'TestCases', { kind: 'FOLDER', name: 'top', defaultBroker_ID: dest })
    const sub = await createActive(POST, 'test', 'TestCases', { kind: 'FOLDER', name: 'sub', parent_ID: top.ID })
    const inherits = await test({ name: 'inherits', parent_ID: sub.ID })
    const own = await test({ name: 'own', parent_ID: sub.ID, defaultBroker_ID: other })

    expect(await defaultOf(inherits.ID)).toEqual({ ID: dest, name: 'dest', credentialMode: 'DESTINATION', production: false, direct: true })
    expect(await defaultOf(own.ID)).toMatchObject({ ID: other, direct: true })
    // a folder stands for its test cases: they differ
    expect(await defaultOf(sub.ID)).toBeNull()
    expect(await defaultOf(inherits.ID, own.ID)).toBeNull()
  })

  it('is none without one, and for an inactive broker', async () => {
    expect(await defaultOf((await test({ name: 'none' })).ID)).toBeNull()
    expect(await defaultOf((await test({ name: 'inactive', defaultBroker_ID: off })).ID)).toBeNull()
  })

  it('asks for brokers that need a password or a confirmation', async () => {
    expect(await defaultOf((await test({ name: 'direct', defaultBroker_ID: direct })).ID)).toMatchObject({ ID: direct, direct: false })
    expect(await defaultOf((await test({ name: 'prod', defaultBroker_ID: prod })).ID)).toMatchObject({ ID: prod, production: true, direct: false })
  })

  it('is kept by the versions', async () => {
    const tc = await test({ name: 'versioned' })
    await draft.edit(POST, 'test', 'TestCases', tc.ID)
    await PATCH(`/odata/v4/test/TestCases(ID=${tc.ID},IsActiveEntity=false)`, { defaultBroker_ID: dest }, tester)
    expect((await draft.activate(POST, 'test', 'TestCases', tc.ID)).status).toBeLessThan(300)
    const saved = (await GET(`/odata/v4/test/TestCases(ID=${tc.ID},IsActiveEntity=true)?$expand=defaultBroker,versions($orderby=version desc)`, tester)).data
    expect(saved.defaultBroker.name).toBe('dest')
    expect(saved.versions[0].changes).toBe('default broker')
  })
})
