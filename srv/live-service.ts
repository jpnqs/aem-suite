import cds from '@sap/cds'
import { TestRuns } from '#cds-models/aem/suite'
import { isSubscriptionOwner } from './lib/solace/subscription-hub'

/**
 * The websocket plugin has entered the context(s) of a `wsContext` message when this runs, so a rejected one is
 * exited again here - no event is emitted in between (events come from runs and broker callbacks, not from this
 * request). Without the check any Tester who knew the ID of another user's run or subscription received its events.
 */
export default class LiveService extends cds.ApplicationService {
  async init() {
    this.on('wsContext', async (req) => {
      const data = req.data as { context?: string | string[]; contexts?: string[]; exit?: boolean }
      if (data.exit) return
      const wanted = [data.contexts ?? [], data.context ?? []].flat().filter(Boolean)
      const denied: string[] = []
      for (const id of wanted) if (!(await mayEnter(id, req.user))) denied.push(id)
      if (!denied.length) return
      const ws = (cds.context as unknown as { ws?: { service?: { exit(context: string): Promise<void> } } }).ws
      for (const id of denied) await ws?.service?.exit(id)
      req.reject(403, 'Not your run or subscription')
    })
    return super.init()
  }
}

/** A run or subscription of the user's own (an Operator may watch any); an unknown ID is refused. */
async function mayEnter(id: string, user: cds.User): Promise<boolean> {
  if (user.is('Operator')) return true
  if (isSubscriptionOwner(id, user.id)) return true
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  const run = await SELECT.one.from(TestRuns).columns('createdBy').where({ ID: id })
  return run?.createdBy === user.id
}
