/**
 * Daily Briefing Data: the CRM pushes a snapshot of what a daily briefing needs into one Google
 * Sheet (Ecolens Shared › Ecolens CRM › "Daily Briefing Data"), overwriting it each run. The
 * consumer reads the sheet through its own Google access, so no CRM key leaves this service.
 *
 * Auth is the Cloud Run service account (Application Default Credentials); the spreadsheet is
 * shared with that account as an editor. Nothing here uses a user's Google connection.
 */
import { GoogleAuth } from 'google-auth-library'
import { config } from '../config.js'
import { one, query } from '../db.js'
import { runReport } from '../reports/engine.js'
import { computeSummary, readFilters } from '../routes/reports.js'
import { FLAG_SQL } from '../routes/deals.js'
import type { ReportDefinition } from '../../shared/reportdef.js'

export interface Tab {
  title: string
  rows: Array<Array<string | number | null>>
}

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'

/** Minimal Sheets client; `request` is injectable so tests can capture the calls. */
export interface SheetsRequest {
  <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T>
}

export function sheetsRequest(): SheetsRequest {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/spreadsheets'] })
  let client: Awaited<ReturnType<GoogleAuth['getClient']>> | null = null
  return async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> => {
    client ??= await auth.getClient()
    const res = await client.request<T>({ method, url, data: body })
    return res.data
  }
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}
function daysFromNow(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return isoDate(d)
}

/** Flatten a report into a tab: header row from column labels, one row per result row, plus a CRM link column. */
async function reportTab(title: string, def: ReportDefinition, linkPath: string | null): Promise<Tab> {
  const r = await runReport({ ...def, limit: 2000 })
  const header = r.columns.map((c) => c.label)
  if (linkPath) header.push('CRM link')
  const rows = r.rows.map((row) => {
    const cells = r.columns.map((c) => cell(row[c.key]))
    if (linkPath) cells.push(`${config.appBaseUrl}${linkPath}/${String(row.id)}`)
    return cells
  })
  return { title, rows: [header, ...rows] }
}

function cell(v: unknown): string | number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number' || typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (v instanceof Date) return v.toISOString()
  return JSON.stringify(v)
}

/** Everything the briefing gets. Exported so a test can check the shape without Google. */
export async function buildTabs(now = new Date()): Promise<Tab[]> {
  const today = isoDate(now)
  const dealCols = ['title', 'company', 'stage', 'status', 'owner', 'amount', 'mrr', 'contract_value', 'expected_close_date', 'next_activity_at', 'days_in_stage', 'last_activity_at', 'products', 'business_unit', 'business_units', 'deal_type', 'lead_source', 'ecosystems']
  const open = await reportTab('Open deals', { object: 'deals', filters: [{ field: 'status', op: 'eq', value: 'open' }], columns: dealCols, sort: { field: 'amount', dir: 'desc' } }, '/deals')
  // Attention flags for open deals, in one pass so the briefing can call out what needs a nudge.
  const flagRows = await query<{ id: string; flags: string[] }>(
    `SELECT d.id, ARRAY_REMOVE(ARRAY[${Object.entries(FLAG_SQL).map(([k, sql]) => `CASE WHEN ${sql} THEN '${k}' END`).join(', ')}], NULL) AS flags
     FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.archived_at IS NULL AND s.kind = 'open'`,
  )
  const flagsById = new Map(flagRows.map((r) => [r.id, r.flags.join(', ')]))
  open.rows[0].splice(open.rows[0].length - 1, 0, 'Flags')
  for (const row of open.rows.slice(1)) {
    const link = String(row[row.length - 1])
    row.splice(row.length - 1, 0, flagsById.get(link.slice(link.lastIndexOf('/') + 1)) ?? '')
  }
  const closed = await reportTab('Closed last 30 days', { object: 'deals', filters: [{ field: 'status', op: 'in', value: ['won', 'lost'] }, { field: 'closed_at', op: 'last_days', value: 30 }], columns: ['title', 'company', 'status', 'owner', 'amount', 'contract_value', 'closed_at', 'lost_reason', 'products', 'business_unit'], sort: { field: 'closed_at', dir: 'desc' } }, '/deals')
  const steps = await reportTab('Next steps', { object: 'activities', filters: [{ field: 'completed_at', op: 'is_null' }, { field: 'due_at', op: 'not_null' }, { field: 'due_at', op: 'lte', value: daysFromNow(14) }], columns: ['state', 'due_at', 'type', 'subject', 'deal', 'company', 'contact', 'owner', 'days_overdue'], sort: { field: 'due_at', dir: 'asc' } }, null)
  const ending = await reportTab('Contracts ending 90 days', { object: 'deals', filters: [{ field: 'status', op: 'eq', value: 'won' }, { field: 'contract_end_date', op: 'between', value: [today, daysFromNow(90)] }], columns: ['title', 'company', 'owner', 'mrr', 'contract_value', 'contract_start_date', 'contract_months', 'contract_end_date', 'renewal_of'], sort: { field: 'contract_end_date', dir: 'asc' } }, '/deals')
  const stale = await reportTab('Needs attention', { object: 'deals', filters: [{ field: 'status', op: 'eq', value: 'open' }, { field: 'open_tasks', op: 'eq', value: 0 }], columns: ['title', 'company', 'stage', 'owner', 'amount', 'days_in_stage', 'last_activity_at', 'expected_close_date'], sort: { field: 'amount', dir: 'desc' } }, '/deals')
  stale.rows[0][0] = 'Deal (open, no next step)'

  const s = await computeSummary(readFilters({ from: daysFromNow(-30), to: today }, now), true)
  const summary: Tab = {
    title: 'Summary',
    rows: [
      ['Metric', 'Value', 'Note'],
      ['Published at', now.toISOString(), 'UTC; the whole workbook is rewritten on each publish'],
      ['CRM', config.appBaseUrl, ''],
      ['Open deals', s.open_deals, 'count'],
      ['Open pipeline', s.open_value, 'first-year value, USD'],
      ['Weighted pipeline', s.weighted_value, 'by stage probability'],
      ['Won last 30 days', s.won_value, `${s.won_deals} deals`],
      ['Lost last 30 days', s.lost_value, `${s.lost_deals} deals`],
      ['Win rate last 30 days', s.win_rate === null ? null : Math.round(s.win_rate * 100), 'percent of closed deals'],
      ['Monthly recurring', s.recurring.mrr, 'from running contracts'],
      ['Recurring in pipeline', s.recurring.pipeline_mrr, 'per month on open deals'],
      ['Contracts ending within 90 days', s.recurring.ending_90.deal_count, `${s.recurring.ending_90.mrr} per month`],
      ['Tabs', 'Open deals · Needs attention · Next steps · Closed last 30 days · Contracts ending 90 days', 'each row of a deal tab ends with its CRM link'],
    ],
  }
  return [summary, open, stale, steps, closed, ending]
}

interface SheetMeta { sheets: Array<{ properties: { sheetId: number; title: string } }> }

/** Overwrite the workbook: make the tabs match, clear them, write the rows, freeze the header. */
export async function writeTabs(spreadsheetId: string, tabs: Tab[], request: SheetsRequest): Promise<number> {
  const meta = await request<SheetMeta>('GET', `${SHEETS}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`)
  const existing = new Map(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]))
  const requests: unknown[] = []
  tabs.forEach((t, i) => {
    if (!existing.has(t.title)) requests.push({ addSheet: { properties: { title: t.title, index: i } } })
  })
  // Drop tabs we no longer publish (a brand-new workbook has "Sheet1"), but never the last remaining sheet.
  const wanted = new Set(tabs.map((t) => t.title))
  for (const [title, sheetId] of existing) if (!wanted.has(title) && existing.size + tabs.length > 1) requests.push({ deleteSheet: { sheetId } })
  if (requests.length) await request('POST', `${SHEETS}/${spreadsheetId}:batchUpdate`, { requests })

  await request('POST', `${SHEETS}/${spreadsheetId}/values:batchClear`, { ranges: tabs.map((t) => `'${t.title.replace(/'/g, "''")}'`) })
  await request('POST', `${SHEETS}/${spreadsheetId}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: tabs.map((t) => ({ range: `'${t.title.replace(/'/g, "''")}'!A1`, values: t.rows })),
  })
  // Freeze and bold the header rows; reorder tabs to match.
  const after = await request<SheetMeta>('GET', `${SHEETS}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`)
  const ids = new Map(after.sheets.map((s) => [s.properties.title, s.properties.sheetId]))
  const fmt = tabs.flatMap((t, i) => {
    const sheetId = ids.get(t.title)
    if (sheetId === undefined) return []
    return [
      { updateSheetProperties: { properties: { sheetId, index: i, gridProperties: { frozenRowCount: 1 } }, fields: 'index,gridProperties.frozenRowCount' } },
      { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
    ]
  })
  if (fmt.length) await request('POST', `${SHEETS}/${spreadsheetId}:batchUpdate`, { requests: fmt })
  return tabs.reduce((n, t) => n + t.rows.length - 1, 0)
}

export interface PublishResult { id: number; rows: number; tabs: string[]; spreadsheet_url: string }

export function briefingSheetUrl(): string | null {
  return config.briefingSheetId ? `https://docs.google.com/spreadsheets/d/${config.briefingSheetId}/edit` : null
}

/** One publish, recorded in briefing_publishes. Throws after recording the failure. */
export async function publishBriefing(trigger: 'scheduled' | 'manual', request: SheetsRequest = sheetsRequest()): Promise<PublishResult> {
  if (!config.briefingSheetId) throw new Error('BRIEFING_SHEET_ID is not configured')
  const run = (await one<{ id: number }>('INSERT INTO briefing_publishes (trigger) VALUES ($1) RETURNING id', [trigger]))!
  try {
    const tabs = await buildTabs()
    const rows = await writeTabs(config.briefingSheetId, tabs, request)
    await query(`UPDATE briefing_publishes SET finished_at = now(), status = 'ok', rows = $2 WHERE id = $1`, [run.id, rows])
    return { id: run.id, rows, tabs: tabs.map((t) => t.title), spreadsheet_url: briefingSheetUrl()! }
  } catch (e) {
    const msg = (e as Error).message ?? String(e)
    await query(`UPDATE briefing_publishes SET finished_at = now(), status = 'error', error = $2 WHERE id = $1`, [run.id, msg.slice(0, 2000)])
    throw e
  }
}
