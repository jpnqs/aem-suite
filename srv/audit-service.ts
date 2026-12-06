import cds from '@sap/cds'
import { config } from './lib/core/config'

type Columns = { ref?: string[] }[]
const columnsOf = (req: cds.Request) => (req.query as { SELECT?: { columns?: Columns } }).SELECT?.columns

export default class AuditService extends cds.ApplicationService {
  async init() {
    const { AuditLog } = this.entities

    this.on('auditRetentionDays', () => config().audit.retentionDays)

    // the details of an audit entry one per line ("url, msgVpn" -> one line each): they need the details column
    const asksChanges = (req: cds.Request) => !!columnsOf(req)?.some((c) => c.ref?.[0] === 'changes')
    this.before('READ', AuditLog, (req) => {
      const columns = columnsOf(req)
      if (asksChanges(req) && !columns!.some((c) => c.ref?.[0] === 'details')) columns!.push({ ref: ['details'] })
    })
    this.after('READ', AuditLog, (rows, req) => {
      if (!asksChanges(req)) return
      for (const r of (Array.isArray(rows) ? rows : [rows]) as { details?: string | null; changes?: string | null }[]) {
        if (r) r.changes = r.details ? r.details.split(', ').join('\n') : null
      }
    })

    return super.init()
  }
}
