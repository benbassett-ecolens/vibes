import { Router } from 'express'
import { timingSafeEqual } from 'node:crypto'
import { config } from '../config.js'
import { query } from '../db.js'
import { requireAdmin } from '../auth.js'
import { HttpError, forbidden, wrap } from '../http.js'
import { econetConfigured } from './client.js'
import { syncEconet } from './sync.js'

interface SyncRow { id: number; trigger: string; started_at: string; finished_at: string | null; status: string; vars: number; isvs: number; created: number; matched: number; tasks: number; error: string | null }

/** Signed-in routes: status for the Settings card and the company page, and an admin "Sync now". */
export const econetRouter = Router()

econetRouter.get(
  '/status',
  wrap(async (_req, res) => {
    const runs = await query<SyncRow>('SELECT * FROM econet_syncs ORDER BY id DESC LIMIT 10')
    const linked = await query<{ kind: string; n: number }>('SELECT econet_kind AS kind, COUNT(*)::int AS n FROM companies WHERE econet_id IS NOT NULL AND archived_at IS NULL GROUP BY 1')
    res.json({ configured: econetConfigured(), url: config.econetUrl || null, linked: Object.fromEntries(linked.map((r) => [r.kind, r.n])), runs })
  }),
)

econetRouter.post(
  '/sync',
  requireAdmin,
  wrap(async (_req, res) => {
    if (!econetConfigured()) throw new HttpError(503, 'ECONET_URL is not configured')
    res.json(await syncEconet('manual'))
  }),
)

/** Cloud Scheduler entry point, same shared secret as /api/internal/sync. */
export const econetInternalRouter = Router()

econetInternalRouter.post(
  '/econet',
  wrap(async (req, res) => {
    const auth = req.headers.authorization ?? ''
    if (!config.syncSecret) throw new HttpError(503, 'SYNC_SECRET is not configured')
    const given = Buffer.from(auth.replace(/^Bearer\s+/i, ''))
    const expected = Buffer.from(config.syncSecret)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw forbidden()
    res.json(await syncEconet('scheduled'))
  }),
)
