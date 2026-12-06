import cds from '@sap/cds'
import { Brokers, RunResults, TestCaseStats, TestRuns, type ResultStatus, type RunResult, type TestRun } from '#cds-models/aem/suite'
import { BrokerRecord, currentJwt, loadBroker, needsPassword, needsUsername, resolveConnection } from '../broker/resolve'
import { errMsg, httpError, masked, truncate, truncateBytes } from '../core/errors'
import type { Publisher } from '../solace/session'
import { connect } from '../solace/connector'
import { buildSpec, loadRunTestCases, loadVariableScopes, scopeFor, TestCaseRecord, withGenerated, withPayload } from './test-case-spec'
import { loadTree } from '../testcases/tree'
import { TemplateError } from '../template/resolve'
import { config } from '../core/config'
import { emitLive } from '../core/live'
import { RateMeter } from '../core/rate-meter'
import { columnLength } from '../core/model'
import { addBrokerDailyStats, nextHistory, safely } from './trends'

const LOG = cds.log('aem-runner')

/** live progress of a run: at most one event in this time, plus the final one */
const PROGRESS_MS = 250
/** a run result keeps the first 1 MB of the payload it sent: repetitions of a 10 MB test case would fill the database */
const RESULT_PAYLOAD_BYTES = 1024 * 1024

/** a text cut to the length of RunResults.errorMessage */
const errorText = (message: string) => truncate(message, columnLength('RunResults', 'errorMessage'))

const activeRuns = new Map<string, Promise<void>>()

/** Resolves once the given run finished (tests / graceful shutdown). */
export function waitForRun(runId: string): Promise<void> {
  return activeRuns.get(runId) ?? Promise.resolve()
}

/** The runs the runner of this server still works on (the data cleanup leaves them alone). */
/** The live counts of the runs this server executes (Server Activity app). */
const liveProgress = new Map<string, RunProgress>()

export interface RunActivity {
  total: number
  done: number
  passed: number
  failed: number
  skipped: number
  /** messages sent per second, last 10 s */
  messagesPerSecond: number
}

/** The counts of a run in progress on this server, undefined when it does not run here (any more). */
export function runActivity(runId: string): RunActivity | undefined {
  return liveProgress.get(runId)?.activity()
}

export function activeRunIds(): string[] {
  return [...activeRuns.keys()]
}

/** A result row before the message is sent. */
type PendingResult = Required<Pick<RunResult, 'ID'>> & { testCase_ID: string; broker_ID: string; brokerName: string }

/** Advanced settings of a run as the client sends them (all optional). */
export interface RunOptions {
  repetitions?: number | null
  delayMs?: number | null
  order?: string | null
  stopOnFailure?: boolean | null
  /** the user confirmed sending to production brokers */
  confirmProduction?: boolean | null
}

/** The settings of a run with defaults, checked against the limits (cds.aemSuite.runs). */
export interface RunSettings {
  repetitions: number
  delayMs: number
  /** ROUND: the whole selection N times (a b c a b c), EACH: every test case N times in a row (a a b b c c) */
  order: 'ROUND' | 'EACH'
  stopOnFailure: boolean
}

function normalizeOptions(o?: RunOptions | null): RunSettings {
  const limits = config().runs
  const repetitions = o?.repetitions ?? 1
  const delayMs = o?.delayMs ?? 0
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > limits.maxRepetitions) throw httpError(400, `Repetitions must be a whole number from 1 to ${limits.maxRepetitions}`)
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > limits.maxDelayMs) throw httpError(400, `The delay between messages must be from 0 to ${limits.maxDelayMs} ms`)
  const order = (o?.order ?? 'ROUND').toUpperCase()
  if (order !== 'ROUND' && order !== 'EACH') throw httpError(400, 'The order must be ROUND (the whole selection N times) or EACH (every test case N times in a row)')
  return { repetitions, delayMs, order, stopOnFailure: o?.stopOnFailure === true }
}

/** Runs that were stopped (by their user, or because the server stops) -> why: the messages not sent yet are skipped. */
const cancelledRuns = new Map<string, string>()
/** why the messages of a run were skipped when the server stopped (such a run ends FAILED, not STOPPED: nobody stopped it) */
const SERVER_STOPPED = 'Skipped: the server was stopped while the run was in progress'

/** What to do when a run is stopped: end the wait for a broker connection or an acknowledgement. */
const abortHandlers = new Map<string, Set<() => void>>()

/** Registers `fn` to be called when the run is stopped; returns the function that takes it back. */
function onAbort(runId: string, fn: () => void): () => void {
  const set = abortHandlers.get(runId) ?? new Set<() => void>()
  set.add(fn)
  abortHandlers.set(runId, set)
  return () => {
    set.delete(fn)
    if (!set.size) abortHandlers.delete(runId)
  }
}

function abortRun(runId: string): void {
  for (const fn of [...(abortHandlers.get(runId) ?? [])]) fn()
}

/** The run was stopped while a broker connection was being made. */
class RunStopped extends Error {}

/**
 * Stops a running run (started by the same user, or by an operator): what was not sent yet is skipped.
 * Only possible on the server that executes the run.
 */
export async function cancelRun(runId: string, user: { id: string; is(role: string): boolean }): Promise<void> {
  const run = await SELECT.one.from(TestRuns).columns('status', 'createdBy').where({ ID: runId })
  if (!run) throw httpError(404, 'Run not found')
  if (run.createdBy !== user.id && !user.is('Operator')) throw httpError(403, 'Only the user who started the run (or an operator) can stop it')
  if (run.status !== 'RUNNING' || !activeRuns.has(runId)) throw httpError(409, 'The run is not running (any more)')
  // someone else's run: the skipped results tell its user who stopped it
  cancelledRuns.set(runId, run.createdBy === user.id ? 'Skipped: the run was stopped' : `Skipped: the run was stopped by operator ${user.id}`)
  abortRun(runId)
}

/**
 * The server is stopping (deployment, restart): every run stops sending, its messages not sent yet are SKIPPED and
 * it ends FAILED (aborted - nobody stopped it) instead of being left RUNNING. Waits up to timeoutMs for the runs to store that.
 */
export async function stopAllRuns(timeoutMs: number): Promise<void> {
  const running = [...activeRuns.entries()]
  if (!running.length) return
  for (const [runId] of running) {
    cancelledRuns.set(runId, SERVER_STOPPED)
    abortRun(runId)
  }
  LOG.info(`Stopping ${running.length} run(s): the server stops`)
  await Promise.race([Promise.allSettled(running.map(([, p]) => p)), new Promise((resolve) => setTimeout(resolve, timeoutMs).unref())])
}

/** Waits ms milliseconds, ends early when the run is stopped. */
async function pause(ms: number, runId: string): Promise<void> {
  const until = Date.now() + ms
  while (Date.now() < until && !cancelledRuns.has(runId)) await new Promise((r) => setTimeout(r, Math.min(200, until - Date.now())))
}

/** "A, B +3 more -> broker1, broker2" */
function runSummary(testCaseNames: string[], brokerNames: string[], repetitions = 1): string {
  const list = (names: string[], max: number) =>
    names.length > max ? `${names.slice(0, max).join(', ')} +${names.length - max} more` : names.join(', ')
  return truncate(`${list(testCaseNames, 3)} → ${list(brokerNames, 3)}${repetitions > 1 ? ` × ${repetitions}` : ''}`, columnLength('TestRuns', 'summary'))
}

/**
 * Password (and username, if the broker has none maintained) entered by the user for a DIRECT broker -
 * kept in memory for the run only.
 */
export interface BrokerCredential {
  brokerId: string
  username?: string | null
  password?: string | null
}

/** brokerId -> credentials entered for this run; never persisted. */
export type Credentials = Map<string, { username?: string; password?: string }>

export function toCredentials(credentials?: BrokerCredential[] | null): Credentials {
  const m: Credentials = new Map()
  for (const c of credentials ?? []) {
    if (c?.brokerId) m.set(c.brokerId, { username: c.username?.trim() || undefined, password: c.password || undefined })
  }
  return m
}

/** A run that was created: its ID and the number of messages (test cases x brokers x repetitions). */
export interface RunRef {
  runId: string
  total: number
}

/**
 * Creates a TestRun with one PENDING result per (test case x broker x repetition) within the
 * current transaction (startRun executes it once that transaction committed).
 */
async function createRun(
  testCaseIds: string[],
  brokerIds: string[],
  credentials: Credentials,
  options: RunOptions | null | undefined,
  maxMessages: number
): Promise<RunRef> {
  const settings = normalizeOptions(options)
  const selected = [...new Set(testCaseIds ?? [])]
  const brIds = [...new Set(brokerIds ?? [])]
  if (!selected.length) throw httpError(400, 'Select at least one test case or folder')
  if (!brIds.length) throw httpError(400, 'Select at least one broker')

  // folders run all test cases below them (tree order)
  const tree = await loadTree()
  if (selected.some((id) => !tree.byId.has(id))) throw httpError(404, 'One or more test cases not found (save drafts first)')
  const tcIds = tree.expandToTests(selected)
  if (!tcIds.length) throw httpError(400, 'The selected folders contain no test cases')
  const testCases = tcIds.map((id) => ({ ID: id, name: tree.byId.get(id)!.name ?? id }))
  const brokers = await SELECT.from(Brokers).columns('ID', 'name', 'active', 'credentialMode', 'username', 'production').where({ ID: { in: brIds } })
  if (brokers.length !== brIds.length) throw httpError(404, 'One or more brokers not found')
  // keep the user's selection order (summary, results)
  brokers.sort((a, b) => brIds.indexOf(a.ID!) - brIds.indexOf(b.ID!))
  const inactive = brokers.filter((b) => b.active === false).map((b) => b.name)
  if (inactive.length) throw httpError(400, `Broker(s) inactive: ${inactive.join(', ')}`)
  const production = brokers.filter((b) => b.production === true).map((b) => b.name)
  if (production.length && options?.confirmProduction !== true)
    throw httpError(400, `${production.join(', ')} ${production.length > 1 ? 'are production brokers' : 'is a production broker'} - confirm sending to production to run`)
  const noUser = brokers.filter((b) => needsUsername(b) && !credentials.get(b.ID!)?.username).map((b) => b.name)
  if (noUser.length) throw httpError(400, `Username required for broker(s): ${noUser.join(', ')}`)
  const missing = brokers.filter((b) => needsPassword(b) && !credentials.get(b.ID!)?.password).map((b) => b.name)
  if (missing.length) throw httpError(400, `Password required for broker(s): ${missing.join(', ')}`)

  const total = tcIds.length * brokers.length * settings.repetitions
  if (total > maxMessages) throw httpError(400, `A run may have at most ${maxMessages} messages (test cases x brokers x repetitions) - this one would have ${total}`)
  await checkActiveRuns()

  const runId = cds.utils.uuid()
  const tcById = new Map(testCases.map((t) => [t.ID, t]))
  // the order in which every broker gets its messages
  const turns = Array.from({ length: settings.repetitions }, (_, i) => i + 1)
  const sequence =
    settings.order === 'EACH'
      ? tcIds.flatMap((tcId) => turns.map((iteration) => ({ tcId, iteration })))
      : turns.flatMap((iteration) => tcIds.map((tcId) => ({ tcId, iteration })))
  const results = brokers.flatMap((b) =>
    sequence.map(({ tcId, iteration }, i) => ({
      ID: cds.utils.uuid(),
      run_ID: runId,
      testCase_ID: tcId,
      testCaseName: tcById.get(tcId)!.name,
      broker_ID: b.ID,
      brokerName: b.name,
      status: 'PENDING' as const,
      iteration,
      sequence: i + 1
    }))
  )
  await INSERT.into(TestRuns).entries({
    ID: runId,
    summary: runSummary(
      tcIds.map((id) => tcById.get(id)!.name),
      brokers.map((b) => b.name ?? ''),
      settings.repetitions
    ),
    startedAt: new Date().toISOString(),
    status: 'RUNNING',
    totalCount: results.length,
    passedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    repetitions: settings.repetitions,
    repetitionOrder: settings.order,
    delayMs: settings.delayMs,
    stopOnFailure: settings.stopOnFailure
  })
  await INSERT.into(RunResults).entries(results)
  return { runId, total: results.length }
}

/**
 * Limits of runs in progress: per user (runs.maxActivePerUser) and on this server (runs.maxActive) - one person or
 * a loop of requests cannot tie up the brokers and the server.
 */
async function checkActiveRuns(): Promise<void> {
  const limits = config().runs
  const user = cds.context?.user?.id
  const running = (await SELECT.from(TestRuns).columns('createdBy').where({ status: 'RUNNING' })) as { createdBy?: string | null }[]
  if (running.length >= limits.maxActive) throw httpError(429, `${running.length} runs are in progress (limit ${limits.maxActive}) - try again when one has finished`)
  const mine = running.filter((r) => r.createdBy === user).length
  if (user && mine >= limits.maxActivePerUser) throw httpError(429, `You have ${mine} runs in progress (limit ${limits.maxActivePerUser}) - wait for one to finish or stop it`)
}

/**
 * Creates a run for the request and executes it once the request's transaction is committed.
 * Passwords (and entered usernames) stay in memory of this run only - never persisted or logged.
 * maxMessages: a lower limit than cds.aemSuite.runs.maxResults (runs started by an AI agent).
 */
export async function startRun(
  req: cds.Request,
  testCaseIds: string[],
  brokerIds: string[],
  credentials: Credentials,
  options?: RunOptions | null,
  maxMessages = config().runs.maxResults
): Promise<RunRef> {
  const run = await createRun(testCaseIds, brokerIds, credentials, options, Math.min(maxMessages, config().runs.maxResults))
  const jwt = currentJwt()
  req.on('succeeded', () => void executeRunInBackground(run.runId, jwt, credentials))
  return run
}

/** Starts execution in the background (do not await in a request). */
function executeRunInBackground(runId: string, jwt?: string, credentials: Credentials = new Map()): Promise<void> {
  const p = executeRun(runId, jwt, credentials)
    .catch(async (e) => {
      LOG.error(`Run ${runId} crashed`, e)
      await failRuns({ ID: runId }, `Run aborted: ${errMsg(e)}`)
    })
    .finally(() => {
      credentials.clear()
      activeRuns.delete(runId)
      cancelledRuns.delete(runId)
      liveProgress.delete(runId)
    })
  activeRuns.set(runId, p)
  return p
}

type Outcome = { status: Extract<ResultStatus, 'PASSED' | 'FAILED' | 'ERROR'>; broker: string; error?: string }

/** Counts of a run, the outcome per test case (for TestCaseStats), and the live progress events. */
class RunProgress {
  private readonly counts = { done: 0, passed: 0, failed: 0, skipped: 0 }
  /** per test case: outcome over all brokers */
  private readonly perTestCase = new Map<string, Outcome[]>()
  /** live progress is throttled (see progressed): when the last event went out, the event still to come */
  private lastEmit = 0
  private trailing?: NodeJS.Timeout
  private lastResultId?: string
  private readonly rate = new RateMeter()

  constructor(
    private readonly runId: string,
    private readonly total: number
  ) {
    liveProgress.set(runId, this)
  }

  activity(): RunActivity {
    return { total: this.total, ...this.counts, messagesPerSecond: this.rate.perSecond() }
  }

  /** Stores the result of one test case on one broker. */
  async finish(r: PendingResult, status: Outcome['status'], data: Record<string, unknown>): Promise<void> {
    const outcomes = this.perTestCase.get(r.testCase_ID) ?? []
    outcomes.push({ status, broker: r.brokerName, error: data.errorMessage as string | undefined })
    this.perTestCase.set(r.testCase_ID, outcomes)
    this.counts.done++
    this.rate.add()
    if (status === 'PASSED') this.counts.passed++
    else this.counts.failed++
    await cds.db.tx(() => UPDATE(RunResults, r.ID).with({ status, executedAt: new Date().toISOString(), ...data }))
    await this.progressed(r.ID)
  }

  /** A message that is not sent (run stopped, stop on first failure): counts as done, not as failed. */
  async skip(r: PendingResult, reason: string): Promise<void> {
    this.counts.done++
    this.counts.skipped++
    await cds.db.tx(() => UPDATE(RunResults, r.ID).with({ status: 'SKIPPED', executedAt: new Date().toISOString(), errorMessage: reason }))
    await this.progressed(r.ID)
  }

  /** Marks the run DONE (STOPPED when its user stopped it, FAILED when the server stopped) once every result is stored. */
  async complete(): Promise<void> {
    const { passed, failed, skipped } = this.counts
    const reason = cancelledRuns.get(this.runId)
    const status = reason === undefined ? 'DONE' : reason === SERVER_STOPPED ? 'FAILED' : 'STOPPED'
    await cds.db.tx(() =>
      UPDATE(TestRuns, this.runId).with({
        status,
        finishedAt: new Date().toISOString(),
        passedCount: passed,
        failedCount: failed,
        skippedCount: skipped
      })
    )
    await updateTestCaseStats(this.runId, this.perTestCase)
    await safely('broker statistics', () => addBrokerDailyStats(this.runId))
    this.stop()
    await this.emit(undefined, status)
    LOG.info(`Run ${this.runId} ${status === 'DONE' ? 'finished' : status === 'STOPPED' ? 'stopped' : 'aborted'}: ${passed}/${this.total} passed`)
  }

  /** No more live progress (the run ends, or it crashed and failRuns takes over). */
  stop(): void {
    clearTimeout(this.trailing)
    this.trailing = undefined
  }

  /**
   * At most one progress event per PROGRESS_MS, the latest state coming last: a run of thousands of messages to a
   * fast broker would otherwise push an event for every one. The result rows themselves are still stored one by one
   * (each in its own transaction), so a failed write stops exactly that broker (see executeRun).
   */
  private progressed(resultId: string): Promise<void> {
    this.lastResultId = resultId
    const wait = this.lastEmit + PROGRESS_MS - Date.now()
    if (wait <= 0) {
      this.lastEmit = Date.now()
      return this.emit(resultId)
    }
    this.trailing ??= setTimeout(() => {
      this.trailing = undefined
      this.lastEmit = Date.now()
      void this.emit(this.lastResultId)
    }, wait)
    return Promise.resolve()
  }

  private emit(resultId?: string, status = 'RUNNING'): Promise<void> {
    return emitLive('runProgress', { runId: this.runId, status, total: this.total, ...this.counts, resultId })
  }
}

interface RunContext {
  runId: string
  delayMs: number
  stopOnFailure: boolean
  jwt: string | undefined
  credentials: Credentials
  testCases: Map<string, TestCaseRecord>
  vars: Awaited<ReturnType<typeof loadVariableScopes>>
  progress: RunProgress
}

async function executeRun(runId: string, jwt: string | undefined, credentials: Credentials): Promise<void> {
  const pending = (await cds.db.tx(() =>
    SELECT.from(RunResults).columns('ID', 'testCase_ID', 'broker_ID', 'brokerName').where({ run_ID: runId }).orderBy('sequence')
  )) as PendingResult[]
  const run = await cds.db.tx(() => SELECT.one.from(TestRuns).columns('delayMs', 'stopOnFailure').where({ ID: runId }))

  const tcIds = [...new Set(pending.map((p) => p.testCase_ID))]
  const brokerIds = [...new Set(pending.map((p) => p.broker_ID))]
  const { testCases, vars } = await cds.db.tx(async () => ({
    // large payloads are read when they are sent (memory)
    testCases: await loadRunTestCases(tcIds),
    vars: await loadVariableScopes(brokerIds)
  }))
  const ctx: RunContext = {
    runId,
    delayMs: run?.delayMs ?? 0,
    stopOnFailure: run?.stopOnFailure === true,
    jwt,
    credentials,
    testCases: new Map(testCases.map((t) => [t.ID, t])),
    vars,
    progress: new RunProgress(runId, pending.length)
  }

  // brokers in parallel, the test cases of one broker one after the other
  const settled = await Promise.allSettled(brokerIds.map((brokerId) => runBroker(brokerId, pending.filter((p) => p.broker_ID === brokerId), ctx)))
  // a broker loop only stops early when storing a result failed: then the run cannot be completed as DONE
  // (results would stay PENDING) - executeRunInBackground marks it FAILED instead
  const crashed = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected')
  if (crashed) {
    ctx.progress.stop()
    throw crashed.reason
  }
  await ctx.progress.complete()
}

/** Connects to one broker and publishes its test cases; every result ends PASSED, FAILED, ERROR or SKIPPED. */
async function runBroker(brokerId: string, results: PendingResult[], ctx: RunContext): Promise<void> {
  const { progress } = ctx
  let broker: BrokerRecord
  let publisher: Publisher
  /** the password of the connection (entered or from the destination): masked in error texts */
  let password: string | undefined
  try {
    broker = await cds.db.tx(() => loadBroker(brokerId))
    const entered = ctx.credentials.get(brokerId)
    const conn = await resolveConnection(broker, ctx.jwt, entered?.password, entered?.username)
    password = conn.password
    const connecting = connect(conn)
    let release = (): void => undefined
    const stopped = new Promise<never>((_, reject) => {
      release = onAbort(ctx.runId, () => reject(new RunStopped()))
    })
    try {
      publisher = await Promise.race([connecting, stopped])
    } catch (e) {
      // stopped while connecting: a connection that is made after all is closed again
      void connecting.then((p) => p.close(), () => undefined)
      throw e
    } finally {
      release()
    }
    await safely('connection status', () => noteConnection(brokerId, true, `Connected for a run (${broker.name})`))
  } catch (e) {
    if (e instanceof RunStopped) {
      for (const r of results) await progress.skip(r, cancelledRuns.get(ctx.runId) ?? 'Skipped: the run was stopped')
      return
    }
    // a password entered for the run never ends up in a result, whatever the broker library put into its error
    const text = errorText(masked(masked(errMsg(e), ctx.credentials.get(brokerId)?.password), password))
    await safely('connection status', () => noteConnection(brokerId, false, text))
    // the error is stored once, with the first result: the others point to it (not 5000 copies of one problem)
    for (const [i, r] of results.entries()) {
      await progress.finish(r, 'ERROR', { errorMessage: i === 0 ? text : 'Not sent - the connection to this broker failed (see the first result of this broker)' })
    }
    return
  }

  // a stop ends the wait for an acknowledgement too: closing the connection rejects what is pending
  const releaseAbort = onAbort(ctx.runId, () => void publisher.close().catch(() => undefined))
  try {
    let stopReason: string | undefined
    for (let i = 0; i < results.length; i++) {
      const r = results[i]
      if (!stopReason && cancelledRuns.has(ctx.runId)) stopReason = cancelledRuns.get(ctx.runId)
      // the pause between two messages to the same broker (not before the first); ends at once when the run is stopped
      if (!stopReason && i > 0 && ctx.delayMs > 0) {
        await pause(ctx.delayMs, ctx.runId)
        if (cancelledRuns.has(ctx.runId)) stopReason = cancelledRuns.get(ctx.runId)
      }
      if (stopReason) {
        await progress.skip(r, stopReason)
        continue
      }
      const passed = await sendOne(r, broker, publisher, ctx)
      if (!passed && ctx.stopOnFailure) stopReason = 'Skipped: an earlier message to this broker failed (stop on first failure)'
    }
  } finally {
    releaseAbort()
    await publisher.close().catch(() => undefined)
  }
}

/** The last connection test of the broker is the last connection a run made: the broker list shows it. */
async function noteConnection(brokerId: string, ok: boolean, message: string): Promise<void> {
  await cds.db.tx(() =>
    UPDATE(Brokers, brokerId).with({
      lastConnectionStatus: ok ? 'OK' : 'ERROR',
      lastConnectionAt: new Date().toISOString(),
      lastConnectionMessage: truncate(message, columnLength('Brokers', 'lastConnectionMessage'))
    })
  )
}

/** Resolves and publishes one message; stores the outcome. Resolves true when the broker accepted it. */
async function sendOne(r: PendingResult, broker: BrokerRecord, publisher: Publisher, ctx: RunContext): Promise<boolean> {
  const { progress } = ctx
  const kept = ctx.testCases.get(r.testCase_ID)
  const tc = kept && (await cds.db.tx(() => withPayload(kept)))
  if (!tc) {
    await progress.finish(r, 'ERROR', { errorMessage: 'Test case was deleted' })
    return false
  }
  let spec
  try {
    spec = buildSpec(tc, await withGenerated(tc, scopeFor(tc, broker, ctx.vars), 'consume'))
  } catch (e) {
    await progress.finish(r, 'ERROR', { errorMessage: errorText(errMsg(e)), deliveryMode: tc.deliveryMode })
    return false
  }
  // variables can make topic and correlation id longer than their columns (HANA would reject the write)
  const sent = {
    deliveryMode: spec.deliveryMode,
    resolvedTopic: truncate(spec.topic, columnLength('RunResults', 'resolvedTopic')),
    resolvedPayload: truncateBytes(spec.payload, RESULT_PAYLOAD_BYTES),
    correlationId: spec.correlationId == null ? null : truncate(spec.correlationId, columnLength('RunResults', 'correlationId'))
  }
  try {
    const res = await publisher.publish(spec)
    await progress.finish(r, 'PASSED', { ...sent, ackLatencyMs: res.latencyMs })
    return true
  } catch (e) {
    // stopped while waiting for the acknowledgement: the connection was closed under it
    const stoppedWaiting = cancelledRuns.has(ctx.runId) && !(e instanceof TemplateError)
    await progress.finish(r, e instanceof TemplateError ? 'ERROR' : 'FAILED', {
      ...sent,
      errorMessage: stoppedWaiting ? 'Stopped while waiting for the acknowledgement - the message may have been delivered' : errorText(errMsg(e))
    })
    return false
  }
}

/**
 * RUNNING while in progress, then FAILED if anything failed or the run was aborted, STOPPED if its user stopped it
 * (and nothing failed before), otherwise PASSED. Keep in sync with TestRuns.outcome in srv/test-service.cds.
 */
export function runOutcome(run: Pick<TestRun, 'status' | 'failedCount'>): 'RUNNING' | 'FAILED' | 'STOPPED' | 'PASSED' {
  if (run.status === 'RUNNING') return 'RUNNING'
  if (run.status === 'FAILED' || (run.failedCount ?? 0) > 0) return 'FAILED'
  return run.status === 'STOPPED' ? 'STOPPED' : 'PASSED'
}

/**
 * Ends runs that can no longer finish (crashed, or the server stopped while they ran): the run gets FAILED,
 * its results without outcome ERROR - so it no longer shows as running or counts against the agent's limit.
 */
export async function failRuns(where: Record<string, unknown>, reason: string): Promise<void> {
  try {
    await cds.db.tx(async () => {
      const runs = await SELECT.from(TestRuns).columns('ID').where({ ...where, status: 'RUNNING' })
      for (const { ID } of runs) {
        await UPDATE(RunResults)
          .with({ status: 'ERROR', errorMessage: errorText(reason), executedAt: new Date().toISOString() })
          .where({ run_ID: ID, status: 'PENDING' })
        const results = await SELECT.from(RunResults).columns('status').where({ run_ID: ID })
        const passed = results.filter((r) => r.status === 'PASSED').length
        const skipped = results.filter((r) => r.status === 'SKIPPED').length
        await UPDATE(TestRuns, ID).with({
          status: 'FAILED',
          finishedAt: new Date().toISOString(),
          passedCount: passed,
          failedCount: results.length - passed - skipped,
          skippedCount: skipped
        })
        LOG.warn(`Run ${ID} marked as FAILED: ${reason}`)
      }
    })
  } catch (e) {
    LOG.error('Cannot mark runs as failed', e)
  }
}

/** "B1: No ack (x50); B2: Connect failed" - an equal problem of a broker once, with how often it happened. */
function problemsOf(bad: Outcome[]): string {
  const counts = new Map<string, number>()
  for (const o of bad) {
    const key = `${o.broker}: ${o.error ?? o.status}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].map(([text, n]) => (n > 1 ? `${text} (×${n})` : text)).join('; ')
}

/** Stores the latest outcome per test case (PASSED only if all brokers passed) and adds it to its history. */
async function updateTestCaseStats(runId: string, perTestCase: Map<string, Outcome[]>) {
  const runAt = new Date().toISOString()
  const ids = [...perTestCase.keys()]
  const before = ids.length
    ? ((await cds.db.tx(() => SELECT.from(TestCaseStats).columns('testCase_ID', 'history').where({ testCase_ID: { in: ids } }))) as { testCase_ID: string; history?: string | null }[])
    : []
  const historyOf = new Map(before.map((r) => [r.testCase_ID, r.history]))
  const rows = [...perTestCase].map(([testCaseId, outcomes]) => {
    const bad = outcomes.filter((o) => o.status !== 'PASSED')
    const status: ResultStatus = !bad.length ? 'PASSED' : bad.some((o) => o.status === 'FAILED') ? 'FAILED' : 'ERROR'
    return {
      testCase_ID: testCaseId,
      status,
      runAt,
      run_ID: runId,
      brokers: truncate([...new Set(outcomes.map((o) => o.broker))].join(', '), columnLength('TestCaseStats', 'brokers')),
      message: bad.length ? truncate(problemsOf(bad), columnLength('TestCaseStats', 'message')) : null,
      history: nextHistory(historyOf.get(testCaseId), status)
    }
  })
  try {
    await cds.db.tx(() => UPSERT.into(TestCaseStats).entries(rows))
  } catch (e) {
    LOG.warn('Cannot update test case stats', e)
  }
}

