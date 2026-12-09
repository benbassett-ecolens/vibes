import { Router } from 'express'
import { timingSafeEqual } from 'node:crypto'
import { config } from '../config.js'
import { query } from '../db.js'
import { requireAdmin } from '../auth.js'
import { HttpError, forbidden, wrap } from '../http.js'
import { briefingSheetUrl, publishBriefing } from './publish.js'

interface PublishRow { id: number; trigger: string; started_at: string; finished_at: string | null; status: string; rows: number; error: string | null }

/** Signed-in routes: status for the Settings card and an admin "Publish now". */
export const briefingRouter = Router()

briefingRouter.get(
  '/status',
  wrap(async (_req, res) => {
    const runs = await query<PublishRow>('SELECT * FROM briefing_publishes ORDER BY id DESC LIMIT 10')
    res.json({ configured: !!config.briefingSheetId, spreadsheet_url: briefingSheetUrl(), service_account: config.briefingServiceAccount || null, runs })
  }),
)

briefingRouter.post(
  '/publish',
  requireAdmin,
  wrap(async (_req, res) => {
    if (!config.briefingSheetId) throw new HttpError(503, 'BRIEFING_SHEET_ID is not configured')
    res.json(await publishBriefing('manual'))
  }),
)

/** Cloud Scheduler entry point, same shared secret as /api/internal/sync. */
export const briefingInternalRouter = Router()

briefingInternalRouter.post(
  '/briefing',
  wrap(async (req, res) => {
    const auth = req.headers.authorization ?? ''
    if (!config.syncSecret) throw new HttpError(503, 'SYNC_SECRET is not configured')
    const given = Buffer.from(auth.replace(/^Bearer\s+/i, ''))
    const expected = Buffer.from(config.syncSecret)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw forbidden()
    res.json(await publishBriefing('scheduled'))
  }),
)
