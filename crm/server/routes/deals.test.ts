/** Creating a deal through the real HTTP stack (the path every rep uses). Needs DATABASE_URL. */
import 'dotenv/config'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'

const HAS_DB = !!process.env.DATABASE_URL

describe.skipIf(!HAS_DB)('POST /api/deals (db)', async () => {
  const { pool, one, query } = await import('../db.js')
  const { runMigrations } = await import('../migrate.js')
  const { config } = await import('../config.js')
  const { createApp } = await import('../index.js')
  const uniq = Math.random().toString(36).slice(2, 8)
  let base = ''
  let cookie = ''
  let server: import('node:http').Server
  let contactId = ''
  const ids: string[] = []

  beforeAll(async () => {
    await runMigrations()
    config.authDevMode = true
    config.allowedDomain = 'ecolens.io'
    server = createApp().listen(0)
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const login = await fetch(`${base}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `rep-${uniq}@ecolens.io`, name: 'Rep' }) })
    expect(login.status).toBe(200)
    cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
    contactId = (await one<{ id: string }>(`INSERT INTO contacts (first_name, email) VALUES ('Ann', $1) RETURNING id`, [`ann-${uniq}@customer.test`]))!.id
  })

  afterAll(async () => {
    for (const id of ids) await query('DELETE FROM deals WHERE id = $1', [id])
    await query('DELETE FROM contacts WHERE id = $1', [contactId])
    await query('DELETE FROM users WHERE email = $1', [`rep-${uniq}@ecolens.io`])
    server.close()
    await pool.end()
  })

  const create = async (extra: Record<string, unknown> = {}) => {
    const pipes = await (await fetch(`${base}/api/pipelines`, { headers: { cookie } })).json()
    const pl = pipes.items[0]
    const res = await fetch(`${base}/api/deals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ title: `Deal ${uniq}`, pipeline_id: pl.id, stage_id: pl.stages[0].id, amount: 1000, contact_id: contactId, expected_close_date: '2027-01-31', lead_source: 'Referral', deal_type: 'new_business', next_activity: { subject: 'Intro call', due_at: new Date(Date.now() + 86400e3).toISOString() }, ...extra }),
    })
    const body = await res.json()
    if (body.id) ids.push(body.id)
    return { status: res.status, body }
  }

  it('creates a deal with the required fields and no business unit', async () => {
    const r = await create()
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.title).toBe(`Deal ${uniq}`)
    expect(r.body.business_unit).toBeNull()
    expect(r.body.next_activity_type).toBeTruthy()
  })

  it('stores an explicit business unit and rejects an unknown one', async () => {
    const bad = await create({ business_unit: 'nope' })
    expect(bad.status).toBe(400)
    const r = await create({ business_unit: 'econet' })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.business_unit).toBe('econet')
  })

  it('copies the business unit onto an auto-created renewal', async () => {
    const r = await create({ business_unit: 'econet' })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    await query('UPDATE deals SET contract_months = 12, contract_start_date = CURRENT_DATE, closed_at = now() WHERE id = $1', [r.body.id])
    const { createRenewal } = await import('./deals.js')
    const client = await pool.connect()
    let renewalId: string | null = null
    try { renewalId = await createRenewal(client, r.body.id, null) } finally { client.release() }
    expect(renewalId).toBeTruthy()
    if (renewalId) ids.push(renewalId)
    const renewal = await one<{ business_unit: string | null }>('SELECT business_unit FROM deals WHERE id = $1', [renewalId])
    expect(renewal?.business_unit).toBe('econet')
  })
})
