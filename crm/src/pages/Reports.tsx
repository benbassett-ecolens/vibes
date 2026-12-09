import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, qs } from '../api'
import { compactMoney, money, pct } from '../format'
import { useQuery } from '../hooks'
import { useRefData } from '../refdata'
import { OwnerSelect } from '../components/Pickers'
import { Stat } from '../components/ui'
import type { Product, ReportBasis, ReportSummary } from '../../shared/types'
import { BUSINESS_UNITS, BUSINESS_UNIT_LABEL, DEAL_TYPES, DEAL_TYPE_LABEL } from '../../shared/pricing'
import { encodeDef, type ReportDefinition, type ReportFilter, type SavedReport } from '../../shared/reportdef'

function isoDaysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString().slice(0, 10)
}

/** Client-side CSV of whatever a table shows. */
export function downloadCsv(filename: string, input: ReadonlyArray<object>): void {
  const rows = input as Array<Record<string, unknown>>
  if (!rows.length) return
  const cols = Object.keys(rows[0])
  const esc = (v: unknown) => {
    const t = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

/** "vs prior period" line for a stat tile. */
function Delta({ now, prev, money: isMoney, pctPoints, invert }: { now: number | null; prev: number | null | undefined; money?: boolean; pctPoints?: boolean; invert?: boolean }) {
  if (now === null || prev === null || prev === undefined) return <span className="muted">no prior period</span>
  const diff = now - prev
  if (Math.abs(diff) < 1e-9) return <span className="muted">same as prior period</span>
  const good = invert ? diff < 0 : diff > 0
  const txt = pctPoints ? `${diff > 0 ? '+' : ''}${Math.round(diff * 100)} pts` : isMoney ? `${diff > 0 ? '+' : '−'}${compactMoney(Math.abs(diff))}` : `${diff > 0 ? '+' : ''}${Math.round(diff * 10) / 10}`
  const rel = prev !== 0 && !pctPoints ? ` (${diff > 0 ? '+' : ''}${Math.round((diff / Math.abs(prev)) * 100)}%)` : ''
  return <span className={good ? 'good' : 'error'}>{txt}{rel} vs prior period</span>
}

const days = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${Math.round(n)}d`)
const BASIS_FIELD: Record<ReportBasis, string> = { closed: 'closed_at', created: 'created_at', expected: 'expected_close_date' }
const OBJECT_LABEL: Record<string, string> = { deals: 'Deals', contacts: 'Contacts', companies: 'Companies', activities: 'Tasks & activity', outcomes: 'Outcomes' }

export function ReportsPage() {
  const { pipelines, users } = useRefData()
  const [params, setParams] = useSearchParams()
  const get = (k: string, d = '') => params.get(k) ?? d
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
  }
  const pipelineId = get('pipeline')
  const owner = get('owner') || null
  const from = get('from', isoDaysAgo(180))
  const to = get('to', isoDaysAgo(0))
  const basis = (['closed', 'created', 'expected'].includes(get('basis')) ? get('basis') : 'closed') as ReportBasis
  const dealType = get('type')
  const businessUnit = get('bu')
  const leadSource = get('source')
  const productId = get('product')
  const ecosystem = get('ecosystem')
  const partnerType = get('partner')
  const stageId = get('stage')
  const extraFilters = [dealType, businessUnit, leadSource, productId, ecosystem, partnerType, stageId].filter(Boolean).length
  const products = useQuery(() => api.get<{ items: Product[] }>('/api/products?all=true'), [])
  const ecosystems = useQuery(() => api.get<{ items: Array<{ value: string; n: number }> }>('/api/companies/ecosystems'), [])
  const sources = useQuery(() => api.get<{ items: Array<{ value: string; n: number }> }>('/api/deals/lead-sources'), [])
  const saved = useQuery(() => api.get<SavedReport[]>('/api/reports/saved'), [])
  const stages = useMemo(() => (pipelines.find((p) => p.id === pipelineId) ?? pipelines.find((p) => p.is_default) ?? pipelines[0])?.stages ?? [], [pipelines, pipelineId])
  const url = `/api/reports/summary${qs({ pipeline_id: pipelineId, owner_id: owner, from, to, basis, deal_type: dealType, business_unit: businessUnit, lead_source: leadSource, product_id: productId, ecosystem, partner_type: partnerType, stage_id: stageId })}`
  const { data: s, error, loading } = useQuery(() => api.get<ReportSummary>(url), [url])
  const preset = (days: number) => {
    const next = new URLSearchParams(params)
    next.set('from', isoDaysAgo(days))
    next.set('to', isoDaysAgo(0))
    setParams(next, { replace: true })
  }

  // ---- Tile → report links. Each tile opens the custom report whose rows make up its number, carrying the page filters. ----
  const productName = products.data?.items.find((p) => p.id === productId)?.name
  const stageName = stages.find((x) => x.id === stageId)?.name
  const pipelineName = pipelines.find((p) => p.id === pipelineId)?.name
  const ownerName = users.find((u) => u.id === owner)?.name
  const common: ReportFilter[] = useMemo(() => {
    const f: ReportFilter[] = []
    if (pipelineName) f.push({ field: 'pipeline', op: 'eq', value: pipelineName })
    if (ownerName) f.push({ field: 'owner', op: 'eq', value: ownerName })
    if (dealType) f.push({ field: 'deal_type', op: 'eq', value: dealType })
    if (businessUnit) f.push({ field: 'business_unit', op: 'eq', value: businessUnit })
    if (leadSource) f.push({ field: 'lead_source', op: 'eq', value: leadSource })
    if (productName) f.push({ field: 'products', op: 'contains', value: productName })
    if (ecosystem) f.push({ field: 'ecosystems', op: 'contains', value: ecosystem })
    if (partnerType) f.push({ field: 'partner_type', op: 'eq', value: partnerType })
    if (stageName) f.push({ field: 'stage', op: 'eq', value: stageName })
    return f
  }, [pipelineName, ownerName, dealType, businessUnit, leadSource, productName, ecosystem, partnerType, stageName])
  const inRange: ReportFilter = { field: BASIS_FIELD[basis], op: 'between', value: [from, to] }
  const today = isoDaysAgo(0)
  const in90 = isoDaysAgo(-90)
  const report = (filters: ReportFilter[], columns: string[], sort: { field: string; dir: 'asc' | 'desc' }): string => {
    const def: ReportDefinition = { object: 'deals', filters: [...common, ...filters], columns, sort }
    return `/reports/build?def=${encodeDef(def)}`
  }
  const openWindow: ReportFilter[] = basis === 'expected' ? [inRange] : []
  const tiles = {
    open: report([{ field: 'status', op: 'eq', value: 'open' }, ...openWindow], ['title', 'company', 'stage', 'owner', 'amount', 'weighted', 'expected_close_date'], { field: 'amount', dir: 'desc' }),
    won: report([{ field: 'status', op: 'eq', value: 'won' }, inRange], ['title', 'company', 'owner', 'amount', 'contract_value', 'closed_at'], { field: 'closed_at', dir: 'desc' }),
    winRate: report([{ field: 'status', op: 'in', value: ['won', 'lost'] }, inRange], ['title', 'company', 'status', 'lost_reason', 'amount', 'closed_at'], { field: 'status', dir: 'desc' }),
    cycle: report([{ field: 'status', op: 'eq', value: 'won' }, inRange, { field: 'cycle_days', op: 'not_null' }], ['title', 'company', 'amount', 'created_at', 'closed_at', 'cycle_days'], { field: 'cycle_days', dir: 'desc' }),
    mrr: report([{ field: 'status', op: 'eq', value: 'won' }, { field: 'mrr', op: 'gt', value: 0 }, { field: 'contract_end_date', op: 'gte', value: today }], ['title', 'company', 'mrr', 'contract_start_date', 'contract_months', 'contract_end_date'], { field: 'mrr', dir: 'desc' }),
    pipelineMrr: report([{ field: 'status', op: 'eq', value: 'open' }, { field: 'mrr', op: 'gt', value: 0 }, ...openWindow], ['title', 'company', 'stage', 'mrr', 'amount', 'expected_close_date'], { field: 'mrr', dir: 'desc' }),
    contractValue: report([{ field: 'status', op: 'eq', value: 'won' }, inRange], ['title', 'company', 'amount', 'contract_value', 'contract_months', 'closed_at'], { field: 'contract_value', dir: 'desc' }),
    ending: report([{ field: 'status', op: 'eq', value: 'won' }, { field: 'contract_end_date', op: 'between', value: [today, in90] }], ['title', 'company', 'owner', 'mrr', 'contract_end_date', 'renewal_of'], { field: 'contract_end_date', dir: 'asc' }),
  }

  return (
    <>
      <div className="topbar"><h1>Reports</h1><span className="right row"><Link className="btn primary sm" to="/reports/build">+ New report</Link></span></div>
      <div className="content">
        <div className="toolbar">
          <select className="select" value={pipelineId} onChange={(e) => { setParam('pipeline', e.target.value); setParam('stage', null) }}>
            <option value="">Default pipeline</option>
            {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <OwnerSelect value={owner} onChange={(id) => setParam('owner', id)} allowAll />
          <div className="seg" title="Which date puts a deal in the range">
            {(['closed', 'created', 'expected'] as ReportBasis[]).map((b) => <button key={b} className={basis === b ? 'active' : ''} onClick={() => setParam('basis', b === 'closed' ? null : b)}>{b === 'closed' ? 'Closed' : b === 'created' ? 'Created' : 'Expected close'}</button>)}
          </div>
          <label className="row small muted">From <input className="input sm" type="date" value={from} onChange={(e) => setParam('from', e.target.value)} style={{ width: 'auto' }} /></label>
          <label className="row small muted">To <input className="input sm" type="date" value={to} onChange={(e) => setParam('to', e.target.value)} style={{ width: 'auto' }} /></label>
          <div className="seg">
            <button onClick={() => preset(30)}>30d</button>
            <button onClick={() => preset(90)}>90d</button>
            <button onClick={() => preset(180)}>6mo</button>
            <button onClick={() => preset(365)}>1y</button>
          </div>
          <div className="right row">
            <a className="btn sm" href="/api/export/deals.csv" download>⤓ Deals CSV</a>
            <a className="btn sm" href="/api/export/stage_history.csv" download>⤓ Stage history CSV</a>
            <a className="btn sm" href="/api/export/audit_log.csv" download>⤓ Audit CSV</a>
          </div>
        </div>
        <div className="toolbar" style={{ marginTop: -6 }}>
          <select className="select" value={dealType} onChange={(e) => setParam('type', e.target.value)} title="Deal type">
            <option value="">All deal types</option>
            {DEAL_TYPES.map((t) => <option key={t} value={t}>{DEAL_TYPE_LABEL[t]}</option>)}
          </select>
          <select className="select" value={businessUnit} onChange={(e) => setParam('bu', e.target.value)} title="Business unit">
            <option value="">All business units</option>
            {BUSINESS_UNITS.map((u) => <option key={u} value={u}>{BUSINESS_UNIT_LABEL[u]}</option>)}
          </select>
          <select className="select" value={leadSource} onChange={(e) => setParam('source', e.target.value)} title="Lead source">
            <option value="">Any lead source</option>
            {(sources.data?.items ?? []).map((x) => <option key={x.value} value={x.value}>{x.value} ({x.n})</option>)}
          </select>
          <select className="select" value={productId} onChange={(e) => setParam('product', e.target.value)} title="Deals carrying this product">
            <option value="">Any product</option>
            {(products.data?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select className="select" value={ecosystem} onChange={(e) => setParam('ecosystem', e.target.value)} title="Company ecosystem">
            <option value="">Any ecosystem</option>
            {(ecosystems.data?.items ?? []).map((x) => <option key={x.value} value={x.value}>{x.value} ({x.n})</option>)}
          </select>
          <select className="select" value={partnerType} onChange={(e) => setParam('partner', e.target.value)} title="Partner type">
            <option value="">Any partner type</option>
            {['ISV', 'VAR', 'ISV, VAR', 'Other'].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select className="select" value={stageId} onChange={(e) => setParam('stage', e.target.value)} title="Current stage">
            <option value="">Any stage</option>
            {stages.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}
          </select>
          {extraFilters > 0 && <button className="btn sm ghost" onClick={() => { const next = new URLSearchParams(params); for (const k of ['type', 'bu', 'source', 'product', 'ecosystem', 'partner', 'stage']) next.delete(k); setParams(next, { replace: true }) }}>Clear filters ({extraFilters})</button>}
        </div>
        {error && <div className="error-box">{error}</div>}
        {!s && loading && <div className="muted">Loading…</div>}
        {s && (
          <>
            <p className="muted small" style={{ marginBottom: 12 }}>
              {basis === 'expected'
                ? <>Figures cover deals <strong>expected to close</strong> between {from} and {to}, open and closed: this is the forecast view.</>
                : <>Open-pipeline figures are as of now. Won, win rate and cycle time cover deals <strong>{basis === 'created' ? 'created' : 'closed'}</strong> between {from} and {to}.</>}
              {extraFilters > 0 && <> Filtered by {[dealType && DEAL_TYPE_LABEL[dealType as keyof typeof DEAL_TYPE_LABEL], businessUnit && BUSINESS_UNIT_LABEL[businessUnit as keyof typeof BUSINESS_UNIT_LABEL], leadSource, productName, ecosystem, partnerType, stageName].filter(Boolean).join(' · ')}.</>}
              {' '}Click a tile to open the deals behind it as a report you can refine and save.
            </p>
            <div className="grid c4" style={{ marginBottom: 16 }}>
              <Stat to={tiles.open} label={basis === 'expected' ? 'Open in window' : 'Open pipeline'} value={compactMoney(s.open_value)} sub={<>{s.open_deals} deals · {compactMoney(s.weighted_value)} weighted{basis === 'expected' && <><br /><Delta now={s.open_value} prev={s.previous?.open_value} money /></>}</>} />
              <Stat to={tiles.won} label="Won" value={compactMoney(s.won_value)} sub={<>{s.won_deals} deals · lost {s.lost_deals} ({compactMoney(s.lost_value)})<br /><Delta now={s.won_value} prev={s.previous?.won_value} money /></>} />
              <Stat to={tiles.winRate} label="Win rate" value={pct(s.win_rate)} sub={<>{s.avg_deal_size ? `avg won deal ${money(s.avg_deal_size)}` : 'no closed deals in range'}<br /><Delta now={s.win_rate} prev={s.previous?.win_rate} pctPoints /></>} />
              <Stat to={tiles.cycle} label="Sales cycle (median)" value={s.cycle.won_median_days === null ? '—' : `${Math.round(s.cycle.won_median_days)} days`} sub={<>{s.cycle.won_median_days === null ? 'needs won deals with a create → close span' : `avg ${days(s.cycle.won_avg_days)} · velocity ${s.velocity_per_day ? `${compactMoney(s.velocity_per_day)}/day` : '—'}`}<br /><Delta now={s.cycle.won_median_days} prev={s.previous?.median_cycle_days} invert /></>} />
            </div>
            {s.previous && <p className="muted small" style={{ marginTop: -8, marginBottom: 12 }}>Prior period: {s.previous.from} to {s.previous.to}, same filters.</p>}

            <div className="grid c4" style={{ marginBottom: 16 }}>
              <Stat to={tiles.mrr} label="Monthly recurring" value={compactMoney(s.recurring.mrr)} sub={<>{compactMoney(s.recurring.arr)} annualised · {s.recurring.active_contracts} running contract{s.recurring.active_contracts === 1 ? '' : 's'}<br /><Delta now={s.recurring.mrr} prev={s.previous?.mrr} money /></>} />
              <Stat to={tiles.pipelineMrr} label="Recurring in pipeline" value={compactMoney(s.recurring.pipeline_mrr)} sub={`per month on open deals${basis === 'expected' ? ' in window' : ''}`} />
              <Stat to={tiles.contractValue} label="Contract value won" value={compactMoney(s.recurring.won_contract_value)} sub={`full term · ${compactMoney(s.recurring.won_first_year_value)} first year`} />
              <Stat to={tiles.ending} label="Ending within 90 days" value={compactMoney(s.recurring.ending_90.mrr)} sub={`per month across ${s.recurring.ending_90.deal_count} contract${s.recurring.ending_90.deal_count === 1 ? '' : 's'}`} />
            </div>
          </>
        )}

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-h"><h2>Custom reports</h2><span className="muted small right">any object · your filters, columns and grouping · shared with the team</span></div>
          {saved.error && <div className="error-box" style={{ margin: 12 }}>{saved.error}</div>}
          {saved.data && !saved.data.length && (
            <div className="empty">
              No saved reports yet. <Link to="/reports/build">Build one</Link>: pick deals, contacts, companies, tasks or outcomes, add filters, choose columns, group if you like, then save it here.
            </div>
          )}
          {saved.data && saved.data.length > 0 && (
            <table className="table">
              <thead><tr><th>Report</th><th>Object</th><th>Filters</th><th>Grouped by</th><th>Created by</th><th></th></tr></thead>
              <tbody>
                {saved.data.map((r) => (
                  <tr key={r.id}>
                    <td><Link to={`/reports/build?id=${r.id}`}><strong>{r.name}</strong></Link></td>
                    <td className="muted">{OBJECT_LABEL[r.definition.object] ?? r.definition.object}</td>
                    <td className="muted">{r.definition.filters.length || '—'}</td>
                    <td className="muted">{r.definition.group_by || '—'}</td>
                    <td className="muted small">{r.created_by_name ?? '—'}</td>
                    <td className="num"><Link className="btn sm ghost" to={`/reports/build?id=${r.id}`}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  )
}
