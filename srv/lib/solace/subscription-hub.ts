import cds from '@sap/cds'
import type solace from 'solclientjs'
import { config } from '../core/config'
import { BrokerConnection, loadBroker, resolveConnection } from '../broker/resolve'
import { errMsg, httpError, truncateBytes } from '../core/errors'
import { emitLive } from '../core/live'
import { readMessage, SolaceSession, sol } from './session'

const LOG = cds.log('aem-subscribe')

export type { SourceType } from '#cds-models/aem/suite'
import type { SourceType } from '#cds-models/aem/suite'

export interface StartRequest {
  brokerId: string
  sourceType: SourceType
  topics?: string[] | null
  queue?: string | null
  owner: string
  jwt?: string
  /** DIRECT brokers - used to open the session, not kept afterwards */
  password?: string
  /** DIRECT brokers without a maintained username */
  username?: string
}

interface Subscription {
  id: string
  owner: string
  brokerId: string
  brokerName: string
  sourceType: SourceType
  /** topic subscriptions (TOPIC) or the queue name */
  sources: string[]
  startedAt: Date
  /** last client heartbeat - messages do not count, so orphaned subscriptions get closed */
  lastHeartbeat: number
  messageCount: number
  /** messages forwarded in the current one-second window (throttling) */
  windowStart: number
  windowCount: number
  /** payload bytes forwarded in the current window */
  windowBytes: number
  throttled: boolean
  session: SubscriberSession
  flow?: solace.MessageConsumer | solace.QueueBrowser
}

export interface SubscriptionInfo {
  subscriptionId: string
  brokerId: string
  brokerName: string
  sourceType: SourceType
  source: string
  startedAt: string
  messageCount: number
}

/** What the hub needs of a broker session - SolaceSession, or a fake in tests. */
export type SubscriberSession = Pick<
  SolaceSession,
  'subscribe' | 'onMessage' | 'createQueueBrowser' | 'createQueueConsumer' | 'onUnexpectedClose' | 'close'
>
export type SessionFactory = (conn: BrokerConnection) => Promise<SubscriberSession>

const defaultFactory: SessionFactory = (conn) => SolaceSession.connect(conn)
let openSession: SessionFactory = defaultFactory

/** Replaces the broker connection of live subscriptions - used by tests. */
export function setSessionFactory(factory?: SessionFactory): void {
  openSession = factory ?? defaultFactory
}

const cfg = () => config().subscriptions

const subscriptions = new Map<string, Subscription>()
/**
 * Full payloads of the messages the browser got a preview of, for "Save" - key `<subscription id>/<seq>`, oldest first.
 * Kept after the subscription ends (Stop, then Save); bounded by maxHeldBytes over all subscriptions.
 */
const held = new Map<string, { owner: string; payload: string; bytes: number }>()
let heldBytes = 0
/** subscriptions being opened, per owner - they count against the limit while connecting */
const starting = new Map<string, number>()
let sweeper: NodeJS.Timeout | undefined

const SWEEP_INTERVAL_MS = 30 * 1000
const THROTTLE_WINDOW_MS = 1000

/**
 * Opens a dedicated session for a live subscription and forwards every message
 * to the websocket service (LiveService.message, context = subscription id).
 * NOTE: state is held in memory of this app instance.
 */
export async function startSubscription(req: StartRequest): Promise<string> {
  const sources = sourcesOf(req)
  // reserve the slot before connecting, so parallel starts cannot pass the limit together
  const { maxPerUser } = cfg()
  const own = [...subscriptions.values()].filter((s) => s.owner === req.owner).length + (starting.get(req.owner) ?? 0)
  if (own >= maxPerUser) throw httpError(429, `Maximum of ${maxPerUser} parallel subscriptions reached`)
  starting.set(req.owner, (starting.get(req.owner) ?? 0) + 1)
  try {
    return await open(req, sources)
  } finally {
    const left = (starting.get(req.owner) ?? 1) - 1
    if (left) starting.set(req.owner, left)
    else starting.delete(req.owner)
  }
}

function sourcesOf(req: StartRequest): string[] {
  if (req.sourceType === 'TOPIC') {
    const topics = (req.topics ?? []).map((t) => t.trim()).filter(Boolean)
    if (!topics.length) throw httpError(400, 'Enter at least one topic subscription')
    return topics
  }
  if (req.sourceType === 'QUEUE_BROWSE' || req.sourceType === 'QUEUE_CONSUME') {
    if (!req.queue?.trim()) throw httpError(400, 'Enter a queue name')
    return [req.queue.trim()]
  }
  throw httpError(400, `Unknown source type ${req.sourceType}`)
}

async function open(req: StartRequest, sources: string[]): Promise<string> {
  const broker = await loadBroker(req.brokerId)
  // same rule as for runs
  if (broker.active === false) throw httpError(400, `Broker "${broker.name}" is inactive`)
  // a wrong password or an unreachable broker is the user's to fix: 400 with the broker's reason
  // (CAP would hide the message of a 5xx in production)
  let session
  try {
    session = await openSession(await resolveConnection(broker, req.jwt, req.password, req.username))
  } catch (e) {
    throw httpError(400, errMsg(e))
  }

  const sub: Subscription = {
    id: cds.utils.uuid(),
    owner: req.owner,
    brokerId: broker.ID,
    brokerName: broker.name,
    sourceType: req.sourceType,
    sources,
    startedAt: new Date(),
    lastHeartbeat: Date.now(),
    messageCount: 0,
    windowStart: Date.now(),
    windowCount: 0,
    windowBytes: 0,
    throttled: false,
    session
  }

  try {
    const s = sol()
    if (req.sourceType === 'TOPIC') {
      session.onMessage((m) => forward(sub, m))
      for (const t of sources) await session.subscribe(t)
    } else if (req.sourceType === 'QUEUE_BROWSE') {
      const browser = await session.createQueueBrowser(sources[0])
      browser.on(s.QueueBrowserEventName.MESSAGE, (m: solace.Message) => forward(sub, m))
      browser.on(s.QueueBrowserEventName.DOWN_ERROR, () => void drop(sub, 'Queue browser went down'))
      sub.flow = browser
    } else {
      const consumer = await session.createQueueConsumer(sources[0])
      consumer.on(s.MessageConsumerEventName.MESSAGE, (m: solace.Message) => consume(sub, m))
      consumer.on(s.MessageConsumerEventName.DOWN_ERROR, () => void drop(sub, 'Queue consumer went down'))
      sub.flow = consumer
    }
  } catch (e) {
    await session.close().catch(() => undefined)
    throw httpError(400, errMsg(e))
  }

  session.onUnexpectedClose((reason) => void drop(sub, reason))
  subscriptions.set(sub.id, sub)
  ensureSweeper()
  LOG.info(`Subscription ${sub.id} started by ${sub.owner}: ${sub.sourceType} ${sub.sources.join(', ')} @ ${sub.brokerName}`)
  return sub.id
}

export async function stopSubscription(id: string, owner: string): Promise<void> {
  const sub = subscriptions.get(id)
  if (!sub) return
  if (sub.owner !== owner) throw httpError(403, 'Not your subscription')
  await close(sub, 'STOPPED', 'Stopped by user')
}

export function listSubscriptions(owner: string): SubscriptionInfo[] {
  return [...subscriptions.values()]
    .filter((s) => s.owner === owner)
    .map((s) => ({
      subscriptionId: s.id,
      brokerId: s.brokerId,
      brokerName: s.brokerName,
      sourceType: s.sourceType,
      source: s.sources.join(', '),
      startedAt: s.startedAt.toISOString(),
      messageCount: s.messageCount
    }))
}

export async function stopAll(): Promise<void> {
  await Promise.allSettled([...subscriptions.values()].map((s) => close(s, 'STOPPED', 'Server shutdown')))
  held.clear()
  heldBytes = 0
  if (sweeper) clearInterval(sweeper)
  sweeper = undefined
}

/**
 * Queue consumer: a message is acknowledged - removed from the queue - only once it was shown. Above the rate limit
 * it waits (unacknowledged, so the broker holds it) for the next second instead of being dropped; a message that
 * arrives after the subscription ended stays on the queue.
 */
function consume(sub: Subscription, m: solace.Message) {
  if (!subscriptions.has(sub.id)) return
  const outcome = forward(sub, m, true)
  if (outcome === 'deferred') {
    const wait = Math.max(50, THROTTLE_WINDOW_MS - (Date.now() - sub.windowStart))
    setTimeout(() => consume(sub, m), wait).unref()
    return
  }
  // a message that cannot be read is acknowledged too (it would be redelivered for ever); the log says so
  try {
    m.acknowledge()
  } catch (e) {
    LOG.warn('acknowledge failed', e)
  }
}

/** `deferrable` (queue consumer): above the rate limit nothing is dropped, the caller tries again later. */
function forward(sub: Subscription, m: solace.Message, deferrable = false): 'sent' | 'deferred' | 'dropped' {
  const { maxMessagesPerSecond, maxBytesPerSecond, maxPayloadBytes } = cfg()

  const now = Date.now()
  if (now - sub.windowStart >= THROTTLE_WINDOW_MS) {
    if (sub.throttled) void status(sub, 'RESUMED', 'Message rate back to normal')
    sub.windowStart = now
    sub.windowCount = 0
    sub.windowBytes = 0
    sub.throttled = false
  }
  if (sub.windowCount >= maxMessagesPerSecond) return throttle(sub, deferrable, `${maxMessagesPerSecond} msg/s`)

  let msg
  try {
    msg = readMessage(m)
  } catch (e) {
    LOG.warn('Cannot read message', e)
    sub.windowCount++
    sub.messageCount++
    return 'dropped'
  }
  const size = Buffer.byteLength(msg.payload)
  // large messages in a burst would pile up in memory (held payloads, websocket buffers): a byte limit too. The first
  // message of a second always goes through, so a single message larger than the limit is still shown.
  if (sub.windowCount > 0 && sub.windowBytes + size > maxBytesPerSecond) return throttle(sub, deferrable, `${(maxBytesPerSecond / 1024 / 1024).toFixed(0)} MB/s`)
  sub.windowCount++
  sub.windowBytes += size
  sub.messageCount++

  let payload = msg.payload
  // a large payload would overload the websocket, the approuter and the browser: they get a preview only
  const truncated = size > maxPayloadBytes
  if (truncated) {
    hold(sub, sub.messageCount, payload, size)
    payload = truncateBytes(payload, maxPayloadBytes)
  }

  void emitLive('message', {
    subscriptionId: sub.id,
    brokerId: sub.brokerId,
    topic: msg.topic,
    payload,
    truncated,
    size,
    contentType: msg.contentType,
    userProperties: JSON.stringify(msg.userProperties),
    correlationId: msg.correlationId,
    deliveryMode: msg.deliveryMode,
    receivedAt: msg.receivedAt.toISOString(),
    seq: sub.messageCount
  })
  return 'sent'
}

/** Above a rate limit: a consumer waits (deferred), a topic subscription or browser skips the message (dropped). */
function throttle(sub: Subscription, deferrable: boolean, limit: string): 'deferred' | 'dropped' {
  if (!sub.throttled) {
    sub.throttled = true
    void status(sub, 'THROTTLED', deferrable ? `More than ${limit} - consuming is slowed down` : `More than ${limit} - not all messages are shown`)
  }
  if (deferrable) return 'deferred'
  sub.messageCount++
  return 'dropped'
}

function hold(sub: Subscription, seq: number, payload: string, bytes: number) {
  const { maxHeldBytes } = cfg()
  if (bytes > maxHeldBytes) return
  held.set(`${sub.id}/${seq}`, { owner: sub.owner, payload, bytes })
  heldBytes += bytes
  for (const [key, h] of held) {
    if (heldBytes <= maxHeldBytes) break
    held.delete(key)
    heldBytes -= h.bytes
  }
}

/**
 * The full payload of a message the browser got a preview of (subscription + seq of the live event) - for its owner
 * only; undefined when it is no longer held (dropped for newer ones, or the server restarted).
 */
export function heldPayload(subscriptionId: string, seq: number, owner: string): string | undefined {
  const h = held.get(`${subscriptionId}/${seq}`)
  if (h && h.owner !== owner) throw httpError(403, 'Not your subscription')
  return h?.payload
}

async function drop(sub: Subscription, reason: string) {
  if (!subscriptions.has(sub.id)) return
  await close(sub, 'DOWN', reason)
}

async function close(sub: Subscription, state: string, message: string) {
  subscriptions.delete(sub.id)
  try {
    sub.flow?.disconnect()
  } catch {
    /* ignore */
  }
  await sub.session.close().catch(() => undefined)
  await status(sub, state, message)
  LOG.info(`Subscription ${sub.id} closed: ${message}`)
}

function status(sub: Subscription, state: string, message: string) {
  return emitLive('subscriptionStatus', { subscriptionId: sub.id, status: state, message })
}

function ensureSweeper() {
  if (sweeper) return
  sweeper = setInterval(() => {
    const { idleTimeoutMs, consumeIdleTimeoutMs } = cfg()
    for (const sub of subscriptions.values()) {
      // a consumer removes messages from the queue: it stops soon after the page is gone
      const limit = sub.sourceType === 'QUEUE_CONSUME' ? Math.min(consumeIdleTimeoutMs, idleTimeoutMs) : idleTimeoutMs
      if (Date.now() - sub.lastHeartbeat > limit) void close(sub, 'STOPPED', 'No heartbeat from client (idle timeout)')
    }
    if (!subscriptions.size && sweeper) {
      clearInterval(sweeper)
      sweeper = undefined
    }
  }, SWEEP_INTERVAL_MS)
  sweeper.unref()
}

/** Client heartbeat - keeps the subscription from being idle-closed. */
export function touch(id: string, owner: string): boolean {
  const sub = subscriptions.get(id)
  if (!sub || sub.owner !== owner) return false
  sub.lastHeartbeat = Date.now()
  return true
}
