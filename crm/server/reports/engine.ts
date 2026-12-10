/**
 * Custom report engine. Every object exposes a catalog of fields with their SQL; a report picks
 * filters, columns and (optionally) a group-by with measures. The client never sends SQL: field
 * keys are looked up here and values are bound as parameters.
 */
import { query } from '../db.js'
import { badRequest } from '../http.js'
import { RETAINER_SQL, LINE_MONTHS_SQL } from '../routes/deals.js'
import type { DateBucket, FieldType, ReportDefinition, ReportFieldMeta, ReportFilter, ReportObject, ReportObjectMeta, ReportResult } from '../../shared/reportdef.js'
import { opsFor } from '../../shared/reportdef.js'

interface Field extends ReportFieldMeta {
  sql: string
}

interface ObjectDef {
  key: ReportObject
  label: string
  from: string
  base: string
  id: string // SQL for the row id (links)
  fields: Field[]
  default_columns: string[]
  default_sort: { field: string; dir: 'asc' | 'desc' }
}

const f = (key: string, label: string, type: FieldType, sql: string, extra: Partial<Field> = {}): Field => ({
  key,
  label,
  type,
  sql,
  groupable: extra.groupable ?? (type === 'text' || type === 'enum' || type === 'bool' || type === 'date' || type === 'datetime'),
  summable: extra.summable ?? (type === 'number' || type === 'money'),
  ...extra,
})

const CONTRACT_VALUE_SQL = `(SELECT COALESCE(SUM(CASE dp.pricing_type WHEN 'monthly' THEN dp.quantity * dp.unit_price * ${LINE_MONTHS_SQL}
  WHEN 'percent' THEN dp.quantity * dp.basis_amount * dp.unit_price / 100 ELSE dp.quantity * dp.unit_price END), 0) FROM deal_products dp WHERE dp.deal_id = d.id)`
const MRR_SQL = `(SELECT COALESCE(SUM(CASE WHEN dp.pricing_type = 'monthly' THEN dp.quantity * dp.unit_price ELSE 0 END), 0) FROM deal_products dp WHERE dp.deal_id = d.id)`
const CONTRACT_END_SQL = `(d.contract_start_date + (COALESCE(d.contract_months, 12) || ' months')::interval)::date`

const DEALS: ObjectDef = {
  key: 'deals',
  label: 'Deals',
  from: `deals d JOIN stages s ON s.id = d.stage_id JOIN pipelines p ON p.id = d.pipeline_id
    LEFT JOIN companies co ON co.id = d.company_id LEFT JOIN contacts ct ON ct.id = d.contact_id LEFT JOIN users o ON o.id = d.owner_id`,
  base: 'd.archived_at IS NULL',
  id: 'd.id',
  default_columns: ['title', 'company', 'stage', 'owner', 'amount', 'expected_close_date'],
  default_sort: { field: 'updated_at', dir: 'desc' },
  fields: [
    f('title', 'Deal', 'text', 'd.title', { groupable: false }),
    f('status', 'Status', 'enum', 's.kind', { options: ['open', 'won', 'lost'] }),
    f('stage', 'Stage', 'text', 's.name', { lookup: 'stages' }),
    f('forecast', 'Forecast category', 'enum', 's.forecast_category', { options: ['pipeline', 'best_case', 'commit', 'closed', 'omitted'] }),
    f('probability', 'Stage probability %', 'pct', 's.probability', { summable: false }),
    f('pipeline', 'Pipeline', 'text', 'p.name', { lookup: 'pipelines' }),
    f('owner', 'Owner', 'text', 'o.name', { lookup: 'users' }),
    f('company', 'Company', 'text', 'co.name', { groupable: true }),
    f('company_kind', 'Company type', 'enum', 'co.kind', { options: ['company', 'var', 'erp', 'isv'] }),
    f('ecosystems', 'Ecosystems', 'text', `array_to_string(co.ecosystems, ', ')`),
    f('partner_type', 'Partner type', 'text', 'co.partner_type'),
    f('contact', 'Main contact', 'text', `NULLIF(TRIM(CONCAT(ct.first_name, ' ', ct.last_name)), '')`, { groupable: false }),
    f('deal_type', 'Deal type', 'enum', 'd.deal_type', { options: ['new_business', 'renewal', 'upsell'] }),
    f('business_unit', 'Business unit', 'text', '(SELECT bu.name FROM business_units bu WHERE bu.key = d.business_unit)', { lookup: 'business_units' }),
    f('business_units', 'Product business units (from lines)', 'text', `(SELECT string_agg(DISTINCT bu.name, ', ') FROM deal_products dpb JOIN products pb ON pb.id = dpb.product_id JOIN business_units bu ON bu.key = pb.business_unit WHERE dpb.deal_id = d.id)`),
    f('lead_source', 'Lead source', 'text', 'd.lead_source'),
    f('products', 'Products', 'text', `(SELECT string_agg(pr.name, ', ' ORDER BY dp.position) FROM deal_products dp JOIN products pr ON pr.id = dp.product_id WHERE dp.deal_id = d.id)`, { lookup: 'products' }),
    f('amount', 'First-year value', 'money', 'd.amount'),
    f('weighted', 'Weighted value', 'money', 'ROUND(d.amount * s.probability / 100.0, 2)'),
    f('retainer', 'Retainer value (first year)', 'money', RETAINER_SQL),
    f('mrr', 'Monthly recurring', 'money', MRR_SQL),
    f('contract_value', 'Contract value (full term)', 'money', CONTRACT_VALUE_SQL),
    f('contract_months', 'Contract length (months)', 'number', 'd.contract_months'),
    f('contract_start_date', 'Contract start', 'date', 'd.contract_start_date'),
    f('contract_end_date', 'Contract end', 'date', `CASE WHEN d.contract_start_date IS NULL THEN NULL ELSE ${CONTRACT_END_SQL} END`),
    f('expected_close_date', 'Expected close', 'date', 'd.expected_close_date'),
    f('closed_at', 'Closed', 'datetime', 'd.closed_at'),
    f('created_at', 'Created', 'datetime', 'd.created_at'),
    f('updated_at', 'Updated', 'datetime', 'd.updated_at'),
    f('stage_entered_at', 'Entered stage', 'datetime', 'd.stage_entered_at'),
    f('last_activity_at', 'Last activity', 'datetime', 'd.last_activity_at'),
    f('days_in_stage', 'Days in stage', 'number', 'FLOOR(EXTRACT(EPOCH FROM (now() - d.stage_entered_at)) / 86400)::int', { summable: false }),
    f('age_days', 'Age (days since created)', 'number', 'FLOOR(EXTRACT(EPOCH FROM (now() - d.created_at)) / 86400)::int', { summable: false }),
    f('cycle_days', 'Sales cycle (days, create → close)', 'number', 'CASE WHEN d.closed_at IS NULL THEN NULL ELSE FLOOR(EXTRACT(EPOCH FROM (d.closed_at - d.created_at)) / 86400)::int END', { summable: false }),
    f('lost_reason', 'Lost reason', 'text', 'd.lost_reason'),
    f('next_activity_at', 'Next step due', 'datetime', '(SELECT MIN(a.due_at) FROM activities a WHERE a.deal_id = d.id AND a.completed_at IS NULL AND a.due_at IS NOT NULL)'),
    f('open_tasks', 'Open next steps', 'number', '(SELECT COUNT(*)::int FROM activities a WHERE a.deal_id = d.id AND a.completed_at IS NULL AND a.due_at IS NOT NULL)', { summable: false }),
    f('activities_30d', 'Activities in last 30 days', 'number', `(SELECT COUNT(*)::int FROM activities a WHERE a.deal_id = d.id AND a.created_at >= now() - interval '30 days')`, { summable: false }),
    f('renewal_of', 'Renewal of', 'text', '(SELECT r.title FROM deals r WHERE r.id = d.renewal_of_deal_id)', { groupable: false }),
    f('description', 'Notes', 'text', 'd.description', { groupable: false }),
  ],
}

const CONTACTS: ObjectDef = {
  key: 'contacts',
  label: 'Contacts',
  from: `contacts c LEFT JOIN companies co ON co.id = c.company_id LEFT JOIN users o ON o.id = c.owner_id LEFT JOIN contacts boss ON boss.id = c.reports_to_id`,
  base: 'c.archived_at IS NULL',
  id: 'c.id',
  default_columns: ['name', 'email', 'company', 'title', 'owner', 'last_activity_at'],
  default_sort: { field: 'name', dir: 'asc' },
  fields: [
    f('name', 'Name', 'text', `TRIM(CONCAT(c.first_name, ' ', c.last_name))`, { groupable: false }),
    f('email', 'Email', 'text', 'c.email', { groupable: false }),
    f('domain', 'Email domain', 'text', `lower(split_part(c.email, '@', 2))`),
    f('phone', 'Phone', 'text', 'c.phone', { groupable: false }),
    f('title', 'Job title', 'text', 'c.title'),
    f('department', 'Department', 'text', 'c.department'),
    f('influence', 'Buying role', 'enum', 'c.influence', { options: ['decision_maker', 'champion', 'influencer', 'blocker', 'user'] }),
    f('reports_to', 'Reports to', 'text', `NULLIF(TRIM(CONCAT(boss.first_name, ' ', boss.last_name)), '')`, { groupable: false }),
    f('company', 'Company', 'text', 'co.name'),
    f('company_kind', 'Company type', 'enum', 'co.kind', { options: ['company', 'var', 'erp', 'isv'] }),
    f('ecosystems', 'Company ecosystems', 'text', `array_to_string(co.ecosystems, ', ')`),
    f('owner', 'Owner', 'text', 'o.name', { lookup: 'users' }),
    f('open_deals', 'Open deals (as main contact)', 'number', `(SELECT COUNT(*)::int FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.contact_id = c.id AND d.archived_at IS NULL AND s.kind = 'open')`, { summable: false }),
    f('activities', 'Activities (all time)', 'number', '(SELECT COUNT(*)::int FROM activities a WHERE a.contact_id = c.id)', { summable: false }),
    f('last_activity_at', 'Last activity', 'datetime', '(SELECT MAX(a.created_at) FROM activities a WHERE a.contact_id = c.id)'),
    f('created_at', 'Created', 'datetime', 'c.created_at'),
    f('notes', 'Notes', 'text', 'c.notes', { groupable: false }),
  ],
}

const COMPANIES: ObjectDef = {
  key: 'companies',
  label: 'Companies',
  from: `companies co LEFT JOIN users o ON o.id = co.owner_id`,
  base: 'co.archived_at IS NULL',
  id: 'co.id',
  default_columns: ['name', 'kind', 'ecosystems', 'owner', 'open_deals', 'open_value', 'last_activity_at'],
  default_sort: { field: 'name', dir: 'asc' },
  fields: [
    f('name', 'Company', 'text', 'co.name', { groupable: false }),
    f('kind', 'Type', 'enum', 'co.kind', { options: ['company', 'var', 'erp', 'isv'] }),
    f('domain', 'Domain', 'text', 'co.domain', { groupable: false }),
    f('website', 'Website', 'text', 'co.website', { groupable: false }),
    f('industry', 'Industry', 'text', 'co.industry'),
    f('partner_type', 'Partner type', 'text', 'co.partner_type'),
    f('ecosystems', 'Ecosystems', 'text', `array_to_string(co.ecosystems, ', ')`),
    f('owner', 'Owner', 'text', 'o.name', { lookup: 'users' }),
    f('contacts', 'Contacts', 'number', '(SELECT COUNT(*)::int FROM contacts c WHERE c.company_id = co.id AND c.archived_at IS NULL)', { summable: false }),
    f('open_deals', 'Open deals', 'number', `(SELECT COUNT(*)::int FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND d.archived_at IS NULL AND s.kind = 'open')`),
    f('open_value', 'Open value', 'money', `(SELECT COALESCE(SUM(d.amount), 0) FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND d.archived_at IS NULL AND s.kind = 'open')`),
    f('won_deals', 'Won deals', 'number', `(SELECT COUNT(*)::int FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND d.archived_at IS NULL AND s.kind = 'won')`),
    f('won_value', 'Won value', 'money', `(SELECT COALESCE(SUM(d.amount), 0) FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND d.archived_at IS NULL AND s.kind = 'won')`),
    f('lost_deals', 'Lost deals', 'number', `(SELECT COUNT(*)::int FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND d.archived_at IS NULL AND s.kind = 'lost')`),
    f('last_activity_at', 'Last activity', 'datetime', '(SELECT MAX(a.created_at) FROM activities a WHERE a.company_id = co.id)'),
    f('last_won_at', 'Last won', 'datetime', `(SELECT MAX(d.closed_at) FROM deals d JOIN stages s ON s.id = d.stage_id WHERE d.company_id = co.id AND s.kind = 'won')`),
    f('created_at', 'Created', 'datetime', 'co.created_at'),
    f('notes', 'Notes', 'text', 'co.notes', { groupable: false }),
  ],
}

const ACTIVITIES: ObjectDef = {
  key: 'activities',
  label: 'Tasks & activity',
  from: `activities a LEFT JOIN users o ON o.id = a.owner_id LEFT JOIN users cb ON cb.id = a.created_by LEFT JOIN deals d ON d.id = a.deal_id
    LEFT JOIN companies co ON co.id = a.company_id LEFT JOIN contacts ct ON ct.id = a.contact_id`,
  base: 'TRUE',
  id: 'a.id',
  default_columns: ['type', 'subject', 'deal', 'owner', 'due_at', 'completed_at'],
  default_sort: { field: 'created_at', dir: 'desc' },
  fields: [
    f('type', 'Type', 'enum', 'a.type', { options: ['task', 'call', 'email', 'meeting', 'text', 'note'] }),
    f('subject', 'Subject', 'text', 'a.subject', { groupable: false }),
    f('source', 'Source', 'enum', 'a.source', { options: ['manual', 'gmail', 'gcal', 'slack'] }),
    f('state', 'State', 'enum', `CASE WHEN a.completed_at IS NOT NULL THEN 'done' WHEN a.due_at IS NULL THEN 'logged' WHEN a.due_at < now() THEN 'overdue' ELSE 'open' END`, { options: ['open', 'overdue', 'done', 'logged'] }),
    f('deal', 'Deal', 'text', 'd.title'),
    f('company', 'Company', 'text', 'co.name'),
    f('contact', 'Contact', 'text', `NULLIF(TRIM(CONCAT(ct.first_name, ' ', ct.last_name)), '')`),
    f('owner', 'Assigned to', 'text', 'o.name', { lookup: 'users' }),
    f('created_by', 'Logged by', 'text', 'cb.name', { lookup: 'users' }),
    f('due_at', 'Due / when', 'datetime', 'a.due_at'),
    f('completed_at', 'Completed', 'datetime', 'a.completed_at'),
    f('created_at', 'Logged', 'datetime', 'a.created_at'),
    f('days_overdue', 'Days overdue', 'number', 'CASE WHEN a.completed_at IS NULL AND a.due_at < now() THEN FLOOR(EXTRACT(EPOCH FROM (now() - a.due_at)) / 86400)::int ELSE NULL END', { summable: false }),
    f('body', 'Notes', 'text', 'a.body', { groupable: false }),
  ],
}

const OUTCOMES: ObjectDef = {
  key: 'outcomes',
  label: 'Outcomes',
  from: `outcomes oc JOIN companies cl ON cl.id = oc.client_company_id LEFT JOIN companies pc ON pc.id = oc.partner_company_id`,
  base: 'oc.archived_at IS NULL',
  id: 'oc.id',
  default_columns: ['client', 'customer', 'kind', 'status', 'period', 'total_fee'],
  default_sort: { field: 'period', dir: 'desc' },
  fields: [
    f('client', 'Client', 'text', 'cl.name'),
    f('customer', 'Customer', 'text', 'oc.customer_name', { groupable: true }),
    f('partner', 'Came through', 'text', 'COALESCE(pc.name, oc.partner_name)'),
    f('product', 'Product', 'text', 'oc.product'),
    f('kind', 'Kind', 'enum', `CASE WHEN oc.won_at IS NOT NULL THEN 'won' WHEN oc.lost_at IS NOT NULL THEN 'lost' ELSE 'sql' END`, { options: ['sql', 'won', 'lost'] }),
    f('status', 'Status', 'enum', 'oc.status', { options: ['submitted', 'accepted', 'adjusted', 'declined', 'invoiced', 'paid'] }),
    f('sql_at', 'SQL date', 'date', 'oc.sql_at'),
    f('won_at', 'Won date', 'date', 'oc.won_at'),
    f('lost_at', 'Lost date', 'date', 'oc.lost_at'),
    f('lcv_reported', 'LCV reported', 'money', 'oc.lcv_reported'),
    f('lcv_accepted', 'LCV accepted', 'money', 'oc.lcv_accepted'),
    f('sql_fee', 'SQL fee', 'money', 'oc.sql_fee'),
    f('win_fee', 'Win fee', 'money', 'oc.win_fee'),
    f('total_fee', 'Total fee', 'money', 'oc.sql_fee + oc.win_fee'),
    f('period', 'Billing month', 'date', 'oc.period'),
    f('invoice_ref', 'Invoice', 'text', 'oc.invoice_ref', { groupable: false }),
    f('decided_by', 'Decided by', 'text', 'oc.decided_by'),
    f('decided_at', 'Decided', 'date', 'oc.decided_at'),
    f('created_at', 'Logged', 'datetime', 'oc.created_at'),
    f('notes', 'Notes', 'text', 'oc.notes', { groupable: false }),
  ],
}

export const OBJECTS: Record<ReportObject, ObjectDef> = { deals: DEALS, contacts: CONTACTS, companies: COMPANIES, activities: ACTIVITIES, outcomes: OUTCOMES }

export function catalog(): ReportObjectMeta[] {
  return Object.values(OBJECTS).map((o) => ({
    key: o.key,
    label: o.label,
    fields: o.fields.map(({ sql: _sql, ...meta }) => meta),
    default_columns: o.default_columns,
    default_sort: o.default_sort,
  }))
}

// ---------- SQL building ----------

const MAX_ROWS = 2000
const BUCKETS: DateBucket[] = ['day', 'week', 'month', 'quarter', 'year']

function fieldOf(obj: ObjectDef, key: string): Field {
  const fld = obj.fields.find((x) => x.key === key)
  if (!fld) throw badRequest(`Unknown field "${key}" for ${obj.label}`)
  return fld
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function scalar(fld: Field, v: unknown): string | number | boolean {
  if (fld.type === 'number' || fld.type === 'money' || fld.type === 'pct') {
    const n = Number(v)
    if (!Number.isFinite(n)) throw badRequest(`"${fld.label}" needs a number`)
    return n
  }
  if (fld.type === 'date' || fld.type === 'datetime') {
    if (typeof v !== 'string' || !ISO_DATE.test(v)) throw badRequest(`"${fld.label}" needs a date (YYYY-MM-DD)`)
    return v
  }
  if (fld.type === 'bool') return v === true || v === 'true'
  if (typeof v !== 'string' || v.length > 500) throw badRequest(`"${fld.label}" needs text`)
  return v
}

/** Append one filter to `where`, binding its values into `params`. */
function compileFilter(obj: ObjectDef, flt: ReportFilter, params: unknown[], where: string[]): void {
  const fld = fieldOf(obj, flt.field)
  if (!opsFor(fld.type).includes(flt.op)) throw badRequest(`"${fld.label}" cannot use "${flt.op}"`)
  const bind = (v: unknown) => {
    params.push(v)
    return `$${params.length}`
  }
  const col = fld.sql
  const isDate = fld.type === 'date' || fld.type === 'datetime'
  const dayStart = (p: string) => `${p}::date`
  const dayEnd = (p: string) => `(${p}::date + interval '1 day')`
  switch (flt.op) {
    case 'is_null':
      where.push(fld.type === 'text' ? `NULLIF(${col}, '') IS NULL` : `${col} IS NULL`)
      return
    case 'not_null':
      where.push(fld.type === 'text' ? `NULLIF(${col}, '') IS NOT NULL` : `${col} IS NOT NULL`)
      return
    case 'contains':
    case 'not_contains': {
      const p = bind(`%${scalar(fld, flt.value)}%`)
      where.push(`${flt.op === 'contains' ? '' : 'NOT '}COALESCE(${col}, '') ILIKE ${p}`)
      return
    }
    case 'eq':
    case 'neq': {
      if (isDate) {
        const p = bind(scalar(fld, flt.value))
        where.push(`${flt.op === 'neq' ? 'NOT ' : ''}(${col} >= ${dayStart(p)} AND ${col} < ${dayEnd(p)})`)
        return
      }
      const p = bind(scalar(fld, flt.value))
      if (fld.type === 'text' || fld.type === 'enum') where.push(flt.op === 'eq' ? `lower(${col}) = lower(${p})` : `(${col} IS NULL OR lower(${col}) <> lower(${p}))`)
      else where.push(flt.op === 'eq' ? `${col} = ${p}` : `(${col} IS NULL OR ${col} <> ${p})`)
      return
    }
    case 'in': {
      const vals = Array.isArray(flt.value) ? flt.value : typeof flt.value === 'string' ? flt.value.split(',').map((x) => x.trim()).filter(Boolean) : []
      if (!vals.length) throw badRequest(`"${fld.label}" needs at least one value`)
      const p = bind(vals.map((v) => String(scalar(fld, v)).toLowerCase()))
      where.push(`lower(${col}) = ANY(${p}::text[])`)
      return
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const p = bind(scalar(fld, flt.value))
      if (isDate) {
        // Whole days: ">= 2026-01-01" means from midnight; "<= 2026-01-31" means through end of day.
        if (flt.op === 'gte') where.push(`${col} >= ${dayStart(p)}`)
        else if (flt.op === 'gt') where.push(`${col} >= ${dayEnd(p)}`)
        else if (flt.op === 'lte') where.push(`${col} < ${dayEnd(p)}`)
        else where.push(`${col} < ${dayStart(p)}`)
        return
      }
      const sym = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[flt.op]
      where.push(`${col} ${sym} ${p}`)
      return
    }
    case 'between': {
      const pair = Array.isArray(flt.value) ? flt.value : []
      if (pair.length !== 2) throw badRequest(`"${fld.label}" between needs two values`)
      const a = bind(scalar(fld, pair[0]))
      const b = bind(scalar(fld, pair[1]))
      if (isDate) where.push(`${col} >= ${dayStart(a)} AND ${col} < ${dayEnd(b)}`)
      else where.push(`${col} BETWEEN ${a} AND ${b}`)
      return
    }
    case 'last_days': {
      const n = Math.max(0, Math.min(3650, Math.floor(Number(flt.value))))
      if (!Number.isFinite(n)) throw badRequest(`"${fld.label}" needs a number of days`)
      const p = bind(n)
      where.push(`${col} >= now() - (${p} || ' days')::interval AND ${col} <= now()`)
      return
    }
    case 'next_days': {
      const n = Math.max(0, Math.min(3650, Math.floor(Number(flt.value))))
      if (!Number.isFinite(n)) throw badRequest(`"${fld.label}" needs a number of days`)
      const p = bind(n)
      where.push(`${col} >= now() AND ${col} < now() + (${p} || ' days')::interval`)
      return
    }
  }
}

export function validateDefinition(def: ReportDefinition): ObjectDef {
  const obj = OBJECTS[def.object]
  if (!obj) throw badRequest('Unknown report object')
  if (!Array.isArray(def.filters) || def.filters.length > 30) throw badRequest('Too many filters')
  if (!Array.isArray(def.columns) || def.columns.length > 40) throw badRequest('Too many columns')
  for (const c of def.columns) fieldOf(obj, c)
  if (def.group_by) {
    const g = fieldOf(obj, def.group_by)
    if (!g.groupable) throw badRequest(`Cannot group by "${g.label}"`)
    for (const m of def.measures ?? []) {
      if (m.fn !== 'count') {
        if (!m.field) throw badRequest('Measure needs a field')
        const mf = fieldOf(obj, m.field)
        if (!(mf.type === 'number' || mf.type === 'money' || mf.type === 'pct')) throw badRequest(`Cannot ${m.fn} "${mf.label}"`)
      }
    }
  }
  if (def.sort) fieldOf(obj, def.sort.field)
  return obj
}

export async function runReport(def: ReportDefinition): Promise<ReportResult> {
  const obj = validateDefinition(def)
  const params: unknown[] = []
  const where: string[] = [obj.base]
  for (const flt of def.filters) compileFilter(obj, flt, params, where)
  const whereSql = where.join(' AND ')
  const limit = Math.max(1, Math.min(MAX_ROWS, def.limit ?? MAX_ROWS))

  if (def.group_by) {
    const g = fieldOf(obj, def.group_by)
    const measures = def.measures?.length ? def.measures : [{ fn: 'count' as const }]
    const isDate = g.type === 'date' || g.type === 'datetime'
    const bucket = isDate ? (def.group_bucket && BUCKETS.includes(def.group_bucket) ? def.group_bucket : 'month') : null
    // Date groups are the first day of the bucket; ordered oldest → newest.
    const groupSql = bucket ? `date_trunc('${bucket}', ${g.sql})::date` : g.sql
    const selects = [`${groupSql} AS "group"`]
    const columns: ReportResult['columns'] = [{ key: 'group', label: bucket ? `${g.label} (${bucket})` : g.label, type: bucket ? 'date' : g.type }]
    measures.forEach((m, i) => {
      const key = `m${i}`
      if (m.fn === 'count') {
        selects.push(`COUNT(*)::int AS "${key}"`)
        columns.push({ key, label: 'Count', type: 'number' })
      } else {
        const mf = fieldOf(obj, m.field!)
        const fn = m.fn.toUpperCase()
        selects.push(`ROUND(${fn}(${mf.sql})::numeric, 2) AS "${key}"`)
        columns.push({ key, label: `${m.fn === 'sum' ? 'Total' : m.fn === 'avg' ? 'Average' : m.fn === 'min' ? 'Lowest' : 'Highest'} ${mf.label.toLowerCase()}`, type: mf.type })
      }
    })
    const order = def.sort && def.sort.field === 'group' ? `1 ${def.sort.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST` : bucket ? `1 ASC NULLS LAST` : `2 DESC NULLS LAST, 1 ASC`
    const rows = await query<Record<string, unknown>>(`SELECT ${selects.join(', ')} FROM ${obj.from} WHERE ${whereSql} GROUP BY 1 ORDER BY ${order} LIMIT ${limit}`, params)
    return { object: obj.key, grouped: true, columns, rows, total: rows.length, truncated: rows.length >= limit }
  }

  const cols = def.columns.length ? def.columns : obj.default_columns
  const selects = [`${obj.id} AS "id"`, ...cols.map((c) => `${fieldOf(obj, c).sql} AS "${c}"`)]
  const sort = def.sort ?? obj.default_sort
  const sortField = fieldOf(obj, sort.field)
  const countRow = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${obj.from} WHERE ${whereSql}`, params)
  const rows = await query<Record<string, unknown>>(
    `SELECT ${selects.join(', ')} FROM ${obj.from} WHERE ${whereSql} ORDER BY ${sortField.sql} ${sort.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, ${obj.id} LIMIT ${limit}`,
    params,
  )
  const columns = cols.map((c) => {
    const fld = fieldOf(obj, c)
    return { key: c, label: fld.label, type: fld.type }
  })
  const total = countRow[0]?.n ?? rows.length
  return { object: obj.key, grouped: false, columns, rows, total, truncated: total > rows.length }
}
