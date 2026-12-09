import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { fmtDate, fmtDateTime, money } from '../format'
import { useQuery } from '../hooks'
import { useRefData } from '../refdata'
import { useToast } from '../components/ui'
import type { Product } from '../../shared/types'
import { DATE_BUCKETS, MEASURE_LABEL, OP_LABEL, decodeDef, encodeDef, opsFor, type DateBucket, type FieldType, type FilterOp, type ReportDefinition, type ReportFieldMeta, type ReportFilter, type ReportMeasure, type ReportObject, type ReportObjectMeta, type ReportResult, type SavedReport } from '../../shared/reportdef'
import { downloadCsv } from './Reports'

const DETAIL_PATH: Partial<Record<ReportObject, string>> = { deals: '/deals', contacts: '/contacts', companies: '/companies' }

function formatBucket(iso: string, bucket: DateBucket): string {
  const d = new Date(iso + 'T00:00:00')
  switch (bucket) {
    case 'day': return fmtDate(iso)
    case 'week': return `Week of ${fmtDate(iso)}`
    case 'month': return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    case 'quarter': return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`
    case 'year': return String(d.getFullYear())
  }
}

function formatCell(v: unknown, type: FieldType): string {
  if (v === null || v === undefined || v === '') return '—'
  switch (type) {
    case 'money': return money(Number(v))
    case 'pct': return `${Math.round(Number(v) * 10) / 10}%`
    case 'number': return Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })
    case 'date': return fmtDate(String(v))
    case 'datetime': return fmtDateTime(String(v))
    case 'bool': return v ? 'Yes' : 'No'
    default: return String(v)
  }
}

const NUMERIC: FieldType[] = ['number', 'money', 'pct']
const DATEY: FieldType[] = ['date', 'datetime']

export function ReportBuilderPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const { users, pipelines, businessUnits } = useRefData()
  const meta = useQuery(() => api.get<{ objects: ReportObjectMeta[] }>('/api/reports/meta'), [])
  const products = useQuery(() => api.get<{ items: Product[] }>('/api/products?all=true'), [])
  const savedId = params.get('id')
  const [def, setDef] = useState<ReportDefinition | null>(null)
  const [name, setName] = useState('')
  const [saved, setSaved] = useState<SavedReport | null>(null)
  const [result, setResult] = useState<ReportResult | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showBuilder, setShowBuilder] = useState(true)

  const objects = meta.data?.objects ?? []
  const obj = useMemo(() => objects.find((o) => o.key === def?.object) ?? null, [objects, def?.object])
  const fieldByKey = useMemo(() => new Map((obj?.fields ?? []).map((f) => [f.key, f])), [obj])

  // Load the definition from ?id= (saved) or ?def= (encoded, from a tile) or start blank once the catalog is in.
  useEffect(() => {
    if (!objects.length || def) return
    const encoded = params.get('def')
    if (savedId) {
      api.get<SavedReport>(`/api/reports/saved/${savedId}`).then((r) => { setSaved(r); setName(r.name); setDef(r.definition); setShowBuilder(false) }).catch((e) => setError(String(e.message ?? e)))
      return
    }
    const fromUrl = encoded ? decodeDef(encoded) : null
    if (fromUrl) {
      setDef(fromUrl)
      setShowBuilder(false)
      return
    }
    const first = objects[0]
    setDef({ object: first.key, filters: [], columns: first.default_columns, sort: first.default_sort })
  }, [objects, def, params, savedId])

  // Run whenever a definition arrives from a link (tile or saved report).
  const [autoRan, setAutoRan] = useState(false)
  useEffect(() => {
    if (def && !autoRan && (savedId || params.get('def'))) {
      setAutoRan(true)
      void run(def)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, autoRan])

  async function run(d: ReportDefinition = def!) {
    setRunning(true)
    setError(null)
    try {
      setResult(await api.post<ReportResult>('/api/reports/query', d))
    } catch (e) {
      setError(String((e as Error).message ?? e))
    } finally {
      setRunning(false)
    }
  }

  async function save(asNew = false) {
    if (!def) return
    const n = name.trim()
    if (!n) {
      toast('Give the report a name first', 'error')
      return
    }
    try {
      const body = { name: n, definition: def }
      const r = saved && !asNew ? await api.put<SavedReport>(`/api/reports/saved/${saved.id}`, body) : await api.post<SavedReport>('/api/reports/saved', body)
      setSaved(r)
      toast(saved && !asNew ? 'Report updated' : 'Report saved')
      if (!saved || asNew) navigate(`/reports/build?id=${r.id}`, { replace: true })
    } catch (e) {
      toast(String((e as Error).message ?? e), 'error')
    }
  }

  async function remove() {
    if (!saved || !confirm(`Delete the report “${saved.name}”?`)) return
    await api.delete(`/api/reports/saved/${saved.id}`)
    toast('Report deleted')
    navigate('/reports')
  }

  const update = (patch: Partial<ReportDefinition>) => setDef((d) => (d ? { ...d, ...patch } : d))
  const setObject = (key: ReportObject) => {
    const o = objects.find((x) => x.key === key)
    if (!o) return
    setDef({ object: key, filters: [], columns: o.default_columns, sort: o.default_sort })
    setResult(null)
  }
  const setFilter = (i: number, patch: Partial<ReportFilter>) => update({ filters: def!.filters.map((f, j) => (j === i ? { ...f, ...patch } : f)) })
  const addFilter = () => {
    const f = obj?.fields[0]
    if (!f) return
    update({ filters: [...def!.filters, { field: f.key, op: opsFor(f.type)[0], value: '' }] })
  }
  const removeFilter = (i: number) => update({ filters: def!.filters.filter((_, j) => j !== i) })
  const toggleColumn = (key: string) => update({ columns: def!.columns.includes(key) ? def!.columns.filter((c) => c !== key) : [...def!.columns, key] })
  const measures = def?.measures?.length ? def.measures : [{ fn: 'count' } as ReportMeasure]
  const setMeasure = (i: number, patch: Partial<ReportMeasure>) => update({ measures: measures.map((m, j) => (j === i ? { ...m, ...patch } : m)) })

  /** Names the user can pick from for a lookup field (free text still allowed). */
  const lookupValues = (f: ReportFieldMeta): string[] => {
    switch (f.lookup) {
      case 'users': return users.map((u) => u.name)
      case 'pipelines': return pipelines.map((p) => p.name)
      case 'stages': return Array.from(new Set(pipelines.flatMap((p) => p.stages.map((s) => s.name))))
      case 'products': return (products.data?.items ?? []).map((p) => p.name)
      case 'business_units': return businessUnits.map((b) => b.name)
      default: return []
    }
  }

  const shareUrl = def ? `${location.origin}/reports/build?def=${encodeDef(def)}` : ''
  const exportRows = () => {
    if (!result) return
    downloadCsv(`${(name || obj?.label || 'report').replace(/[^\w-]+/g, '_')}.csv`, result.rows.map((r) => Object.fromEntries(result.columns.map((c) => [c.label, r[c.key] ?? '']))))
  }

  if (meta.error) return <div className="content"><div className="error-box">{meta.error}</div></div>
  if (!def || !obj) return <div className="content muted">Loading…</div>

  return (
    <>
      <div className="topbar">
        <h1><Link to="/reports" className="muted">Reports</Link> › {saved ? saved.name : 'New report'}</h1>
        <span className="right row">
          <button className="btn sm ghost" onClick={() => setShowBuilder((v) => !v)}>{showBuilder ? 'Hide builder' : 'Edit report'}</button>
          <button className="btn sm" disabled={!result?.rows.length} onClick={exportRows}>⤓ CSV</button>
          <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(shareUrl); toast('Link copied') }} title="A link that opens this exact report">Copy link</button>
          <button className="btn primary sm" disabled={running} onClick={() => run()}>{running ? 'Running…' : 'Run'}</button>
        </span>
      </div>
      <div className="content">
        {showBuilder && (
          <div className="card pad report-builder" style={{ marginBottom: 16 }}>
            <div className="row wrap" style={{ marginBottom: 12 }}>
              <div className="field"><label>Object</label>
                <select className="select" value={def.object} onChange={(e) => setObject(e.target.value as ReportObject)}>
                  {objects.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                </select>
              </div>
              <div className="field" style={{ flex: 1, minWidth: 220 }}><label>Report name</label>
                <input className="input" value={name} placeholder="e.g. Open ERP deals by owner" onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="row" style={{ alignSelf: 'flex-end' }}>
                <button className="btn sm" onClick={() => save(false)}>{saved ? 'Save changes' : 'Save'}</button>
                {saved && <button className="btn sm ghost" onClick={() => save(true)}>Save as new</button>}
                {saved && <button className="btn sm ghost danger" onClick={remove}>Delete</button>}
              </div>
            </div>

            <div className="rb-section">
              <div className="rb-h">Filters <span className="muted small">all must match</span></div>
              {def.filters.map((flt, i) => {
                const f = fieldByKey.get(flt.field) ?? obj.fields[0]
                const ops = opsFor(f.type)
                const op = ops.includes(flt.op) ? flt.op : ops[0]
                const noValue = op === 'is_null' || op === 'not_null'
                const isDays = op === 'last_days' || op === 'next_days'
                const pair = Array.isArray(flt.value) ? flt.value : ['', '']
                const inputType = DATEY.includes(f.type) ? 'date' : NUMERIC.includes(f.type) ? 'number' : 'text'
                const listId = f.lookup ? `rb-list-${f.key}` : undefined
                return (
                  <div key={i} className="row wrap rb-row">
                    <select className="select sm" value={f.key} onChange={(e) => { const nf = fieldByKey.get(e.target.value)!; setFilter(i, { field: nf.key, op: opsFor(nf.type)[0], value: '' }) }}>
                      {obj.fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                    </select>
                    <select className="select sm" value={op} onChange={(e) => { const nop = e.target.value as FilterOp; setFilter(i, { op: nop, value: nop === 'between' ? ['', ''] : nop === 'in' ? [] : '' }) }}>
                      {ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
                    </select>
                    {noValue ? null : isDays ? (
                      <input className="input sm" type="number" min={0} style={{ width: 90 }} value={String(flt.value ?? '')} onChange={(e) => setFilter(i, { value: e.target.value })} placeholder="days" />
                    ) : op === 'between' ? (
                      <>
                        <input className="input sm" type={inputType} value={String(pair[0] ?? '')} onChange={(e) => setFilter(i, { value: [e.target.value, String(pair[1] ?? '')] })} />
                        <span className="muted small">and</span>
                        <input className="input sm" type={inputType} value={String(pair[1] ?? '')} onChange={(e) => setFilter(i, { value: [String(pair[0] ?? ''), e.target.value] })} />
                      </>
                    ) : op === 'in' ? (
                      f.options ? (
                        <span className="row wrap">
                          {f.options.map((o) => {
                            const cur = Array.isArray(flt.value) ? flt.value.map(String) : []
                            const on = cur.includes(o)
                            return <label key={o} className={`chip ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={() => setFilter(i, { value: on ? cur.filter((x) => x !== o) : [...cur, o] })} /> {o}</label>
                          })}
                        </span>
                      ) : (
                        <input className="input sm" style={{ minWidth: 220 }} value={Array.isArray(flt.value) ? flt.value.join(', ') : String(flt.value ?? '')} placeholder="comma-separated" onChange={(e) => setFilter(i, { value: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
                      )
                    ) : f.options ? (
                      <select className="select sm" value={String(flt.value ?? '')} onChange={(e) => setFilter(i, { value: e.target.value })}>
                        <option value="">choose…</option>
                        {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : (
                      <>
                        <input className="input sm" type={inputType} list={listId} style={{ minWidth: 180 }} value={String(flt.value ?? '')} onChange={(e) => setFilter(i, { value: e.target.value })} />
                        {listId && <datalist id={listId}>{lookupValues(f).map((v) => <option key={v} value={v} />)}</datalist>}
                      </>
                    )}
                    <button className="btn sm ghost" onClick={() => removeFilter(i)} title="Remove filter">✕</button>
                  </div>
                )
              })}
              <button className="btn sm ghost" onClick={addFilter}>+ Add filter</button>
            </div>

            <div className="rb-section">
              <div className="rb-h">Group by <span className="muted small">optional: one row per value, with totals</span></div>
              <div className="row wrap">
                <select className="select sm" value={def.group_by ?? ''} onChange={(e) => update({ group_by: e.target.value || null, measures: e.target.value ? measures : undefined, sort: e.target.value ? null : obj.default_sort })}>
                  <option value="">No grouping (list rows)</option>
                  <optgroup label="By value">{obj.fields.filter((f) => f.groupable && !DATEY.includes(f.type)).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</optgroup>
                  <optgroup label="By date range">{obj.fields.filter((f) => f.groupable && DATEY.includes(f.type)).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</optgroup>
                </select>
                {def.group_by && DATEY.includes(fieldByKey.get(def.group_by)?.type ?? 'text') && (
                  <select className="select sm" value={def.group_bucket ?? 'month'} onChange={(e) => update({ group_bucket: e.target.value as DateBucket })} title="Size of each date range">
                    {DATE_BUCKETS.map((b) => <option key={b} value={b}>per {b}</option>)}
                  </select>
                )}
                {def.group_by && measures.map((m, i) => (
                  <span key={i} className="row">
                    <select className="select sm" value={m.fn} onChange={(e) => setMeasure(i, { fn: e.target.value as ReportMeasure['fn'], field: e.target.value === 'count' ? undefined : m.field ?? obj.fields.find((f) => NUMERIC.includes(f.type))?.key })}>
                      {(Object.keys(MEASURE_LABEL) as ReportMeasure['fn'][]).map((fn) => <option key={fn} value={fn}>{MEASURE_LABEL[fn]}</option>)}
                    </select>
                    {m.fn !== 'count' && (
                      <select className="select sm" value={m.field ?? ''} onChange={(e) => setMeasure(i, { field: e.target.value })}>
                        {obj.fields.filter((f) => NUMERIC.includes(f.type)).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                      </select>
                    )}
                    {measures.length > 1 && <button className="btn sm ghost" onClick={() => update({ measures: measures.filter((_, j) => j !== i) })}>✕</button>}
                  </span>
                ))}
                {def.group_by && measures.length < 6 && <button className="btn sm ghost" onClick={() => update({ measures: [...measures, { fn: 'sum', field: obj.fields.find((f) => NUMERIC.includes(f.type))?.key }] })}>+ Add total</button>}
              </div>
            </div>

            {!def.group_by && (
              <>
                <div className="rb-section">
                  <div className="rb-h">Columns</div>
                  <div className="row wrap">
                    {obj.fields.map((f) => {
                      const on = def.columns.includes(f.key)
                      return <label key={f.key} className={`chip ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={() => toggleColumn(f.key)} /> {f.label}</label>
                    })}
                  </div>
                </div>
                <div className="rb-section">
                  <div className="rb-h">Sort</div>
                  <div className="row">
                    <select className="select sm" value={def.sort?.field ?? obj.default_sort.field} onChange={(e) => update({ sort: { field: e.target.value, dir: def.sort?.dir ?? 'desc' } })}>
                      {obj.fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                    </select>
                    <div className="seg">
                      {(['asc', 'desc'] as const).map((d) => <button key={d} className={(def.sort?.dir ?? obj.default_sort.dir) === d ? 'active' : ''} onClick={() => update({ sort: { field: def.sort?.field ?? obj.default_sort.field, dir: d } })}>{d === 'asc' ? 'Ascending' : 'Descending'}</button>)}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {error && <div className="error-box" style={{ marginBottom: 12 }}>{error}</div>}
        {result && (
          <>
            <p className="muted small" style={{ marginBottom: 8 }}>
              {result.grouped ? `${result.total} group${result.total === 1 ? '' : 's'}` : `${result.total.toLocaleString()} ${obj.label.toLowerCase()}${result.truncated ? ` · showing the first ${result.rows.length.toLocaleString()}` : ''}`}
              {def.filters.length > 0 && <> · {def.filters.length} filter{def.filters.length === 1 ? '' : 's'}</>}
            </p>
            <div className="table-wrap">
              <table className="table">
                <thead><tr>{result.columns.map((c) => <th key={c.key} className={NUMERIC.includes(c.type) ? 'num' : ''}>{c.label}</th>)}</tr></thead>
                <tbody>
                  {result.rows.map((r, i) => {
                    const path = !result.grouped && DETAIL_PATH[result.object] && r.id ? `${DETAIL_PATH[result.object]}/${r.id}` : null
                    return (
                      <tr key={String(r.id ?? i)} className={path ? 'clickable' : ''} onClick={path ? () => navigate(path) : undefined}>
                        {result.columns.map((c) => <td key={c.key} className={NUMERIC.includes(c.type) ? 'num' : ''}>{result.grouped && c.key === 'group' && r.group && DATEY.includes(fieldByKey.get(def.group_by ?? '')?.type ?? 'text') ? formatBucket(String(r.group).slice(0, 10), def.group_bucket ?? 'month') : formatCell(r[c.key], c.type)}</td>)}
                      </tr>
                    )
                  })}
                  {!result.rows.length && <tr><td colSpan={result.columns.length} className="empty">Nothing matches these filters.</td></tr>}
                </tbody>
                {result.grouped && result.rows.length > 1 && (
                  <tfoot>
                    <tr>
                      {result.columns.map((c, i) => (
                        <td key={c.key} className={NUMERIC.includes(c.type) ? 'num' : ''}><strong>{i === 0 ? 'Total' : c.label.startsWith('Average') || c.label.startsWith('Lowest') || c.label.startsWith('Highest') ? '' : formatCell(result.rows.reduce((n, r) => n + Number(r[c.key] ?? 0), 0), c.type)}</strong></td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </>
        )}
        {!result && !running && <div className="empty">Set up the report above and press Run.</div>}
      </div>
    </>
  )
}
