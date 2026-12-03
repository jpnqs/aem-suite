/**
 * The fields of a test case that users set (UI, AI agent, import file), with the JSON type a file or an agent
 * gives them, in the order of the export file. The one list for export, import, the agent and the length checks:
 * test/nodes.test.ts fails when an element of aem.suite.TestCases is neither here nor a technical one.
 */
export const TEST_FIELDS = {
  name: 'text',
  description: 'text',
  tags: 'text',
  topic: 'text',
  payload: 'text',
  contentType: 'text',
  deliveryMode: 'text',
  timeToLiveMs: 'int',
  dmqEligible: 'bool',
  priority: 'int',
  correlationId: 'text',
  ackTimeoutMs: 'int'
} as const

export type TestField = keyof typeof TEST_FIELDS

/** What a folder has of these fields. */
export const FOLDER_FIELDS: readonly TestField[] = ['name', 'description', 'tags']

/**
 * Elements of aem.suite.TestCases that are no user input: keys, tree, managed fields, compositions, statistics -
 * and the Run section: defaultBroker, a reference to a broker of this system, and the run settings defaultRepetitions,
 * defaultDelayMs, defaultStopOnFailure (set in the UI only: not exported, imported or set by the agent; the versions
 * keep them, lib/testcases/versions.ts).
 */
export const TECHNICAL_ELEMENTS = ['ID', 'kind', 'parent', 'children', 'sortOrder', 'userProperties', 'variables', 'lastResult', 'versions', 'creator', 'createdAt', 'createdBy', 'modifiedAt', 'modifiedBy', 'defaultBroker', 'defaultRepetitions', 'defaultDelayMs', 'defaultStopOnFailure']
