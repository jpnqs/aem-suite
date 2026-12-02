import cds from '@sap/cds'
import { Brokers, ReceivedMessages as ReceivedMessageRows } from '#cds-models/aem/suite'
import { currentJwt } from './lib/broker/resolve'
import { detectContentType } from './lib/core/defaults'
import { truncate } from './lib/core/errors'
import { columnLength } from './lib/core/model'
import { createNode } from './lib/testcases/nodes'
import type { NodeData } from './lib/testcases/node-validation'
import { inferPropertyType } from './lib/testcases/property-types'
import { idOf } from './lib/core/request'
import { nameTaken } from './lib/core/unique-name'
import { heldPayload, listSubscriptions, SourceType, startSubscription, stopSubscription, touch } from './lib/solace/subscription-hub'

interface ReceivedMessage {
  topic: string
  payload?: string | null
  contentType?: string | null
  userProperties?: string | null
  correlationId?: string | null
  deliveryMode?: string | null
  source?: string | null
  brokerName?: string | null
  receivedAt?: string | null
}

const NOT_HELD = 'The full payload of this message is no longer held on the server (newer large messages took its place, or the server restarted)'

export default class SubscribeService extends cds.ApplicationService {
  async init() {
    const { ReceivedMessages, SubscriberPresets } = this.entities

    this.before(['CREATE', 'UPDATE'], SubscriberPresets, async (req) => validatePreset(req))

    this.on('start', async (req) => {
      const { brokerId, sourceType, topics, queue, password, username } = req.data as {
        brokerId: string
        sourceType: SourceType
        topics?: string[]
        queue?: string
        password?: string
        username?: string
      }
      // consuming takes the messages off the queue: on a production broker only for administrators
      if (sourceType === 'QUEUE_CONSUME' && !req.user.is('Admin')) {
        const broker = await SELECT.one.from(Brokers).columns('production', 'name').where({ ID: brokerId })
        if (broker?.production) return req.reject(403, `${broker.name} is a production broker - only administrators consume from its queues (browsing is possible)`)
      }
      const subscriptionId = await startSubscription({
        brokerId,
        sourceType,
        topics,
        queue,
        owner: req.user.id,
        jwt: currentJwt(),
        password: password || undefined,
        username: username || undefined
      })
      return { subscriptionId }
    })

    this.on('stop', async (req) => {
      const { subscriptionId } = req.data as { subscriptionId: string }
      await stopSubscription(subscriptionId, req.user.id)
    })

    this.on('heartbeat', (req) => {
      const { subscriptionId } = req.data as { subscriptionId: string }
      return { active: touch(subscriptionId, req.user.id) }
    })

    this.on('activeSubscriptions', (req) => listSubscriptions(req.user.id))

    // Delete is offered for the messages the user may delete: their own (administrators: all)
    this.before('READ', ReceivedMessages, (req) => {
      const columns = (req.query as { SELECT?: { columns?: { ref?: string[] }[] } }).SELECT?.columns
      const has = (name: string) => columns?.some((c) => c.ref?.length === 1 && c.ref[0] === name)
      if (columns && has('deletable') && !has('createdBy')) columns.push({ ref: ['createdBy'] })
    })
    this.after('READ', ReceivedMessages, (rows, req) => {
      const admin = req.user.is('Admin')
      for (const row of (Array.isArray(rows) ? rows : [rows]) as ({ createdBy?: string; deletable?: boolean } | undefined)[])
        if (row && typeof row === 'object' && row.createdBy !== undefined) row.deletable = admin || row.createdBy === req.user.id
    })

    this.before('CREATE', ReceivedMessages, async (req) => {
      const d = req.data as { broker_ID?: string; brokerName?: string; receivedAt?: string }
      if (d.broker_ID && !d.brokerName) {
        const b = await SELECT.one.from(Brokers).columns('name').where({ ID: d.broker_ID })
        d.brokerName = (b as { name?: string } | undefined)?.name
      }
      d.receivedAt ??= new Date().toISOString()
    })

    // the browser only got a preview of the payload: the full one comes from the subscription hub
    this.on('saveFullMessage', async (req) => {
      const { subscriptionId, seq, ...message } = req.data as { subscriptionId: string; seq: number } & Record<string, unknown>
      const payload = heldPayload(subscriptionId, seq, req.user.id)
      if (payload === undefined) return req.reject(410, NOT_HELD)
      // through CREATE, so the same checks and defaults apply as to any saved message
      const ID = cds.utils.uuid()
      await this.create(ReceivedMessages).entries({ ...message, ID, payload })
      return { ID }
    })

    this.on('fullPayload', (req) => {
      const { subscriptionId, seq } = req.data as { subscriptionId: string; seq: number }
      const payload = heldPayload(subscriptionId, seq, req.user.id)
      return payload === undefined ? req.reject(410, NOT_HELD) : payload
    })

    // same rules and placement as a test case created in the UI or by an agent
    this.on('createTestCase', ReceivedMessages, async (req) => {
      const m = (await SELECT.one.from(ReceivedMessageRows, idOf(req))) as ReceivedMessage | null
      if (!m) return req.reject(404, 'Message not found')
      const { ID } = await createNode(testCaseFrom(m))
      req.info(200, `Test case "${m.topic}" created`)
      return { ID }
    })

    return super.init()
  }
}

function testCaseFrom(m: ReceivedMessage): NodeData {
  let payload = m.payload ?? ''
  try {
    payload = JSON.stringify(JSON.parse(payload), null, 2)
  } catch {
    /* keep raw */
  }
  let props: Record<string, unknown> = {}
  try {
    props = m.userProperties ? JSON.parse(m.userProperties) : {}
  } catch {
    /* ignore */
  }
  return {
    ID: cds.utils.uuid(),
    kind: 'TEST',
    parent_ID: null,
    name: truncate(`From ${m.topic}`, columnLength('TestCases', 'name')),
    description: `Created from message received on ${m.source} (${m.brokerName ?? 'unknown broker'}) at ${m.receivedAt}`,
    topic: m.topic,
    payload,
    contentType: m.contentType || detectContentType(payload),
    // a topic subscription always receives Direct messages (whatever the sender used): the test case keeps the safe default
    deliveryMode: 'PERSISTENT',
    correlationId: m.correlationId,
    userProperties: Object.entries(props).map(([name, value]) => ({
      name,
      type: typeof value === 'boolean' ? 'BOOL' : inferPropertyType(String(value)),
      value: String(value)
    }))
  }
}

const MAX_PRESET_TOPICS = 50

/** Name (unique per user), source type and topics of a saved setup. Column lengths are checked by CAP (OData input). */
async function validatePreset(req: cds.Request): Promise<void> {
  const d = req.data as { name?: string; sourceType?: string; topics?: string | null; queue?: string | null; username?: string | null; ID?: string }
  const creating = req.event === 'CREATE'
  if (creating || d.name !== undefined) {
    const name = (d.name ?? '').trim()
    if (!name) return req.reject(400, 'Give the setup a name', 'in/name')
    d.name = name
    if (await nameTaken('SubscriberPresets', name, d.ID, { createdBy: req.user.id })) return req.reject(400, `A setup named "${name}" exists already`, 'in/name')
  }
  // sourceType: @assert.range in db/schema.cds
  if (d.topics) {
    let list: unknown
    try {
      list = JSON.parse(d.topics)
    } catch {
      list = null
    }
    if (!Array.isArray(list) || list.length > MAX_PRESET_TOPICS || list.some((t) => typeof t !== 'string' || !t.trim() || t.length > 500))
      return req.reject(400, `topics must be a list of at most ${MAX_PRESET_TOPICS} topic names`, 'in/topics')
  }
}
