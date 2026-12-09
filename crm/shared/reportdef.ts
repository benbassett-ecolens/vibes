/** A custom report: which object, which rows, which columns, and optionally how to group them. Shared by server and client. */

export type ReportObject = 'deals' | 'contacts' | 'companies' | 'activities' | 'outcomes'

export type FieldType = 'text' | 'number' | 'money' | 'pct' | 'date' | 'datetime' | 'bool' | 'enum'

export type DateBucket = 'day' | 'week' | 'month' | 'quarter' | 'year'
export const DATE_BUCKETS: DateBucket[] = ['day', 'week', 'month', 'quarter', 'year']

export type FilterOp = 'eq' | 'neq' | 'contains' | 'not_contains' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'in' | 'is_null' | 'not_null' | 'last_days' | 'next_days'

export interface ReportFilter {
  field: string
  op: FilterOp
  value?: string | number | boolean | Array<string | number> | null
}

export interface ReportMeasure {
  fn: 'count' | 'sum' | 'avg' | 'min' | 'max'
  field?: string // required for everything but count
}

export interface ReportDefinition {
  object: ReportObject
  filters: ReportFilter[]
  columns: string[]
  group_by?: string | null
  /** Bucket when grouping by a date field. Default month. */
  group_bucket?: DateBucket | null
  measures?: ReportMeasure[]
  sort?: { field: string; dir: 'asc' | 'desc' } | null
  limit?: number
}

/** Field metadata the builder shows; the SQL stays on the server. */
export interface ReportFieldMeta {
  key: string
  label: string
  type: FieldType
  options?: string[] // enum values
  lookup?: 'users' | 'stages' | 'pipelines' | 'products' | 'business_units' // the client offers names from reference data
  groupable: boolean
  summable: boolean
}

export interface ReportObjectMeta {
  key: ReportObject
  label: string
  fields: ReportFieldMeta[]
  default_columns: string[]
  default_sort: { field: string; dir: 'asc' | 'desc' }
}

export interface ReportResult {
  object: ReportObject
  grouped: boolean
  columns: Array<{ key: string; label: string; type: FieldType }>
  rows: Array<Record<string, unknown>>
  total: number // rows matched before the limit (flat) or groups (grouped)
  truncated: boolean
}

export const OP_LABEL: Record<FilterOp, string> = {
  eq: 'is', neq: 'is not', contains: 'contains', not_contains: 'does not contain', gt: '>', gte: '≥', lt: '<', lte: '≤',
  between: 'between', in: 'is any of', is_null: 'is empty', not_null: 'is set', last_days: 'in the last N days', next_days: 'in the next N days',
}

export function opsFor(type: FieldType): FilterOp[] {
  switch (type) {
    case 'text': return ['contains', 'not_contains', 'eq', 'neq', 'is_null', 'not_null']
    case 'enum': return ['eq', 'neq', 'in', 'is_null', 'not_null']
    case 'bool': return ['eq']
    case 'date':
    case 'datetime': return ['between', 'last_days', 'next_days', 'gte', 'lte', 'is_null', 'not_null']
    default: return ['gt', 'gte', 'lt', 'lte', 'eq', 'between', 'is_null', 'not_null']
  }
}

export const MEASURE_LABEL: Record<ReportMeasure['fn'], string> = { count: 'Count', sum: 'Sum of', avg: 'Average of', min: 'Lowest', max: 'Highest' }

/** URL-safe encoding of a definition for links (tiles, "open in builder"). */
export function encodeDef(def: ReportDefinition): string {
  const json = JSON.stringify(def)
  const b64 = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, 'utf8').toString('base64')
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeDef(s: string): ReportDefinition | null {
  try {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
    const json = typeof atob === 'function' ? decodeURIComponent(escape(atob(b64))) : Buffer.from(b64, 'base64').toString('utf8')
    const d = JSON.parse(json) as ReportDefinition
    if (!d || typeof d.object !== 'string' || !Array.isArray(d.filters) || !Array.isArray(d.columns)) return null
    return d
  } catch {
    return null
  }
}

export interface SavedReport {
  id: string
  name: string
  definition: ReportDefinition
  created_by: string | null
  created_by_name: string | null
  created_at: string
  updated_at: string
}
