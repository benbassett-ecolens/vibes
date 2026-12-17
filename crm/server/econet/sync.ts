import { audit } from '../audit.js'
import { one, query, withTransaction } from '../db.js'
import { fetchRoster, type Roster, type RosterFetcher, type RosterIsv, type RosterVar } from './client.js'
import type pg from 'pg'

/** EcoNet ecosystem slugs → the ecosystem names the CRM uses on companies. */
export const ECOSYSTEM_NAMES: Record<string, string> = {
  acumatica: 'Acumatica',
  'sap-business-one': 'SAP-B1',
  'dynamics-365': 'Microsoft',
  sage: 'Sage',
  netsuite: 'NetSuite',
}
export const ecosystemNames = (slugs: string[]) => Array.from(new Set(slugs.map((s) => ECOSYSTEM_NAMES[s] ?? s)))

export interface SyncResult { id: number; vars: number; isvs: number; created: number; matched: number; tasks: number }

interface CompanyRow { id: string; name: string; owner_id: string | null; ecosystems: string[]; econet_status: string | null; econet_overage_opened_at: string | null; archived_at: string | null }

const norm = (d: string | null | undefined) => (d ? d.trim().toLowerCase().replace(/^www\./, '') : null)

/** The CRM company for an EcoNet record: by EcoNet id, then domain, then exact name within the kind. */
async function findCompany(client: pg.PoolClient, kind: 'var' | 'isv', econetId: string, domain: string | null, name: string): Promise<CompanyRow | null> {
  const byId = await one<CompanyRow>('SELECT id, name, owner_id, ecosystems, econet_status, econet_overage_opened_at, archived_at FROM companies WHERE econet_id = $1', [econetId], client)
  if (byId) return byId
  const d = norm(domain)
  if (d) {
    const byDomain = await one<CompanyRow>(
      `SELECT id, name, owner_id, ecosystems, econet_status, econet_overage_opened_at, archived_at FROM companies WHERE econet_id IS NULL AND lower(domain) = $1 ORDER BY (kind = $2) DESC, archived_at NULLS FIRST, created_at LIMIT 1`,
      [d, kind],
      client,
    )
    if (byDomain) return byDomain
  }
  return one<CompanyRow>(
    `SELECT id, name, owner_id, ecosystems, econet_status, econet_overage_opened_at, archived_at FROM companies WHERE econet_id IS NULL AND kind = $2 AND lower(name) = lower($1) ORDER BY archived_at NULLS FIRST, created_at LIMIT 1`,
    [name.trim(), kind],
    client,
  )
}

interface Stamp {
  kind: 'var' | 'isv'
  id: string
  name: string
  website: string | null
  domain: string | null
  status: string
  licensed: number | null
  active: number
  ecosystems: string[]
  lastSignIn: string | null
  overageOpenedAt: string | null
  overageText: string | null
}

const stampVar = (v: RosterVar): Stamp => ({
  kind: 'var', id: v.id, name: v.name, website: v.website, domain: v.domain, status: v.status, licensed: v.licensed_users, active: v.active_users,
  ecosystems: ecosystemNames(v.ecosystems), lastSignIn: v.last_sign_in_at, overageOpenedAt: v.open_overage?.opened_at ?? null,
  overageText: v.open_overage ? `${v.open_overage.active_users} active users on a ${v.open_overage.licensed_users}-seat licence` : null,
})
const stampIsv = (i: RosterIsv): Stamp => ({
  kind: 'isv', id: i.id, name: i.name, website: i.website, domain: i.domain, status: i.listed ? i.status : `${i.status} (unlisted)`, licensed: null, active: i.account_count,
  ecosystems: ecosystemNames(i.ecosystems), lastSignIn: null, overageOpenedAt: null, overageText: null,
})

async function applyStamp(client: pg.PoolClient, s: Stamp, counters: SyncResult): Promise<void> {
  const existing = await findCompany(client, s.kind, s.id, s.domain, s.name)
  let companyId: string
  if (!existing) {
    const row = (await one<{ id: string }>(
      `INSERT INTO companies (name, domain, website, ecosystems, kind, notes)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [s.name, norm(s.domain), s.website, s.ecosystems, s.kind, `Added from EcoNet (${s.kind.toUpperCase()} record created ${new Date().toISOString().slice(0, 10)}).`],
      client,
    ))!
    companyId = row.id
    counters.created++
    await audit(client, { entityType: 'company', entityId: companyId, action: 'create', actorId: null, changes: { source: 'econet', econet_id: s.id }, summary: `Created from EcoNet ${s.kind.toUpperCase()} "${s.name}"` })
  } else {
    companyId = existing.id
    counters.matched++
    if (existing.econet_status && existing.econet_status !== s.status) {
      await audit(client, { entityType: 'company', entityId: companyId, action: 'update', actorId: null, changes: { econet_status: { from: existing.econet_status, to: s.status } }, summary: `EcoNet status changed: ${existing.econet_status} → ${s.status}` })
    }
  }
  // Fill ecosystems the CRM does not know yet; never remove what someone set by hand.
  const merged = Array.from(new Set([...(existing?.ecosystems ?? []), ...s.ecosystems]))
  await query(
    `UPDATE companies SET econet_id = $2, econet_kind = $3, econet_status = $4, econet_licensed_users = $5, econet_active_users = $6, econet_ecosystems = $7,
       econet_last_sign_in_at = $8, econet_overage_opened_at = $9, econet_synced_at = now(), ecosystems = $10,
       website = COALESCE(website, $11), domain = COALESCE(domain, $12)
     WHERE id = $1`,
    [companyId, s.id, s.kind, s.status, s.licensed, s.active, s.ecosystems, s.lastSignIn, s.overageOpenedAt, merged, s.website, norm(s.domain)],
    client,
  )
  // A new seat overage becomes a task for the account owner (once per alert).
  const seenAt = existing?.econet_overage_opened_at ? new Date(existing.econet_overage_opened_at).getTime() : null
  if (s.overageOpenedAt && seenAt !== new Date(s.overageOpenedAt).getTime()) {
    const owner = existing?.owner_id ?? null
    const due = new Date(Date.now() + 3 * 86400e3)
    due.setUTCHours(16, 0, 0, 0)
    await query(
      `INSERT INTO activities (type, subject, body, company_id, owner_id, due_at, created_by)
       VALUES ('task', $1, $2, $3, $4, $5, NULL)`,
      [`EcoNet seat overage: ${s.name}`, `${s.overageText}. EcoNet opened the alert ${s.overageOpenedAt.slice(0, 10)}. Talk to them about a bigger licence (true-up).`, companyId, owner, due.toISOString()],
      client,
    )
    counters.tasks++
    await audit(client, { entityType: 'company', entityId: companyId, action: 'update', actorId: null, changes: { econet_overage: { from: null, to: s.overageText } }, summary: `EcoNet seat overage: ${s.overageText}` })
  }
}

/** One full pass over the roster. Every record is upserted inside one transaction; the run row records the outcome. */
export async function syncEconet(trigger: 'scheduled' | 'manual', fetcher: RosterFetcher = fetchRoster): Promise<SyncResult> {
  const run = (await one<{ id: number }>('INSERT INTO econet_syncs (trigger) VALUES ($1) RETURNING id', [trigger]))!
  const counters: SyncResult = { id: run.id, vars: 0, isvs: 0, created: 0, matched: 0, tasks: 0 }
  try {
    const roster: Roster = await fetcher()
    counters.vars = roster.vars.length
    counters.isvs = roster.isvs.length
    await withTransaction(async (client) => {
      for (const v of roster.vars) await applyStamp(client, stampVar(v), counters)
      for (const i of roster.isvs) await applyStamp(client, stampIsv(i), counters)
    })
    await query(`UPDATE econet_syncs SET finished_at = now(), status = 'ok', vars = $2, isvs = $3, created = $4, matched = $5, tasks = $6 WHERE id = $1`, [run.id, counters.vars, counters.isvs, counters.created, counters.matched, counters.tasks])
    return counters
  } catch (e) {
    const msg = (e as Error).message ?? String(e)
    await query(`UPDATE econet_syncs SET finished_at = now(), status = 'error', error = $2 WHERE id = $1`, [run.id, msg.slice(0, 2000)])
    throw e
  }
}
