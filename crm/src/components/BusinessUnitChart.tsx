import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../api'
import { compactMoney, money } from '../format'
import { useQuery } from '../hooks'

interface Row {
  key: string | null
  name: string
  open_value: number
  open_count: number
  deferred_value: number
  deferred_count: number
  won_value: number
  won_count: number
  lost_value: number
  lost_count: number
}

const SERIES = [
  { key: 'open_value', label: 'Open', color: '#2a78d6', count: 'open_count' },
  { key: 'won_value', label: 'Won', color: '#1baf7a', count: 'won_count' },
  { key: 'lost_value', label: 'Lost', color: '#e34948', count: 'lost_count' },
  { key: 'deferred_value', label: 'Deferred', color: '#eb6834', count: 'deferred_count' },
] as const

/** Dashboard: first-year value per business unit, split open / won / lost / deferred. */
export function BusinessUnitChart() {
  const { data, error } = useQuery(() => api.get<{ months: number; items: Row[] }>('/api/reports/by-business-unit'), [])
  const rows = data?.items ?? []
  const tipStyle = { fontSize: 12, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)' }
  return (
    <div className="card pad viz-root" style={{ marginBottom: 16 }}>
      <div className="row">
        <div className="grow">
          <div className="chart-title">Value by business unit</div>
          <div className="chart-sub">First-year value. Open and deferred as of now; won and lost closed in the last {data?.months ?? 12} months. Deferred = open deals parked in the Deferred stage.</div>
        </div>
        <Link to="/reports" className="small">Reports →</Link>
      </div>
      {error && <div className="error-box">{error}</div>}
      {data && !rows.length && <div className="muted small">No business units yet. Add them in Settings.</div>}
      {rows.length > 0 && (
        <>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <BarChart data={rows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" tick={{ fontSize: 12, fill: 'var(--text-2)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v: number) => compactMoney(v)} tick={{ fontSize: 11, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} width={56} />
                <Tooltip
                  contentStyle={tipStyle}
                  cursor={{ fill: 'var(--surface-2)' }}
                  formatter={(v: number, name: string, item: { payload?: Row }) => {
                    const s = SERIES.find((x) => x.label === name)
                    const n = s && item.payload ? item.payload[s.count] : null
                    return [`${money(v)}${n !== null ? ` · ${n} deal${n === 1 ? '' : 's'}` : ''}`, name]
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {SERIES.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={36} />)}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <table className="table" style={{ marginTop: 8 }}>
            <thead><tr><th>Business unit</th>{SERIES.map((s) => <th key={s.key} className="num">{s.label}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key ?? 'none'}>
                  <td>{r.key ? <Link to={`/deals?bu=${r.key}`}>{r.name}</Link> : <span className="muted">{r.name}</span>}</td>
                  {SERIES.map((s) => <td key={s.key} className="num">{compactMoney(r[s.key])} <span className="muted small">({r[s.count]})</span></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
