import { startServer, users } from './helpers'

// Who opens which service: Tester < Configurator / Operator (both include Tester) < Admin (all of them).
// The extra rights of Operator: stopping any run (run-options.test.ts), deleting any saved message (services.test.ts),
// consuming from the queues of a production broker (audit.test.ts).

const { GET } = startServer()
const status = async (url: string, auth: object) => (await GET(url, auth)).status

const TESTING = '/odata/v4/test/TestCases'
const CONFIGURATION = ['/odata/v4/admin/Brokers', '/odata/v4/admin/GlobalVariables', '/odata/v4/admin/NumberRanges']
const OPERATIONS = ['/odata/v4/audit/AuditLog', '/odata/v4/cleanup/$metadata']

describe('roles', () => {
  it.each([
    ['tester', users.tester, { testing: 200, configuration: 403, operations: 403 }],
    ['configurator', users.configurator, { testing: 200, configuration: 200, operations: 403 }],
    ['operator', users.operator, { testing: 200, configuration: 403, operations: 200 }],
    ['admin', users.admin, { testing: 200, configuration: 200, operations: 200 }]
  ])('%s', async (_name, auth, expected) => {
    expect({
      testing: await status(TESTING, auth),
      configuration: [...new Set(await Promise.all(CONFIGURATION.map((u) => status(u, auth))))],
      operations: [...new Set(await Promise.all(OPERATIONS.map((u) => status(u, auth))))]
    }).toEqual({ testing: expected.testing, configuration: [expected.configuration], operations: [expected.operations] })
  })
})
