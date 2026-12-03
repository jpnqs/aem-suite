import cds from '@sap/cds'
import { createActive, draft, resetDatabase, startServer, users } from './helpers'

const { GET, POST, PATCH } = startServer()
const { tester } = users

// the Run section of test cases and folders: default broker, repetitions, delay, stop on first failure
// (lib/testcases/run-defaults.ts) - the Run dialog starts with them
describe('run defaults of test cases and folders', () => {
  const dest = cds.utils.uuid()
  const other = cds.utils.uuid()
  const direct = cds.utils.uuid()
  const prod = cds.utils.uuid()
  const off = cds.utils.uuid()

  const defaultsOf = async (...testCaseIds: string[]) => {
    const res = await POST('/odata/v4/test/runDefaults', { testCaseIds }, tester)
    expect(res.status).toBe(200)
    const { '@odata.context': _, ...defaults } = res.data
    return defaults
  }
  const defaultOf = async (...testCaseIds: string[]) => (await defaultsOf(...testCaseIds)).broker
  const test = (data: object) => createActive(POST, 'test', 'TestCases', { topic: 'db/t', payload: '{}', ...data })
  const folder = (data: object) => createActive(POST, 'test', 'TestCases', { kind: 'FOLDER', ...data })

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

  describe('default broker', () => {
    it('is the own one, else the one of the nearest folder above', async () => {
      const top = await folder({ name: 'top', defaultBroker_ID: dest })
      const sub = await folder({ name: 'sub', parent_ID: top.ID })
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
  })

  describe('repetitions, delay and stop on first failure', () => {
    it('are none when nothing is set', async () => {
      expect(await defaultsOf((await test({ name: 'plain' })).ID)).toEqual({ broker: null, repetitions: null, delayMs: null, stopOnFailure: null })
    })

    it('are the own ones, else the ones of the nearest folder above - each on its own', async () => {
      const top = await folder({ name: 'opts', defaultRepetitions: 3, defaultDelayMs: 200, defaultStopOnFailure: true })
      const sub = await folder({ name: 'opts-sub', parent_ID: top.ID, defaultDelayMs: 50 })
      const inherits = await test({ name: 'opts-inherits', parent_ID: sub.ID })
      const own = await test({ name: 'opts-own', parent_ID: sub.ID, defaultRepetitions: 5, defaultStopOnFailure: false })

      expect(await defaultsOf(inherits.ID)).toEqual({ broker: null, repetitions: 3, delayMs: 50, stopOnFailure: true })
      expect(await defaultsOf(own.ID)).toEqual({ broker: null, repetitions: 5, delayMs: 50, stopOnFailure: false })
      // the test cases agree on the delay only
      expect(await defaultsOf(inherits.ID, own.ID)).toEqual({ broker: null, repetitions: null, delayMs: 50, stopOnFailure: null })
      expect(await defaultsOf(sub.ID)).toEqual({ broker: null, repetitions: null, delayMs: 50, stopOnFailure: null })
    })

    it('are checked against the limits of a run', async () => {
      const { maxRepetitions, maxDelayMs } = (await GET('/odata/v4/test/runLimits()', tester)).data
      for (const data of [{ defaultRepetitions: 0 }, { defaultRepetitions: maxRepetitions + 1 }, { defaultDelayMs: -1 }, { defaultDelayMs: maxDelayMs + 1 }]) {
        const res = await draft.save(POST, 'test', 'TestCases', { kind: 'FOLDER', name: 'limits', ...data })
        expect(res.status).toBe(400)
      }
      expect((await draft.save(POST, 'test', 'TestCases', { kind: 'FOLDER', name: 'limits', defaultRepetitions: maxRepetitions, defaultDelayMs: maxDelayMs })).status).toBeLessThan(300)
    })
  })

  it('are kept by the versions', async () => {
    const tc = await test({ name: 'versioned' })
    await draft.edit(POST, 'test', 'TestCases', tc.ID)
    await PATCH(`/odata/v4/test/TestCases(ID=${tc.ID},IsActiveEntity=false)`, { defaultBroker_ID: dest, defaultRepetitions: 2, defaultDelayMs: 10, defaultStopOnFailure: true }, tester)
    expect((await draft.activate(POST, 'test', 'TestCases', tc.ID)).status).toBeLessThan(300)
    const saved = (await GET(`/odata/v4/test/TestCases(ID=${tc.ID},IsActiveEntity=true)?$expand=defaultBroker,versions($orderby=version desc)`, tester)).data
    expect(saved.defaultBroker.name).toBe('dest')
    expect(saved.versions[0].changes).toBe('default broker, repetitions, delay, stop on first failure')
  })
})
