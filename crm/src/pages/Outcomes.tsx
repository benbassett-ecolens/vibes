/**
 * Outcomes: the SQLs and wins Ecolens produces for its clients. Separate from the Ecolens pipeline.
 * Per-client list with inline add, full edit (clients challenge these), terms per client, a monthly
 * statement with CSV export, and a one-time workbook import.
 */
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, qs } from '../api'
import { useAuth } from '../auth'
import { fmtDate, fmtDateTime, money } from '../format'
import { useDebounced, useQuery } from '../hooks'
import { CompanyPicker } from '../components/Pickers'
import { ConfirmButton, Field, Modal, useToast } from '../components/ui'
import { AuditChanges } from '../components/Timeline'
import type { AuditEntry, ClientTerms, Company, Outcome, OutcomeClient, OutcomeStatement, OutcomeStatus, Paged } from '../../shared/types'
import { OUTCOME_STATUSES } from '../../shared/types'

const STATUS_LABEL: Record<OutcomeStatus, string> = { submitted: 'Submitted', accepted: 'Accepted', adjusted: 'Adjusted', declined: 'Declined', invoiced: 'Invoiced', paid: 'Paid' }
const STATUS_CLASS: Record<OutcomeStatus, string> = { submitted: '', accepted: 'good', adjusted: 'warn', declined: 'danger', invoiced: 'brand', paid: 'good' }
const thisMonth = () => new Date().toISOString().slice(0, 7)
const kindOf = (o: Pick<Outcome, 'sql_at' | 'won_at' | 'lost_at'>) => (o.won_at ? (o.sql_at ? 'SQL → Win' : 'Win') : o.lost_at ? (o.sql_at ? 'SQL → Lost' : 'Lost') : 'SQL')

function usePartners() {
  return useQuery(() => api.get<Paged<Company>>(`/api/companies${qs({ kind: 'all', limit: 500 })}`).then((r) => r.items.filter((c) => c.kind !== 'company')), [])
}

// ---------- terms ----------

function TermsModal({ client, onClose, onSaved }: { client: { id: string; name: string }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const terms = useQuery(() => api.get<ClientTerms | null>(`/api/outcomes/terms/${client.id}`), [client.id])
  const [sqlFee, setSqlFee] = useState('')
  const [winPct, setWinPct] = useState('')
  const [notes, setNotes] = useState('')
  const [recalc, setRecalc] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (terms.data) { setSqlFee(String(terms.data.sql_fee)); setWinPct(String(terms.data.win_pct)); setNotes(terms.data.notes ?? '') } }, [terms.data])
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api.put(`/api/outcomes/terms/${client.id}`, { sql_fee: Number(sqlFee || 0), win_pct: Number(winPct || 0), notes: notes || null, recalculate: recalc })
      toast('Terms saved')
      onSaved()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title={`Outcome terms · ${client.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Fee per accepted SQL ($)"><input className="input" type="number" min={0} step="0.01" value={sqlFee} onChange={(e) => setSqlFee(e.target.value)} autoFocus /></Field>
          <Field label="Win fee (% of accepted LCV)"><input className="input" type="number" min={0} max={100} step="0.001" value={winPct} onChange={(e) => setWinPct(e.target.value)} /></Field>
          <Field label="Notes" span2><textarea className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. 15% in year one, 10% after; SQL fee waived for inbound" /></Field>
          <label className="row small span2"><input type="checkbox" checked={recalc} onChange={(e) => setRecalc(e.target.checked)} /> Recalculate fees on this client's open outcomes (not invoiced or paid, not hand-typed)</label>
        </div>
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>Save terms</button></div>
      </form>
    </Modal>
  )
}

// ---------- edit ----------

function OutcomeModal({ outcome, clients, onClose, onSaved }: { outcome: Outcome; clients: OutcomeClient[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const partners = usePartners()
  const history = useQuery(() => api.get<{ items: AuditEntry[] }>(`/api/outcomes/${outcome.id}/history`), [outcome.id])
  const [f, setF] = useState({
    client_company_id: outcome.client_company_id, partner_name: outcome.partner_record_name ?? outcome.partner_name ?? '', customer_name: outcome.customer_name, product: outcome.product ?? '',
    sql_at: outcome.sql_at ?? '', won_at: outcome.won_at ?? '', lost_at: outcome.lost_at ?? '', lcv_reported: outcome.lcv_reported === null ? '' : String(outcome.lcv_reported), lcv_accepted: outcome.lcv_accepted === null ? '' : String(outcome.lcv_accepted),
    sql_fee: String(outcome.sql_fee), win_fee: String(outcome.win_fee), fees_manual: outcome.fees_manual, status: outcome.status, decided_by: outcome.decided_by ?? '', decided_at: outcome.decided_at ?? '',
    period: outcome.period.slice(0, 7), invoice_ref: outcome.invoice_ref ?? '', notes: outcome.notes ?? '',
  })
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const partner = (partners.data ?? []).find((p) => p.name.toLowerCase() === f.partner_name.trim().toLowerCase())
      const body: Record<string, unknown> = {
        client_company_id: f.client_company_id, partner_company_id: partner?.id ?? null, partner_name: f.partner_name.trim() || null, customer_name: f.customer_name.trim(), product: f.product.trim() || null,
        sql_at: f.sql_at || null, won_at: f.won_at || null, lost_at: f.lost_at || null, lcv_reported: f.lcv_reported === '' ? null : Number(f.lcv_reported), lcv_accepted: f.lcv_accepted === '' ? null : Number(f.lcv_accepted),
        status: f.status, decided_by: f.decided_by.trim() || null, decided_at: f.decided_at || null, period: `${f.period}-01`, invoice_ref: f.invoice_ref.trim() || null, notes: f.notes || null, fees_manual: f.fees_manual,
      }
      if (f.fees_manual) { body.sql_fee = Number(f.sql_fee || 0); body.win_fee = Number(f.win_fee || 0) }
      await api.patch(`/api/outcomes/${outcome.id}`, body)
      toast('Saved')
      onSaved()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    await api.delete(`/api/outcomes/${outcome.id}`)
    toast('Removed')
    onSaved()
  }
  return (
    <Modal title={`${outcome.customer_name} · ${outcome.client_name}`} onClose={onClose} width={760}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Client"><select className="select" value={f.client_company_id} onChange={(e) => set({ client_company_id: e.target.value })}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Came through (partner)"><input className="input" list="partner-names" value={f.partner_name} onChange={(e) => set({ partner_name: e.target.value })} placeholder="Baker Tilly" /></Field>
          <Field label="Customer"><input className="input" required value={f.customer_name} onChange={(e) => set({ customer_name: e.target.value })} /></Field>
          <Field label="Product / solution"><input className="input" value={f.product} onChange={(e) => set({ product: e.target.value })} /></Field>
          <Field label="SQL date"><input className="input" type="date" value={f.sql_at} onChange={(e) => set({ sql_at: e.target.value })} /></Field>
          <Field label="Win date"><input className="input" type="date" value={f.won_at} onChange={(e) => set({ won_at: e.target.value })} /></Field>
          <Field label="Lost date"><input className="input" type="date" value={f.lost_at} onChange={(e) => set({ lost_at: e.target.value })} /></Field>
          <Field label="Billing month"><input className="input" type="month" value={f.period} onChange={(e) => set({ period: e.target.value })} /></Field>
          <Field label="LCV as reported ($)"><input className="input" type="number" min={0} step="0.01" value={f.lcv_reported} onChange={(e) => set({ lcv_reported: e.target.value })} /></Field>
          <Field label="LCV accepted by client ($)"><input className="input" type="number" min={0} step="0.01" value={f.lcv_accepted} onChange={(e) => set({ lcv_accepted: e.target.value })} placeholder="blank = same as reported" /></Field>
          <Field label="Status"><select className="select" value={f.status} onChange={(e) => set({ status: e.target.value as OutcomeStatus })}>{OUTCOME_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></Field>
          <Field label="Invoice reference"><input className="input" value={f.invoice_ref} onChange={(e) => set({ invoice_ref: e.target.value })} /></Field>
          <Field label="Decided by (at the client)"><input className="input" value={f.decided_by} onChange={(e) => set({ decided_by: e.target.value })} placeholder="Garrett" /></Field>
          <Field label="Decided on"><input className="input" type="date" value={f.decided_at} onChange={(e) => set({ decided_at: e.target.value })} /></Field>
          <div className="span2 row wrap" style={{ gap: 12, alignItems: 'end' }}>
            <label className="row small"><input type="checkbox" checked={f.fees_manual} onChange={(e) => set({ fees_manual: e.target.checked })} /> Type the fees by hand (otherwise they follow the client's terms)</label>
            <Field label="SQL fee ($)"><input className="input" type="number" min={0} step="0.01" value={f.sql_fee} onChange={(e) => set({ sql_fee: e.target.value })} disabled={!f.fees_manual} /></Field>
            <Field label="Win fee ($)"><input className="input" type="number" min={0} step="0.01" value={f.win_fee} onChange={(e) => set({ win_fee: e.target.value })} disabled={!f.fees_manual} /></Field>
          </div>
          <Field label="Notes" span2><textarea className="textarea" value={f.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="What the client said, what was challenged, what was agreed" /></Field>
        </div>
        <datalist id="partner-names">{(partners.data ?? []).map((p) => <option key={p.id} value={p.name} />)}</datalist>
        <div className="form-actions">
          <ConfirmButton className="btn danger" label="Remove" confirmLabel="Remove this outcome?" onConfirm={remove} />
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>Save</button>
        </div>
      </form>
      {(history.data?.items.length ?? 0) > 0 && (
        <div style={{ marginTop: 16 }}>
          <h3 className="small muted" style={{ marginBottom: 6 }}>History</h3>
          {history.data!.items.map((h) => (
            <div key={h.id} className="small" style={{ padding: '6px 0', borderTop: '1px solid var(--border)' }}>
              <span className="muted">{fmtDateTime(h.created_at)} · {h.actor_name ?? 'System'}</span> {h.summary}
              <AuditChanges changes={h.changes} />
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}

// ---------- quick add ----------

function QuickAdd({ clients, defaultClient, onAdded }: { clients: OutcomeClient[]; defaultClient: string; onAdded: () => void }) {
  const toast = useToast()
  const partners = usePartners()
  const [f, setF] = useState({ client: defaultClient, partner: '', customer: '', product: '', kind: 'sql' as 'sql' | 'win' | 'lost', date: new Date().toISOString().slice(0, 10), lcv: '', notes: '' })
  useEffect(() => setF((x) => ({ ...x, client: defaultClient || x.client })), [defaultClient])
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!f.client || !f.customer.trim()) return
    setBusy(true)
    try {
      const partner = (partners.data ?? []).find((p) => p.name.toLowerCase() === f.partner.trim().toLowerCase())
      await api.post('/api/outcomes', {
        client_company_id: f.client, partner_company_id: partner?.id ?? null, partner_name: f.partner.trim() || null, customer_name: f.customer.trim(), product: f.product.trim() || null,
        sql_at: f.kind === 'sql' ? f.date : null, won_at: f.kind === 'win' ? f.date : null, lost_at: f.kind === 'lost' ? f.date : null, lcv_reported: f.lcv === '' ? null : Number(f.lcv), notes: f.notes || null,
      })
      toast('Outcome logged')
      set({ customer: '', product: '', lcv: '', notes: '' })
      onAdded()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="card pad" onSubmit={submit} style={{ marginBottom: 16 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <select className="select" value={f.client} onChange={(e) => set({ client: e.target.value })} required><option value="">Client…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <div className="seg">
          {(['sql', 'win', 'lost'] as const).map((k) => <button type="button" key={k} className={f.kind === k ? 'active' : ''} onClick={() => set({ kind: k })}>{k === 'sql' ? 'SQL' : k === 'win' ? 'Win' : 'Lost'}</button>)}
        </div>
        <input className="input" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} style={{ width: 160 }} />
        <input className="input" placeholder="Customer (their customer)" required value={f.customer} onChange={(e) => set({ customer: e.target.value })} style={{ width: 240 }} />
        <input className="input" list="partner-names-qa" placeholder="Came through (partner)" value={f.partner} onChange={(e) => set({ partner: e.target.value })} style={{ width: 200 }} />
        <input className="input" placeholder="Product" value={f.product} onChange={(e) => set({ product: e.target.value })} style={{ width: 140 }} />
        {f.kind === 'win' && <input className="input" type="number" min={0} step="0.01" placeholder="LCV $" value={f.lcv} onChange={(e) => set({ lcv: e.target.value })} style={{ width: 130 }} />}
        <input className="input grow" placeholder="Note (optional)" value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        <button className="btn primary" disabled={busy || !f.client || !f.customer.trim()}>Log {f.kind === 'sql' ? 'SQL' : f.kind}</button>
      </div>
      <datalist id="partner-names-qa">{(partners.data ?? []).map((p) => <option key={p.id} value={p.name} />)}</datalist>
    </form>
  )
}

// ---------- import ----------

interface ImportRow { sheet: string; line: number; partner_name: string | null; partner_company_id: string | null; customer_name: string; product: string | null; sql_at: string | null; won_at: string | null; lost_at: string | null; lcv_reported: number | null; sql_fee: number | null; win_fee: number | null; notes: string | null; status: 'submitted' | 'accepted' | 'declined' }

function ImportCard({ clients, onDone }: { clients: OutcomeClient[]; onDone: () => void }) {
  const toast = useToast()
  const [client, setClient] = useState('')
  const [file, setFile] = useState<{ name: string; b64: string } | null>(null)
  const [preview, setPreview] = useState<{ rows: ImportRow[]; sheets: string[]; skipped: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const onFile = (f?: File) => {
    if (!f) return
    const r = new FileReader()
    r.onload = () => setFile({ name: f.name, b64: String(r.result).split(',')[1] ?? '' })
    r.readAsDataURL(f)
    setPreview(null)
  }
  const run = async () => {
    if (!client || !file) return
    setBusy(true)
    try { setPreview(await api.post('/api/outcomes/import/preview', { client_company_id: client, file_base64: file.b64, filename: file.name })) } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }
  const commit = async () => {
    if (!client || !file || !preview) return
    setBusy(true)
    try {
      const r = await api.post<{ created: number; skipped: number }>('/api/outcomes/import/commit', { client_company_id: client, file_base64: file.b64, filename: file.name, rows: preview.rows })
      toast(`Imported ${r.created} outcomes (${r.skipped} skipped as duplicates or empty)`)
      setPreview(null); setFile(null); onDone()
    } catch (e) { toast((e as Error).message, 'error') } finally { setBusy(false) }
  }
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-h"><h2>Import an Outcome Tracking workbook</h2><span className="muted small right">one tab per month, as in the Drive folder · duplicates are skipped</span></div>
      <div className="card-b">
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="select" value={client} onChange={(e) => setClient(e.target.value)}><option value="">Client…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <label className="btn">{file ? file.name : 'Choose .xlsx'}<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" style={{ display: 'none' }} onChange={(e) => onFile(e.target.files?.[0])} /></label>
          <button className="btn primary" disabled={!client || !file || busy} onClick={run}>Preview</button>
        </div>
        {preview && (
          <div style={{ marginTop: 12 }}>
            <div className="small muted" style={{ marginBottom: 6 }}>{preview.rows.length} rows from {preview.sheets.length} tabs ({preview.sheets.join(', ')}){preview.skipped ? ` · ${preview.skipped} rows without a customer skipped` : ''}. Fees found in the sheet are kept as typed; rows without fees use the client's terms.</div>
            <table className="table small">
              <thead><tr><th>Tab</th><th>Partner</th><th>Customer</th><th>Product</th><th>SQL</th><th>Win</th><th>Lost</th><th className="num">LCV</th><th className="num">SQL fee</th><th className="num">Win fee</th><th>Status</th><th>Notes</th></tr></thead>
              <tbody>{preview.rows.map((r, i) => <tr key={i}><td>{r.sheet}</td><td>{r.partner_name ?? '—'}{r.partner_company_id && <span className="badge good" style={{ marginLeft: 4 }}>linked</span>}</td><td>{r.customer_name}</td><td>{r.product ?? '—'}</td><td>{fmtDate(r.sql_at)}</td><td>{fmtDate(r.won_at)}</td><td>{fmtDate(r.lost_at)}</td><td className="num">{r.lcv_reported === null ? '—' : money(r.lcv_reported)}</td><td className="num">{r.sql_fee === null ? '—' : money(r.sql_fee)}</td><td className="num">{r.win_fee === null ? '—' : money(r.win_fee)}</td><td><span className={`badge ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span></td><td className="muted">{r.notes}</td></tr>)}</tbody>
            </table>
            <div className="form-actions"><button className="btn primary" disabled={busy} onClick={commit}>Import {preview.rows.length} outcomes</button></div>
          </div>
        )}
      </div>
    </div>
  )
}

// ---------- page ----------

export function OutcomesPage() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  const view = params.get('view') === 'statement' ? 'statement' : 'list'
  const clientId = params.get('client') ?? ''
  const month = params.get('month') ?? ''
  const status = params.get('status') ?? ''
  const kind = params.get('kind') ?? ''
  const [q, setQ] = useState('')
  const dq = useDebounced(q)
  const clients = useQuery(() => api.get<{ items: OutcomeClient[] }>('/api/outcomes/clients').then((r) => r.items), [])
  const list = useQuery(() => api.get<Paged<Outcome>>(`/api/outcomes${qs({ client_id: clientId, month, status, kind, q: dq, limit: 500 })}`), [clientId, month, status, kind, dq])
  const statementMonth = month || thisMonth()
  const statement = useQuery(() => (view === 'statement' ? api.get<OutcomeStatement>(`/api/outcomes/statement${qs({ month: statementMonth, client_id: clientId })}`) : Promise.resolve(null)), [view, statementMonth, clientId])
  const [editing, setEditing] = useState<Outcome | null>(null)
  const [terms, setTerms] = useState<{ id: string; name: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const refreshAll = () => { void clients.refresh(); void list.refresh(); if (view === 'statement') void statement.refresh() }
  const current = useMemo(() => (clients.data ?? []).find((c) => c.id === clientId) ?? null, [clients.data, clientId])
  const items = list.data?.items ?? []
  const totals = items.reduce((t, o) => (o.status === 'declined' ? t : { sql: t.sql + (o.sql_at ? 1 : 0), win: t.win + (o.won_at ? 1 : 0), lcv: t.lcv + (o.won_at ? Number(o.lcv_accepted ?? o.lcv_reported ?? 0) : 0), fees: t.fees + Number(o.sql_fee) + Number(o.win_fee) }), { sql: 0, win: 0, lcv: 0, fees: 0 })
  return (
    <>
      <div className="topbar">
        <h1>Outcomes</h1>
        <span className="muted small" style={{ marginLeft: 8 }}>SQLs and wins we produce for clients · not part of the Ecolens pipeline</span>
        <div className="right row" style={{ gap: 8 }}>
          <div className="seg"><button className={view === 'list' ? 'active' : ''} onClick={() => setParam('view', null)}>Outcomes</button><button className={view === 'statement' ? 'active' : ''} onClick={() => setParam('view', 'statement')}>Monthly statement</button></div>
          {isAdmin && <button className="btn" onClick={() => setAdding(true)}>+ Client</button>}
        </div>
      </div>
      <div className="content">
        <div className="toolbar">
          <select className="select" value={clientId} onChange={(e) => setParam('client', e.target.value)}>
            <option value="">All clients</option>
            {(clients.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.outcome_count})</option>)}
          </select>
          <input className="input" type="month" value={month} onChange={(e) => setParam('month', e.target.value)} style={{ width: 170 }} title="Billing month" />
          {view === 'list' && (
            <>
              <select className="select" value={kind} onChange={(e) => setParam('kind', e.target.value)}><option value="">SQLs and wins</option><option value="sql">SQLs</option><option value="win">Wins</option></select>
              <select className="select" value={status} onChange={(e) => setParam('status', e.target.value)}><option value="">Any status</option>{OUTCOME_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
              <input className="input" placeholder="Search customer, partner, product, notes" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} />
            </>
          )}
          {current && (
            <span className="row small muted" style={{ gap: 8, marginLeft: 'auto' }}>
              Terms: {current.sql_fee === null ? <span className="error">not set</span> : <>{money(current.sql_fee)} per SQL · {current.win_pct}% per win</>}
              {isAdmin && <button className="btn sm" onClick={() => setTerms({ id: current.id, name: current.name })}>Edit terms</button>}
            </span>
          )}
        </div>

        {clients.data && !clients.data.length && (
          <div className="card pad" style={{ marginBottom: 16 }}>
            <strong>No clients yet.</strong> <span className="muted">Click + Client, pick the company you work for (for example Fazeshift), set its SQL fee and win percentage, then log outcomes or import its Outcome Tracking workbook.</span>
          </div>
        )}

        {view === 'list' && (
          <>
            {(clients.data?.length ?? 0) > 0 && <QuickAdd clients={clients.data ?? []} defaultClient={clientId} onAdded={refreshAll} />}
            <div className="card">
              <div className="card-h"><h2>{current ? current.name : 'All clients'}</h2><span className="muted small right">{items.length} outcomes · {totals.sql} SQLs · {totals.win} wins · {money(totals.lcv)} LCV · fees {money(totals.fees)}</span></div>
              <table className="table">
                <thead><tr><th>Month</th>{!clientId && <th>Client</th>}<th>Customer</th><th>Came through</th><th>Product</th><th>Type</th><th>SQL</th><th>Win / lost</th><th className="num">LCV</th><th className="num">SQL fee</th><th className="num">Win fee</th><th>Status</th><th>Decided</th></tr></thead>
                <tbody>
                  {items.map((o) => (
                    <tr key={o.id} onClick={() => setEditing(o)} style={{ cursor: 'pointer' }}>
                      <td>{o.period.slice(0, 7)}</td>
                      {!clientId && <td>{o.client_name}</td>}
                      <td><strong>{o.customer_name}</strong>{o.notes && <div className="small muted truncate" style={{ maxWidth: 260 }}>{o.notes}</div>}</td>
                      <td>{o.partner_company_id ? <Link to={`/vars/${o.partner_company_id}`} onClick={(e) => e.stopPropagation()}>{o.partner_record_name}</Link> : o.partner_name ?? '—'}</td>
                      <td>{o.product ?? '—'}</td>
                      <td><span className="badge">{kindOf(o)}</span></td>
                      <td>{fmtDate(o.sql_at)}</td>
                      <td>{o.won_at ? fmtDate(o.won_at) : o.lost_at ? <span className="muted">lost {fmtDate(o.lost_at)}</span> : '—'}</td>
                      <td className="num">{o.lcv_accepted !== null && o.lcv_accepted !== o.lcv_reported ? <><span className="muted" style={{ textDecoration: 'line-through' }}>{money(o.lcv_reported)}</span> {money(o.lcv_accepted)}</> : o.lcv_reported === null ? '—' : money(o.lcv_reported)}</td>
                      <td className="num">{Number(o.sql_fee) ? money(o.sql_fee) : '—'}</td>
                      <td className="num">{Number(o.win_fee) ? money(o.win_fee) : '—'}{o.fees_manual && <span className="muted small" title="typed by hand"> ✎</span>}</td>
                      <td><span className={`badge ${STATUS_CLASS[o.status]}`}>{STATUS_LABEL[o.status]}</span></td>
                      <td className="small muted">{o.decided_by ? `${o.decided_by}${o.decided_at ? ` · ${fmtDate(o.decided_at)}` : ''}` : ''}</td>
                    </tr>
                  ))}
                  {list.data && !items.length && <tr><td colSpan={13} className="empty">No outcomes match.</td></tr>}
                </tbody>
              </table>
            </div>
            {isAdmin && (clients.data?.length ?? 0) > 0 && <ImportCard clients={clients.data ?? []} onDone={refreshAll} />}
          </>
        )}

        {view === 'statement' && statement.data && (
          <>
            <div className="card" style={{ marginBottom: 16 }}>
              <div className="card-h"><h2>Statement for {new Date(`${statementMonth}-15`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2><span className="muted small right">accepted and adjusted outcomes billed this month <a className="btn sm" style={{ marginLeft: 8 }} href={`/api/outcomes/statement.csv${qs({ month: statementMonth, client_id: clientId })}`} download>⤓ CSV</a></span></div>
              <table className="table">
                <thead><tr><th>Client</th><th className="num">SQLs</th><th className="num">Wins</th><th className="num">LCV won</th><th className="num">SQL fees</th><th className="num">Win fees</th><th className="num">Total due</th><th className="num">Declined</th></tr></thead>
                <tbody>
                  {statement.data.clients.map((c) => <tr key={c.client_id}><td><Link to={`/outcomes?client=${c.client_id}&month=${statementMonth}`}>{c.client_name}</Link></td><td className="num">{c.sql_count}</td><td className="num">{c.win_count}</td><td className="num">{money(c.lcv)}</td><td className="num">{money(c.sql_fees)}</td><td className="num">{money(c.win_fees)}</td><td className="num"><strong>{money(c.total)}</strong></td><td className="num muted">{c.declined || ''}</td></tr>)}
                  {!statement.data.clients.length && <tr><td colSpan={8} className="empty">Nothing billed in this month.</td></tr>}
                  {statement.data.clients.length > 1 && <tr><td><strong>Total</strong></td><td className="num">{statement.data.clients.reduce((s, c) => s + c.sql_count, 0)}</td><td className="num">{statement.data.clients.reduce((s, c) => s + c.win_count, 0)}</td><td className="num">{money(statement.data.clients.reduce((s, c) => s + c.lcv, 0))}</td><td className="num">{money(statement.data.clients.reduce((s, c) => s + c.sql_fees, 0))}</td><td className="num">{money(statement.data.clients.reduce((s, c) => s + c.win_fees, 0))}</td><td className="num"><strong>{money(statement.data.clients.reduce((s, c) => s + c.total, 0))}</strong></td><td /></tr>}
                </tbody>
              </table>
            </div>
            <div className="card">
              <div className="card-h"><h2>Lines</h2><span className="muted small right">click a line to edit it</span></div>
              <table className="table">
                <thead><tr><th>Client</th><th>Customer</th><th>Came through</th><th>Type</th><th>Date</th><th className="num">LCV</th><th className="num">SQL fee</th><th className="num">Win fee</th><th>Status</th></tr></thead>
                <tbody>
                  {statement.data.items.map((o) => <tr key={o.id} onClick={() => setEditing(o)} style={{ cursor: 'pointer' }}><td>{o.client_name}</td><td>{o.customer_name}</td><td>{o.partner_record_name ?? o.partner_name ?? '—'}</td><td><span className="badge">{kindOf(o)}</span></td><td>{fmtDate(o.won_at ?? o.sql_at ?? o.lost_at)}</td><td className="num">{money(o.lcv_accepted ?? o.lcv_reported)}</td><td className="num">{Number(o.sql_fee) ? money(o.sql_fee) : '—'}</td><td className="num">{Number(o.win_fee) ? money(o.win_fee) : '—'}</td><td><span className={`badge ${STATUS_CLASS[o.status]}`}>{STATUS_LABEL[o.status]}</span></td></tr>)}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {editing && <OutcomeModal outcome={editing} clients={clients.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refreshAll() }} />}
      {terms && <TermsModal client={terms} onClose={() => setTerms(null)} onSaved={() => { setTerms(null); refreshAll() }} />}
      {adding && (
        <Modal title="Add a client" onClose={() => setAdding(false)}>
          <p className="small muted" style={{ marginBottom: 10 }}>Pick the company Ecolens works for. You will set its fee terms next.</p>
          <CompanyPicker value={null} onChange={(id, c) => { if (id && c) { setAdding(false); setTerms({ id, name: c.name }); setParam('client', id) } }} />
          <div className="form-actions"><button className="btn" onClick={() => setAdding(false)}>Cancel</button></div>
        </Modal>
      )}
      {clients.data && !clients.data.length && !isAdmin && <div className="muted small" style={{ padding: 16 }}>An admin needs to add the first client.</div>}
    </>
  )
}
