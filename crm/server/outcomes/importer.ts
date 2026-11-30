/**
 * One-time import of the "<Client> - Outcome Tracking" workbooks: one tab per month, a header row
 * that drifts between months, blank spacer rows and a totals row. Produces outcome rows for review.
 */
import * as XLSX from 'xlsx'

export interface ImportedOutcome {
  sheet: string
  line: number
  partner_name: string | null
  customer_name: string
  product: string | null
  sql_at: string | null
  won_at: string | null
  lost_at: string | null
  lcv_reported: number | null
  sql_fee: number | null // as invoiced in the sheet, kept as a manual fee
  win_fee: number | null
  notes: string | null
  status: 'submitted' | 'accepted' | 'declined'
}

const H: Record<string, string[]> = {
  date: ['date'],
  partner: ['partner name', 'partner'],
  customer: ['name of customer', 'customer', 'customer name', 'account'],
  product: ['product/solution', 'product', 'solution'],
  sql: ['sql'],
  sql_date: ['sql date'],
  outcome: ['opty win/close', 'win/close', 'outcome', 'opty'],
  outcome_date: ['win date', 'close date', 'outcome date'],
  lcv: ['$lcv', '$ lcv', 'lcv', 'contract value', 'acv'],
  sql_invoiced: ['sql invoiced amount', 'sql invoiced', 'sql fee'],
  acv_invoiced: ['acv invoiced amount', 'invoiced amount', 'acv invoiced', 'win fee', 'fee'],
  notes: ['notes', 'note', 'comments'],
}
const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

function money(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const m = String(v).replace(/[^0-9.\-]/g, '')
  return m && /\d/.test(m) ? Number(m) : null
}
function date(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v)
    return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : null
  }
  const m = String(v).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
}
const yes = (v: unknown) => /^(y|yes|true|x)/i.test(String(v ?? '').trim())

/** A header row has "date" plus either "customer" or "partner". Columns are found by alias; a second "date" column after SQL belongs to it, a third to the outcome. */
function mapHeader(row: unknown[]): Record<string, number> | null {
  const cells = row.map(norm)
  const idx: Record<string, number> = {}
  const dates: number[] = []
  cells.forEach((c, i) => {
    if (!c) return
    if (c === 'date') { dates.push(i); return }
    for (const [key, aliases] of Object.entries(H)) if (aliases.includes(c) && idx[key] === undefined) idx[key] = i
  })
  if (!dates.length || (idx.customer === undefined && idx.partner === undefined)) return null
  idx.date = dates[0]
  if (dates[1] !== undefined) idx.sql_date = dates[1]
  if (dates[2] !== undefined) idx.outcome_date = dates[2]
  return idx
}

export function parseOutcomeWorkbook(buf: Buffer): { rows: ImportedOutcome[]; sheets: string[]; skipped: number } {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true })
  const rows: ImportedOutcome[] = []
  let skipped = 0
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' })
    let idx: Record<string, number> | null = null
    grid.forEach((row, i) => {
      const h = mapHeader(row)
      if (h) { idx = h; return }
      if (!idx) return
      const get = (k: string) => (idx![k] === undefined ? '' : row[idx![k]])
      const customer = String(get('customer') ?? '').trim()
      const partner = String(get('partner') ?? '').trim()
      if (!customer && !partner) return // spacer or totals row
      if (!customer) { skipped++; return }
      const outcome = norm(get('outcome'))
      const rowDate = date(get('date'))
      const sqlFlag = yes(get('sql')) || !!date(get('sql'))
      const sqlDate = date(get('sql_date')) ?? (sqlFlag ? rowDate : null)
      const won = /win|won|closed won|^yes$/.test(outcome) && !/lost/.test(outcome)
      const lost = /lost/.test(outcome)
      const outcomeDate = date(get('outcome_date')) ?? (won || lost ? rowDate : null)
      const notes = String(get('notes') ?? '').trim() || null
      const declined = /declin|denied/i.test(notes ?? '')
      rows.push({
        sheet: name,
        line: i + 1,
        partner_name: partner || null,
        customer_name: customer,
        product: String(get('product') ?? '').trim() || null,
        sql_at: sqlFlag || sqlDate ? sqlDate ?? rowDate : null,
        won_at: won ? outcomeDate : null,
        lost_at: lost ? outcomeDate : null,
        lcv_reported: money(get('lcv')),
        sql_fee: money(get('sql_invoiced')),
        win_fee: money(get('acv_invoiced')),
        notes,
        status: declined ? 'declined' : (money(get('sql_invoiced')) ?? 0) > 0 || (money(get('acv_invoiced')) ?? 0) > 0 ? 'accepted' : 'submitted',
      })
    })
  }
  return { rows, sheets: wb.SheetNames, skipped }
}
