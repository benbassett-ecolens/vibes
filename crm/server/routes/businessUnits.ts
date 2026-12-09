/** Business units: a short admin-managed list. Products and deals reference a unit by key. */
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from '../auth.js'
import { audit } from '../audit.js'
import { one, pool, query } from '../db.js'
import { badRequest, notFound, parse, wrap } from '../http.js'
import type { BusinessUnit } from '../../shared/types.js'

export const businessUnitsRouter = Router()

const SELECT = `
  SELECT bu.*,
    (SELECT COUNT(*)::int FROM products p WHERE p.business_unit = bu.key) AS products_count,
    (SELECT COUNT(*)::int FROM deals d WHERE d.business_unit = bu.key AND d.archived_at IS NULL) AS deals_count
  FROM business_units bu`

/** Stable key from a name: "VAR Services" → var_services. */
export function slugify(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!s) throw badRequest('Name needs at least one letter or digit')
  return s
}

/** True when the key names an existing unit (used by the product and deal routes). */
export async function businessUnitExists(key: string): Promise<boolean> {
  return !!(await one('SELECT 1 FROM business_units WHERE key = $1', [key]))
}

businessUnitsRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ items: await query<BusinessUnit>(`${SELECT} ORDER BY bu.position, bu.name`) })
  }),
)

const nameSchema = z.object({ name: z.string().trim().min(1).max(60) })

businessUnitsRouter.post(
  '/',
  requireAdmin,
  wrap(async (req, res) => {
    const { name } = parse(nameSchema, req.body)
    const key = slugify(name)
    if (await one('SELECT 1 FROM business_units WHERE key = $1 OR lower(name) = lower($2)', [key, name])) throw badRequest('A business unit with that name already exists')
    const r = (await one<BusinessUnit>(
      `WITH ins AS (INSERT INTO business_units (key, name, position) VALUES ($1, $2, (SELECT COALESCE(MAX(position), -1) + 1 FROM business_units)) RETURNING *)
       SELECT ins.*, 0 AS products_count, 0 AS deals_count FROM ins`,
      [key, name],
    ))!
    await audit(pool, { entityType: 'business_unit', entityId: r.id, action: 'create', actorId: req.user.id, changes: { name }, summary: `Added business unit ${name}` })
    res.status(201).json(r)
  }),
)

businessUnitsRouter.patch(
  '/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const body = parse(nameSchema.extend({ position: z.number().int().min(0).optional() }), req.body)
    const before = await one<BusinessUnit>('SELECT * FROM business_units WHERE id = $1', [req.params.id])
    if (!before) throw notFound('Business unit')
    if (await one('SELECT 1 FROM business_units WHERE lower(name) = lower($1) AND id <> $2', [body.name, before.id])) throw badRequest('A business unit with that name already exists')
    await query('UPDATE business_units SET name = $2, position = COALESCE($3, position) WHERE id = $1', [before.id, body.name, body.position ?? null])
    const after = (await one<BusinessUnit>(`${SELECT} WHERE bu.id = $1`, [before.id]))!
    if (before.name !== after.name) {
      await audit(pool, { entityType: 'business_unit', entityId: before.id, action: 'update', actorId: req.user.id, changes: { name: { from: before.name, to: after.name } }, summary: `Renamed business unit ${before.name} → ${after.name}` })
    }
    res.json(after)
  }),
)

businessUnitsRouter.delete(
  '/:id',
  requireAdmin,
  wrap(async (req, res) => {
    const r = await one<BusinessUnit>(`${SELECT} WHERE bu.id = $1`, [req.params.id])
    if (!r) throw notFound('Business unit')
    // The foreign keys clear the unit from products and deals that carried it.
    await query('DELETE FROM business_units WHERE id = $1', [r.id])
    await audit(pool, { entityType: 'business_unit', entityId: r.id, action: 'delete', actorId: req.user.id, changes: { name: r.name, products_cleared: r.products_count, deals_cleared: r.deals_count }, summary: `Removed business unit ${r.name} (cleared from ${r.products_count} products, ${r.deals_count} deals)` })
    res.json({ ok: true, products_cleared: r.products_count, deals_cleared: r.deals_count })
  }),
)
