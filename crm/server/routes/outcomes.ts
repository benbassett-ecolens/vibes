import { Router } from 'express'
import { z } from 'zod'
import { audit, diff } from '../audit.js'
import { one, pool, query, withTransaction } from '../db.js'
import { requireAdmin } from '../auth.js'
import { badRequest, notFound, parse, parsePaging, parseSort, wrap } from '../http.js'
import { computeFees, periodFor } from '../outcomes/fees.js'
import { parseOutcomeWorkbook } from '../outcomes/importer.js'
import type { ClientTerms, Outcome, OutcomeClient } from '../../shared/types.js'

export const outcomesRouter = Router()

const STATUSES = ['submitted', 'accepted', 'adjusted', 'declined', 'invoiced', 'paid'] as const
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const outcomeSchema = z.object({
  client_company_id: z.string().uuid(),
  partner_company_id: z.string().uuid().nullable().optional(),
  partner_name: z.string().trim().max(200).nullable().optional(),
  customer_name: z.string().trim().min(1).max(200),
  product: z.string().trim().max(200).nullable().optional(),
  sql_at: dateStr.nullable().optional(),
  won_at: dateStr.nullable().optional(),
  lost_at: dateStr.nullable().optional(),
  lcv_reported: z.number().min(0).nullable().optional(),
  lcv_accepted: z.number().min(0).nullable().optional(),
  sql_fee: z.number().min(0).optional(),
  win_fee: z.number().min(0).optional(),
  fees_manual: z.boolean().optional(),
  status: z.enum(STATUSES).optional(),
  decided_by: z.string().trim().max(120).nullable().optional(),
  decided_at: dateStr.nullable().optional(),
  period: dateStr.nullable().optional(),
  invoice_ref: z.string().trim().max(120).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
})

const SELECT = `
  SELECT o.*, c.name AS client_name, p.name AS partner_record_name, u.name AS created_by_name,
    o.sql_fee + o.win_fee AS total_fee
  FROM outcomes o
  JOIN companies c ON c.id = o.client_company_id
  LEFT JOIN companies p ON p.id = o.partner_company_id
  LEFT JOIN users u ON u.id = o.created_by`

const SORTS: Record<string, string> = {
  period: 'o.period', customer: 'lower(o.customer_name)', partner: "lower(COALESCE(p.name, o.partner_name, ''))", status: 'o.status',
  lcv: 'COALESCE(o.lcv_accepted, o.lcv_reported)', fee: 'o.sql_fee + o.win_fee', created_at: 'o.created_at', sql_at: 'o.sql_at', won_at: 'o.won_at',
}

async function loadTerms(companyId: string): Promise<ClientTerms | null> {
  return one<ClientTerms>('SELECT * FROM client_terms WHERE company_id = $1', [companyId])
}

/** Apply terms (unless fees are manual) and derive the billing month when not given. */
async function settle(body: Partial<Outcome> & { client_company_id: string }, keepFees: boolean): Promise<Partial<Outcome>> {
  const out: Partial<Outcome> = { ...body }
  const terms = await loadTerms(body.client_company_id)
  if (!body.fees_manual && !keepFees) {
    const f = computeFees({ sql_at: body.sql_at ?? null, won_at: body.won_at ?? null, lost_at: body.lost_at ?? null, lcv_reported: body.lcv_reported ?? null, lcv_accepted: body.lcv_accepted ?? null, status: body.status ?? 'submitted' }, terms ?? { sql_fee: 0, win_pct: 0 })
    out.sql_fee = f.sql_fee
    out.win_fee = f.win_fee
  }
  if (!body.period) out.period = periodFor({ sql_at: body.sql_at ?? null, won_at: body.won_at ?? null })
  else out.period = `${body.period.slice(0, 7)}-01`
  return out
}

// ---------- clients & terms ----------

/** Companies that have outcomes or terms, with totals. */
outcomesRouter.get(
  '/clients',
  wrap(async (_req, res) => {
    const items = await query<OutcomeClient>(
      `SELECT c.id, c.name, c.kind, t.sql_fee, t.win_pct,
         COUNT(o.id) FILTER (WHERE o.archived_at IS NULL)::int AS outcome_count,
         COUNT(o.id) FILTER (WHERE o.archived_at IS NULL AND o.sql_at IS NOT NULL)::int AS sql_count,
         COUNT(o.id) FILTER (WHERE o.archived_at IS NULL AND o.won_at IS NOT NULL)::int AS win_count,
         COALESCE(SUM(o.sql_fee + o.win_fee) FILTER (WHERE o.archived_at IS NULL AND o.status <> 'declined'), 0) AS fees_total,
         COALESCE(SUM(o.sql_fee + o.win_fee) FILTER (WHERE o.archived_at IS NULL AND o.status IN ('submitted', 'accepted', 'adjusted')), 0) AS fees_uninvoiced
       FROM companies c
       LEFT JOIN client_terms t ON t.company_id = c.id
       LEFT JOIN outcomes o ON o.client_company_id = c.id
       WHERE c.archived_at IS NULL AND (t.company_id IS NOT NULL OR o.id IS NOT NULL)
       GROUP BY c.id, t.sql_fee, t.win_pct ORDER BY c.name`,
    )
    res.json({ items })
  }),
)

outcomesRouter.get(
  '/terms/:companyId',
  wrap(async (req, res) => {
    res.json(await loadTerms(String(req.params.companyId)))
  }),
)

/** Set a client's terms. Future fee calculations use them; existing outcomes are recalculated only when asked. */
outcomesRouter.put(
  '/terms/:companyId',
  requireAdmin,
  wrap(async (req, res) => {
    const body = parse(z.object({ sql_fee: z.number().min(0), win_pct: z.number().min(0).max(100), notes: z.string().max(5000).nullable().optional(), effective_from: dateStr.nullable().optional(), recalculate: z.boolean().optional() }), req.body)
    const companyId = String(req.params.companyId)
    if (!(await one('SELECT 1 FROM companies WHERE id = $1', [companyId]))) throw notFound('Company')
    const before = await loadTerms(companyId)
    await withTransaction(async (client) => {
      await query(
        `INSERT INTO client_terms (company_id, sql_fee, win_pct, notes, effective_from, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (company_id) DO UPDATE SET sql_fee = EXCLUDED.sql_fee, win_pct = EXCLUDED.win_pct, notes = EXCLUDED.notes, effective_from = EXCLUDED.effective_from, updated_by = EXCLUDED.updated_by`,
        [companyId, body.sql_fee, body.win_pct, body.notes ?? null, body.effective_from ?? null, req.user.id], client,
      )
      await audit(client, { entityType: 'company', entityId: companyId, action: 'update', actorId: req.user.id, changes: { client_terms: { from: before ? { sql_fee: before.sql_fee, win_pct: before.win_pct } : null, to: { sql_fee: body.sql_fee, win_pct: body.win_pct } } }, summary: `Set outcome terms: $${body.sql_fee} per SQL, ${body.win_pct}% per win` })
      if (body.recalculate) {
        const rows = await query<Outcome>(`SELECT * FROM outcomes WHERE client_company_id = $1 AND archived_at IS NULL AND NOT fees_manual AND status NOT IN ('invoiced', 'paid')`, [companyId], client)
        for (const o of rows) {
          const f = computeFees(o, { sql_fee: body.sql_fee, win_pct: body.win_pct })
          if (Number(o.sql_fee) !== f.sql_fee || Number(o.win_fee) !== f.win_fee) await query('UPDATE outcomes SET sql_fee = $2, win_fee = $3 WHERE id = $1', [o.id, f.sql_fee, f.win_fee], client)
        }
      }
    })
    res.json(await loadTerms(companyId))
  }),
)

// ---------- outcomes ----------

outcomesRouter.get(
  '/',
  wrap(async (req, res) => {
    const q = req.query as Record<string, unknown>
    const { sql } = parseSort(q, SORTS, 'period', 'desc')
    const { limit, offset } = parsePaging(q, 100, 1000)
    const where: string[] = ['o.archived_at IS NULL']
    const params: unknown[] = []
    const add = (s: string, v: unknown) => { params.push(v); where.push(s.replace('?', `$${params.length}`)) }
    if (typeof q.client_id === 'string' && q.client_id) add('o.client_company_id = ?', q.client_id)
    if (typeof q.partner_id === 'string' && q.partner_id) add('o.partner_company_id = ?', q.partner_id)
    if (typeof q.month === 'string' && /^\d{4}-\d{2}$/.test(q.month)) add('o.period = ?', `${q.month}-01`)
    if (typeof q.status === 'string' && (STATUSES as readonly string[]).includes(q.status)) add('o.status = ?', q.status)
    if (q.kind === 'sql') where.push('o.sql_at IS NOT NULL')
    if (q.kind === 'win') where.push('o.won_at IS NOT NULL')
    if (typeof q.q === 'string' && q.q.trim()) { params.push(`%${q.q.trim()}%`); where.push(`(o.customer_name ILIKE $${params.length} OR o.partner_name ILIKE $${params.length} OR p.name ILIKE $${params.length} OR o.product ILIKE $${params.length} OR o.notes ILIKE $${params.length})`) }
    const whereSql = `WHERE ${where.join(' AND ')}`
    const total = (await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM outcomes o LEFT JOIN companies p ON p.id = o.partner_company_id ${whereSql}`, params))!.n
    const items = await query<Outcome>(`${SELECT} ${whereSql} ORDER BY ${sql}, o.created_at DESC LIMIT ${limit} OFFSET ${offset}`, params)
    res.json({ items, total, limit, offset })
  }),
)

/** Monthly statement: per client, the outcomes billed in that month and their totals. */
outcomesRouter.get(
  '/statement',
  wrap(async (req, res) => {
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7)
    const clientId = typeof req.query.client_id === 'string' && req.query.client_id ? req.query.client_id : null
    const items = await query<Outcome>(`${SELECT} WHERE o.archived_at IS NULL AND o.period = $1 AND ($2::uuid IS NULL OR o.client_company_id = $2) ORDER BY c.name, o.won_at NULLS LAST, o.sql_at, o.customer_name`, [`${month}-01`, clientId])
    const byClient = new Map<string, { client_id: string; client_name: string; sql_count: number; win_count: number; lcv: number; sql_fees: number; win_fees: number; total: number; declined: number }>()
    for (const o of items) {
      const b = byClient.get(o.client_company_id) ?? { client_id: o.client_company_id, client_name: o.client_name ?? '', sql_count: 0, win_count: 0, lcv: 0, sql_fees: 0, win_fees: 0, total: 0, declined: 0 }
      if (o.status === 'declined') b.declined++
      else {
        if (o.sql_at) b.sql_count++
        if (o.won_at) { b.win_count++; b.lcv += Number(o.lcv_accepted ?? o.lcv_reported ?? 0) }
        b.sql_fees += Number(o.sql_fee); b.win_fees += Number(o.win_fee); b.total += Number(o.sql_fee) + Number(o.win_fee)
      }
      byClient.set(o.client_company_id, b)
    }
    res.json({ month, items, clients: [...byClient.values()] })
  }),
)

outcomesRouter.get(
  '/statement.csv',
  wrap(async (req, res) => {
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : new Date().toISOString().slice(0, 7)
    const clientId = typeof req.query.client_id === 'string' && req.query.client_id ? req.query.client_id : null
    const items = await query<Outcome>(`${SELECT} WHERE o.archived_at IS NULL AND o.period = $1 AND ($2::uuid IS NULL OR o.client_company_id = $2) ORDER BY c.name, o.won_at NULLS LAST, o.sql_at, o.customer_name`, [`${month}-01`, clientId])
    const esc = (v: unknown) => { const t = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
    const head = ['Client', 'Partner', 'Customer', 'Product', 'SQL date', 'Win date', 'Lost date', 'LCV reported', 'LCV accepted', 'SQL fee', 'Win fee', 'Total fee', 'Status', 'Decided by', 'Decided on', 'Notes']
    const lines = items.map((o) => [o.client_name, o.partner_record_name ?? o.partner_name, o.customer_name, o.product, o.sql_at, o.won_at, o.lost_at, o.lcv_reported, o.lcv_accepted, o.sql_fee, o.win_fee, Number(o.sql_fee) + Number(o.win_fee), o.status, o.decided_by, o.decided_at, o.notes].map(esc).join(','))
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="outcomes-${month}${clientId ? '-client' : ''}.csv"`)
    res.send([head.join(','), ...lines].join('\n'))
  }),
)

outcomesRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const o = await one<Outcome>(`${SELECT} WHERE o.id = $1`, [String(req.params.id)])
    if (!o) throw notFound('Outcome')
    res.json(o)
  }),
)

outcomesRouter.post(
  '/',
  wrap(async (req, res) => {
    const body = parse(outcomeSchema, req.body)
    if (!body.sql_at && !body.won_at && !body.lost_at) throw badRequest('Give at least an SQL date, a win date or a lost date')
    const s = await settle({ ...body, status: body.status ?? 'submitted' } as never, !!body.fees_manual)
    const o = await withTransaction(async (client) => {
      const row = (await one<{ id: string }>(
        `INSERT INTO outcomes (client_company_id, partner_company_id, partner_name, customer_name, product, sql_at, won_at, lost_at, lcv_reported, lcv_accepted, sql_fee, win_fee, fees_manual, status, decided_by, decided_at, period, invoice_ref, notes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING id`,
        [body.client_company_id, body.partner_company_id ?? null, body.partner_name ?? null, body.customer_name, body.product ?? null, body.sql_at ?? null, body.won_at ?? null, body.lost_at ?? null, body.lcv_reported ?? null, body.lcv_accepted ?? null,
          s.sql_fee ?? body.sql_fee ?? 0, s.win_fee ?? body.win_fee ?? 0, !!body.fees_manual, body.status ?? 'submitted', body.decided_by ?? null, body.decided_at ?? null, s.period, body.invoice_ref ?? null, body.notes ?? null, req.user.id],
        client,
      ))!
      await audit(client, { entityType: 'outcome', entityId: row.id, action: 'create', actorId: req.user.id, changes: { customer: body.customer_name, sql_at: body.sql_at ?? null, won_at: body.won_at ?? null, lcv: body.lcv_reported ?? null }, summary: `Logged outcome: ${body.customer_name}` })
      return row
    })
    res.status(201).json(await one<Outcome>(`${SELECT} WHERE o.id = $1`, [o.id]))
  }),
)

outcomesRouter.patch(
  '/:id',
  wrap(async (req, res) => {
    const body = parse(outcomeSchema.partial(), req.body)
    const before = await one<Outcome>('SELECT * FROM outcomes WHERE id = $1', [String(req.params.id)])
    if (!before) throw notFound('Outcome')
    const next = { ...before, ...body } as Outcome
    // Fees: recomputed from terms unless the row is manual or the caller typed a fee in this request.
    const typedFee = body.sql_fee !== undefined || body.win_fee !== undefined
    if (typedFee) next.fees_manual = body.fees_manual ?? true
    const s = await settle(next, typedFee || !!next.fees_manual)
    const after = { ...next, ...s, period: body.period ? `${body.period.slice(0, 7)}-01` : (body.sql_at !== undefined || body.won_at !== undefined ? s.period : before.period) }
    await withTransaction(async (client) => {
      await query(
        `UPDATE outcomes SET partner_company_id = $2, partner_name = $3, customer_name = $4, product = $5, sql_at = $6, won_at = $7, lost_at = $8, lcv_reported = $9, lcv_accepted = $10,
           sql_fee = $11, win_fee = $12, fees_manual = $13, status = $14, decided_by = $15, decided_at = $16, period = $17, invoice_ref = $18, notes = $19, client_company_id = $20 WHERE id = $1`,
        [before.id, after.partner_company_id ?? null, after.partner_name ?? null, after.customer_name, after.product ?? null, after.sql_at ?? null, after.won_at ?? null, after.lost_at ?? null, after.lcv_reported ?? null, after.lcv_accepted ?? null,
          after.sql_fee, after.win_fee, !!after.fees_manual, after.status, after.decided_by ?? null, after.decided_at ?? null, after.period, after.invoice_ref ?? null, after.notes ?? null, after.client_company_id],
        client,
      )
      const changes = diff(before as never, after as never, ['updated_at', 'created_at', 'client_name', 'partner_record_name', 'created_by_name', 'total_fee'])
      if (Object.keys(changes).length) await audit(client, { entityType: 'outcome', entityId: before.id, action: 'update', actorId: req.user.id, changes, summary: `${before.customer_name}: ${Object.keys(changes).join(', ')}` })
    })
    res.json(await one<Outcome>(`${SELECT} WHERE o.id = $1`, [before.id]))
  }),
)

outcomesRouter.delete(
  '/:id',
  wrap(async (req, res) => {
    const o = await one<Outcome>('UPDATE outcomes SET archived_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING *', [String(req.params.id)])
    if (!o) throw notFound('Outcome')
    await audit(pool, { entityType: 'outcome', entityId: o.id, action: 'archive', actorId: req.user.id, summary: `Removed outcome ${o.customer_name}` })
    res.json({ ok: true })
  }),
)

/** Audit trail for one outcome (what the client challenged, who changed what). */
outcomesRouter.get(
  '/:id/history',
  wrap(async (req, res) => {
    const items = await query('SELECT l.id, l.action, l.changes, l.summary, l.created_at, u.name AS actor_name FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id WHERE l.entity_type = $1 AND l.entity_id = $2 ORDER BY l.created_at DESC LIMIT 100', ['outcome', String(req.params.id)])
    res.json({ items })
  }),
)

// ---------- workbook import ----------

const importSchema = z.object({ client_company_id: z.string().uuid(), file_base64: z.string().min(10), filename: z.string().max(200).optional() })

outcomesRouter.post(
  '/import/preview',
  requireAdmin,
  wrap(async (req, res) => {
    const body = parse(importSchema, req.body)
    const parsed = parseOutcomeWorkbook(Buffer.from(body.file_base64, 'base64'))
    const partners = await query<{ id: string; name: string }>(`SELECT id, name FROM companies WHERE archived_at IS NULL AND kind <> 'company'`)
    const match = (n: string | null) => (n ? partners.find((p) => p.name.toLowerCase() === n.toLowerCase()) ?? null : null)
    res.json({ ...parsed, rows: parsed.rows.map((r) => ({ ...r, partner_company_id: match(r.partner_name)?.id ?? null })) })
  }),
)

outcomesRouter.post(
  '/import/commit',
  requireAdmin,
  wrap(async (req, res) => {
    const body = parse(importSchema.extend({ rows: z.array(z.object({ partner_company_id: z.string().uuid().nullable().optional(), partner_name: z.string().nullable(), customer_name: z.string().min(1), product: z.string().nullable(), sql_at: dateStr.nullable(), won_at: dateStr.nullable(), lost_at: dateStr.nullable(), lcv_reported: z.number().nullable(), sql_fee: z.number().nullable(), win_fee: z.number().nullable(), notes: z.string().nullable(), status: z.enum(['submitted', 'accepted', 'declined']) })).optional() }), req.body)
    const rows: Array<{ partner_company_id?: string | null; partner_name: string | null; customer_name: string; product: string | null; sql_at: string | null; won_at: string | null; lost_at: string | null; lcv_reported: number | null; sql_fee: number | null; win_fee: number | null; notes: string | null; status: 'submitted' | 'accepted' | 'declined' }> =
      body.rows ?? parseOutcomeWorkbook(Buffer.from(body.file_base64, 'base64')).rows
    const terms = (await loadTerms(body.client_company_id)) ?? { sql_fee: 0, win_pct: 0 }
    let created = 0, skipped = 0
    await withTransaction(async (client) => {
      for (const r of rows) {
        if (!r.sql_at && !r.won_at && !r.lost_at) { skipped++; continue }
        const dup = await one('SELECT 1 FROM outcomes WHERE client_company_id = $1 AND lower(customer_name) = $2 AND COALESCE(sql_at, won_at, lost_at) = COALESCE($3::date, $4::date, $5::date) AND archived_at IS NULL', [body.client_company_id, r.customer_name.toLowerCase(), r.sql_at, r.won_at, r.lost_at], client)
        if (dup) { skipped++; continue }
        const manual = r.sql_fee !== null || r.win_fee !== null
        const f = manual ? { sql_fee: r.sql_fee ?? 0, win_fee: r.win_fee ?? 0 } : computeFees({ ...r, lcv_accepted: null }, terms as never)
        await query(
          `INSERT INTO outcomes (client_company_id, partner_company_id, partner_name, customer_name, product, sql_at, won_at, lost_at, lcv_reported, sql_fee, win_fee, fees_manual, status, period, notes, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [body.client_company_id, r.partner_company_id ?? null, r.partner_name, r.customer_name, r.product, r.sql_at, r.won_at, r.lost_at, r.lcv_reported, f.sql_fee, f.win_fee, manual, r.status, periodFor(r), r.notes, req.user.id], client,
        )
        created++
      }
      await audit(client, { entityType: 'company', entityId: body.client_company_id, action: 'update', actorId: req.user.id, changes: { outcomes_imported: created, file: body.filename ?? null }, summary: `Imported ${created} outcomes from ${body.filename ?? 'a workbook'}` })
    })
    res.json({ created, skipped })
  }),
)
