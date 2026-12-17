import 'dotenv/config'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const HAS_DB = !!process.env.DATABASE_URL

describe.skipIf(!HAS_DB)('EcoNet roster sync (db)', async () => {
  const { pool, one, query } = await import('../db.js')
  const { runMigrations } = await import('../migrate.js')
  const { syncEconet, ecosystemNames } = await import('./sync.js')
  const uniq = Date.now().toString(36)
  const varId = `var-${uniq}`
  const isvId = `isv-${uniq}`
  const domain = `acme-${uniq}.example`
  let existingId: string

  const roster = (overrides: { overageAt?: string | null; status?: string } = {}) => async () => ({
    generated_at: new Date().toISOString(),
    vars: [{
      id: varId, name: `Acme Partners ${uniq}`, website: `https://${domain}`, domain, status: overrides.status ?? 'active', licensed_users: 10, active_users: 12,
      ecosystems: ['acumatica', 'sage'], last_sign_in_at: '2026-12-16T21:00:00.000Z',
      open_overage: overrides.overageAt === null ? null : { active_users: 12, licensed_users: 10, opened_at: overrides.overageAt ?? '2026-12-15T04:00:00.000Z' },
      created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-16T00:00:00.000Z',
    }],
    isvs: [{
      id: isvId, slug: `acme-isv-${uniq}`, name: `Acme ISV ${uniq}`, website: null, domain: `acmeisv-${uniq}.example`, status: 'active', listed: true,
      ecosystems: ['dynamics-365'], account_count: 2, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-16T00:00:00.000Z',
    }],
  })

  beforeAll(async () => {
    await runMigrations()
    // A hand-made VAR with the same domain but a different name and its own ecosystem: must be matched, not duplicated.
    existingId = (await one<{ id: string }>(`INSERT INTO companies (name, domain, kind, ecosystems) VALUES ($1, $2, 'var', '{NetSuite}') RETURNING id`, [`ACME (old name) ${uniq}`, domain.toUpperCase()]))!.id
  })
  afterAll(async () => {
    await query('DELETE FROM activities WHERE company_id IN (SELECT id FROM companies WHERE econet_id IN ($1, $2))', [varId, isvId])
    await query('DELETE FROM companies WHERE econet_id IN ($1, $2) OR id = $3', [varId, isvId, existingId])
    await query('DELETE FROM econet_syncs WHERE trigger = $1', ['manual'])
    await pool.end()
  })

  it('maps ecosystem slugs to CRM names', () => {
    expect(ecosystemNames(['dynamics-365', 'sap-business-one', 'sage', 'sage', 'other'])).toEqual(['Microsoft', 'SAP-B1', 'Sage', 'other'])
  })

  it('matches by domain, creates the ISV, stamps both, and opens one overage task', async () => {
    const r = await syncEconet('manual', roster())
    expect(r).toMatchObject({ vars: 1, isvs: 1, created: 1, matched: 1, tasks: 1 })
    const v = (await one<Record<string, unknown>>('SELECT * FROM companies WHERE econet_id = $1', [varId]))!
    expect(v.id).toBe(existingId)
    expect(v.econet_kind).toBe('var')
    expect(v.econet_active_users).toBe(12)
    expect(v.econet_licensed_users).toBe(10)
    expect(v.ecosystems).toEqual(['NetSuite', 'Acumatica', 'Sage'])
    expect(v.website).toBe(`https://${domain}`)
    const i = (await one<Record<string, unknown>>('SELECT * FROM companies WHERE econet_id = $1', [isvId]))!
    expect(i.kind).toBe('isv')
    expect(i.ecosystems).toEqual(['Microsoft'])
    const tasks = await query<{ subject: string; body: string }>(`SELECT subject, body FROM activities WHERE company_id = $1 AND type = 'task'`, [existingId])
    expect(tasks).toHaveLength(1)
    expect(tasks[0].subject).toContain('seat overage')
    expect(tasks[0].body).toContain('12 active users on a 10-seat licence')
  })

  it('is idempotent: the same alert never makes a second task, a new alert does, and a status change is audited', async () => {
    const again = await syncEconet('manual', roster())
    expect(again).toMatchObject({ created: 0, matched: 2, tasks: 0 })
    const later = await syncEconet('manual', roster({ overageAt: '2026-12-20T04:00:00.000Z', status: 'inactive' }))
    expect(later.tasks).toBe(1)
    const tasks = await query(`SELECT 1 FROM activities WHERE company_id = $1 AND type = 'task'`, [existingId])
    expect(tasks).toHaveLength(2)
    const audits = await query<{ summary: string }>(`SELECT summary FROM audit_log WHERE entity_type = 'company' AND entity_id = $1 ORDER BY id`, [existingId])
    expect(audits.map((a) => a.summary)).toContain('EcoNet status changed: active → inactive')
    const closed = await syncEconet('manual', roster({ overageAt: null, status: 'inactive' }))
    expect(closed.tasks).toBe(0)
  })

  it('records a failed run', async () => {
    await expect(syncEconet('manual', async () => { throw new Error('EcoNet answered 503') })).rejects.toThrow('503')
    const run = (await one<{ status: string; error: string }>('SELECT status, error FROM econet_syncs ORDER BY id DESC LIMIT 1'))!
    expect(run.status).toBe('error')
    expect(run.error).toContain('503')
  })
})
