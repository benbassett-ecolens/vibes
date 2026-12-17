import { useState } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import { fmtDateTime } from '../format'
import { useRefData } from '../refdata'
import { Avatar, ConfirmButton, Field, Modal, useToast } from '../components/ui'
import type { Contact, Pipeline, Product, Stage, User } from '../../shared/types'
import { Link } from 'react-router-dom'
import { BriefingCard, EconetCard, GoogleCard, LogInbox, SlackCard } from '../components/Integrations'
import { ImportCard } from '../components/ImportCard'
import { LinkCard } from '../components/LinkCard'
import { PRICING_LABEL } from '../../shared/pricing'
import { useQuery } from '../hooks'

const FORECAST = ['pipeline', 'best_case', 'commit', 'closed', 'omitted'] as const

function StageEditor({ pipeline, stage, onClose }: { pipeline: Pipeline; stage?: Stage; onClose: () => void }) {
  const { refresh } = useRefData()
  const toast = useToast()
  const [form, setForm] = useState({
    name: stage?.name ?? '',
    probability: stage?.probability ?? 50,
    kind: stage?.kind ?? 'open',
    forecast_category: stage?.forecast_category ?? 'pipeline',
    rot_after_days: stage?.rot_after_days?.toString() ?? '',
    color: stage?.color ?? '#2a78d6',
  })
  const [error, setError] = useState<string | null>(null)
  const set = (p: Partial<typeof form>) => setForm((f) => ({ ...f, ...p }))
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const body = { name: form.name, probability: Number(form.probability), kind: form.kind, forecast_category: form.forecast_category, rot_after_days: form.rot_after_days === '' ? null : Number(form.rot_after_days), color: form.color }
    try {
      if (stage) await api.patch(`/api/pipelines/${pipeline.id}/stages/${stage.id}`, body)
      else await api.post(`/api/pipelines/${pipeline.id}/stages`, body)
      toast('Saved')
      await refresh()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  return (
    <Modal title={stage ? `Edit stage: ${stage.name}` : `New stage in ${pipeline.name}`} onClose={onClose} width={520}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="Name" span2><input className="input" required autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="Type">
            <select className="select" value={form.kind} onChange={(e) => set({ kind: e.target.value as Stage['kind'], probability: e.target.value === 'won' ? 100 : e.target.value === 'lost' ? 0 : form.probability, forecast_category: e.target.value === 'won' ? 'closed' : e.target.value === 'lost' ? 'omitted' : form.forecast_category })}>
              <option value="open">Open</option><option value="won">Closed won</option><option value="lost">Closed lost</option>
            </select>
          </Field>
          <Field label="Win probability %"><input className="input" type="number" min={0} max={100} value={form.probability} disabled={form.kind !== 'open'} onChange={(e) => set({ probability: Number(e.target.value) })} /></Field>
          <Field label="Forecast category">
            <select className="select" value={form.forecast_category} onChange={(e) => set({ forecast_category: e.target.value as Stage['forecast_category'] })}>
              {FORECAST.map((f) => <option key={f} value={f}>{f.replace('_', ' ')}</option>)}
            </select>
          </Field>
          <Field label="Rot after (days idle)"><input className="input" type="number" min={1} placeholder="off" value={form.rot_after_days} disabled={form.kind !== 'open'} onChange={(e) => set({ rot_after_days: e.target.value })} /></Field>
          <Field label="Colour"><input className="input" type="color" value={form.color} onChange={(e) => set({ color: e.target.value })} style={{ height: 36, padding: 2 }} /></Field>
        </div>
        {error && <p className="error" style={{ marginTop: 10 }}>{error}</p>}
        <div className="form-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Save</button></div>
      </form>
    </Modal>
  )
}

function PipelineCard({ p, isAdmin }: { p: Pipeline; isAdmin: boolean }) {
  const { refresh, pipelines } = useRefData()
  const toast = useToast()
  const [editing, setEditing] = useState<Stage | 'new' | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(p.name)
  const [dragId, setDragId] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>, msg = 'Saved') => {
    try {
      await fn()
      toast(msg)
      await refresh()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  const reorder = (fromId: string, toId: string) => {
    if (fromId === toId) return
    const ids = p.stages.map((s) => s.id)
    const from = ids.indexOf(fromId)
    const to = ids.indexOf(toId)
    ids.splice(from, 1)
    ids.splice(to, 0, fromId)
    run(() => api.post(`/api/pipelines/${p.id}/stages/reorder`, { stage_ids: ids }), 'Reordered')
  }
  return (
    <div className="card">
      <div className="card-h">
        {renaming ? (
          <form className="row grow" onSubmit={(e) => { e.preventDefault(); run(() => api.patch(`/api/pipelines/${p.id}`, { name })).then(() => setRenaming(false)) }}>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <button className="btn sm primary">Save</button><button type="button" className="btn sm" onClick={() => setRenaming(false)}>Cancel</button>
          </form>
        ) : (
          <h2 className="grow">{p.name} {p.is_default && <span className="badge brand">default</span>}</h2>
        )}
        {isAdmin && !renaming && (
          <>
            {!p.is_default && <button className="btn sm" onClick={() => run(() => api.patch(`/api/pipelines/${p.id}`, { is_default: true }))}>Make default</button>}
            <button className="btn sm" onClick={() => setRenaming(true)}>Rename</button>
            <button className="btn sm primary" onClick={() => setEditing('new')}>+ Stage</button>
            {!p.is_default && pipelines.length > 1 && <ConfirmButton label="Delete" onConfirm={() => run(() => api.delete(`/api/pipelines/${p.id}`), 'Deleted')} />}
          </>
        )}
      </div>
      <div className="card-b">
        <div className="stage-row muted small" style={{ borderBottom: '1px solid var(--border)' }}><span /><span>Stage</span><span>Type</span><span>Probability</span><span>Forecast</span><span>Rots after</span><span /><span /></div>
        {p.stages.map((s) => (
          <div
            key={s.id}
            className="stage-row"
            draggable={isAdmin}
            onDragStart={() => setDragId(s.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => { if (dragId) reorder(dragId, s.id); setDragId(null) }}
          >
            <span className="handle" title="Drag to reorder">{isAdmin ? '⋮⋮' : ''}</span>
            <span><span className="color-dot" style={{ background: s.color }} />{s.name}</span>
            <span><span className={`badge ${s.kind === 'won' ? 'good' : s.kind === 'lost' ? 'danger' : ''}`}>{s.kind}</span></span>
            <span>{s.probability}%</span>
            <span className="muted">{s.forecast_category.replace('_', ' ')}</span>
            <span className="muted">{s.rot_after_days ? `${s.rot_after_days}d` : '—'}</span>
            <span>{isAdmin && <button className="btn sm ghost" onClick={() => setEditing(s)}>Edit</button>}</span>
            <span>{isAdmin && <ConfirmButton className="btn sm ghost" label="✕" confirmLabel="Sure?" onConfirm={() => run(() => api.delete(`/api/pipelines/${p.id}/stages/${s.id}`), 'Stage deleted')} />}</span>
          </div>
        ))}
      </div>
      {editing && <StageEditor pipeline={p} stage={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Admin-managed list of business units: rename in place, add, remove (removal clears the unit from products and deals). */
function BusinessUnitsCard({ isAdmin }: { isAdmin: boolean }) {
  const toast = useToast()
  const { businessUnits, refresh } = useRefData()
  const [newName, setNewName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const run = async (fn: () => Promise<unknown>, msg = 'Saved') => {
    try {
      await fn()
      toast(msg)
      await refresh()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  const rename = async () => {
    if (!editing) return
    const name = editing.name.trim()
    const cur = businessUnits.find((b) => b.id === editing.id)
    setEditing(null)
    if (!name || !cur || name === cur.name) return
    await run(() => api.patch(`/api/business-units/${editing.id}`, { name }), 'Renamed')
  }
  return (
    <div className="card">
      <div className="card-h"><h2>Business units</h2><span className="muted small right">products map to a unit; deals follow their first mapped product</span></div>
      <div className="card-b">
        {businessUnits.map((b) => (
          <div key={b.id} className="row" style={{ padding: '4px 0' }}>
            {editing?.id === b.id ? (
              <input className="input sm grow" autoFocus value={editing.name} onChange={(e) => setEditing({ id: b.id, name: e.target.value })} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setEditing(null) }} />
            ) : (
              <span className="grow">{b.name} <span className="muted small">· {b.products_count ?? 0} product{b.products_count === 1 ? '' : 's'} · {b.deals_count ?? 0} deal{b.deals_count === 1 ? '' : 's'}</span></span>
            )}
            {isAdmin && editing?.id !== b.id && <button className="btn sm ghost" onClick={() => setEditing({ id: b.id, name: b.name })}>Rename</button>}
            {isAdmin && <ConfirmButton className="btn sm ghost" label="✕" confirmLabel={(b.products_count ?? 0) + (b.deals_count ?? 0) > 0 ? `Remove and clear from ${b.products_count} products / ${b.deals_count} deals?` : 'Remove?'} onConfirm={() => run(() => api.delete(`/api/business-units/${b.id}`), 'Removed')} />}
          </div>
        ))}
        {!businessUnits.length && <div className="muted small">No business units yet.</div>}
        {isAdmin && (
          <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (newName.trim()) run(() => api.post('/api/business-units', { name: newName.trim() }), 'Added').then(() => setNewName('')) }}>
            <input className="input sm" placeholder="Add a business unit" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn sm">Add</button>
          </form>
        )}
      </div>
    </div>
  )
}

function ProductsCard({ isAdmin }: { isAdmin: boolean }) {
  const toast = useToast()
  const { businessUnits, unitName } = useRefData()
  const products = useQuery(() => api.get<{ items: Product[] }>('/api/products?all=true'), [])
  const [form, setForm] = useState({ name: '', pricing_type: 'one_time' as Product['pricing_type'], unit_price: '', business_unit: '' })
  const run = async (fn: () => Promise<unknown>, msg = 'Saved') => {
    try {
      await fn()
      toast(msg)
      await products.refresh()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  return (
    <div className="card">
      <div className="card-h"><h2>Products</h2><span className="muted small right">add to deals to price them; deal amount becomes the sum of lines</span></div>
      <table className="table">
        <thead><tr><th>Product</th><th>Business unit</th><th>Pricing</th><th className="num">Default price</th><th>Status</th>{isAdmin && <th />}</tr></thead>
        <tbody>
          {(products.data?.items ?? []).map((p) => (
            <tr key={p.id}>
              <td><strong>{p.name}</strong>{p.description && <div className="muted small">{p.description}</div>}</td>
              <td>{isAdmin ? (
                <select className="select sm" value={p.business_unit ?? ''} onChange={(e) => run(() => api.patch(`/api/products/${p.id}`, { business_unit: e.target.value || null }), 'Business unit saved')}>
                  <option value="">— not mapped —</option>
                  {businessUnits.map((u) => <option key={u.key} value={u.key}>{u.name}</option>)}
                </select>
              ) : p.business_unit ? unitName(p.business_unit) : <span className="muted">—</span>}</td>
              <td>{isAdmin ? (
                <select className="select sm" value={p.pricing_type} onChange={(e) => run(() => api.patch(`/api/products/${p.id}`, { pricing_type: e.target.value }))}>
                  {(Object.keys(PRICING_LABEL) as Product['pricing_type'][]).map((k) => <option key={k} value={k}>{PRICING_LABEL[k]}</option>)}
                </select>
              ) : PRICING_LABEL[p.pricing_type]}</td>
              <td className="num">{isAdmin ? <input className="input sm" type="number" step="0.01" min={0} defaultValue={p.unit_price} style={{ width: 110 }} onBlur={(e) => Number(e.target.value) !== p.unit_price && run(() => api.patch(`/api/products/${p.id}`, { unit_price: Number(e.target.value) }))} /> : p.unit_price}{p.pricing_type === 'percent' && <span className="muted small"> %</span>}</td>
              <td>{p.is_active ? <span className="badge good">active</span> : <span className="badge">inactive</span>}</td>
              {isAdmin && <td className="row"><button className="btn ghost sm" onClick={() => run(() => api.patch(`/api/products/${p.id}`, { is_active: !p.is_active }))}>{p.is_active ? 'Deactivate' : 'Activate'}</button><ConfirmButton className="btn ghost sm" label="✕" confirmLabel="Delete?" onConfirm={() => run(() => api.delete(`/api/products/${p.id}`), 'Deleted')} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
      {isAdmin && (
        <form className="row wrap" style={{ padding: 12, borderTop: '1px solid var(--border)' }} onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) run(() => api.post('/api/products', { name: form.name.trim(), pricing_type: form.pricing_type, unit_price: Number(form.unit_price) || 0, business_unit: form.business_unit || null }), 'Product added').then(() => setForm({ name: '', pricing_type: 'one_time', unit_price: '', business_unit: '' })) }}>
          <input className="input sm" placeholder="New product name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} style={{ width: 220 }} />
          <select className="select sm" value={form.pricing_type} onChange={(e) => setForm({ ...form, pricing_type: e.target.value as Product['pricing_type'] })} style={{ width: 'auto' }}>
            {(Object.keys(PRICING_LABEL) as Product['pricing_type'][]).map((k) => <option key={k} value={k}>{PRICING_LABEL[k]}</option>)}
          </select>
          <select className="select sm" value={form.business_unit} onChange={(e) => setForm({ ...form, business_unit: e.target.value })} style={{ width: 'auto' }} title="Business unit">
            <option value="">Business unit…</option>
            {businessUnits.map((u) => <option key={u.key} value={u.key}>{u.name}</option>)}
          </select>
          <input className="input sm" type="number" step="0.01" min={0} placeholder="Default price" value={form.unit_price} onChange={(e) => setForm({ ...form, unit_price: e.target.value })} style={{ width: 120 }} />
          <button className="btn sm primary">Add product</button>
        </form>
      )}
    </div>
  )
}

function VersionLine() {
  const v = useQuery(() => api.get<{ version: string }>('/api/health'), [])
  return <div className="small muted" style={{ textAlign: 'right' }}>Build {v.data?.version ?? '…'}</div>
}

function DangerZone() {
  const toast = useToast()
  const { refresh } = useRefData()
  const preview = useQuery(() => api.get<Record<string, number>>('/api/admin/reset/preview'), [])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const p = preview.data
  return (
    <div className="card" style={{ borderColor: 'var(--danger-border, #f0c3c3)' }}>
      <div className="card-h"><h2 style={{ color: 'var(--danger)' }}>Start fresh</h2><span className="muted small right">admins only · cannot be undone</span></div>
      <div className="card-b">
        <p className="small" style={{ marginBottom: 8 }}>
          Removes <strong>every deal, company, contact and activity</strong> (including synced emails and meetings) and the unmatched-sender list, and rewinds the Gmail/Calendar sync so it re-reads the last 30 days against the clean slate.
          Keeps users, pipelines, stages, products, lost reasons, ignored domains, Google and Slack connections, and the audit log.
        </p>
        {p && <p className="small muted" style={{ marginBottom: 10 }}>Currently: {p.deals} deals · {p.companies} companies · {p.contacts} contacts · {p.activities} activities · {p.unmatched} unmatched senders</p>}
        <div className="row wrap">
          <input className="input sm" placeholder='Type RESET to enable' value={text} onChange={(e) => setText(e.target.value)} style={{ width: 200 }} />
          <button className="btn danger sm" disabled={text !== 'RESET' || busy} onClick={async () => {
            setBusy(true)
            try {
              const r = await api.post<{ removed: Record<string, number> }>('/api/admin/reset', { confirm: 'RESET' })
              toast(`Removed ${r.removed.deals} deals, ${r.removed.companies} companies, ${r.removed.contacts} contacts, ${r.removed.activities} activities`)
              setText('')
              await refresh()
              await preview.refresh()
            } catch (e) {
              toast((e as Error).message, 'error')
            } finally {
              setBusy(false)
            }
          }}>Delete all deals, companies, contacts and activities</button>
        </div>
      </div>
    </div>
  )
}

/** Admin queue of contacts that users flagged: keep (clear the flag), archive, or delete. */
function ContactReviewCard() {
  const toast = useToast()
  const queue = useQuery(() => api.get<{ items: Contact[] }>('/api/contacts/review-queue'), [])
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); toast(msg); queue.refresh() } catch (e) { toast((e as Error).message, 'error') }
  }
  const items = queue.data?.items ?? []
  return (
    <div className="card" id="contact-review">
      <div className="card-h"><h2>Contact review {items.length > 0 && <span className="badge warn">{items.length}</span>}</h2><span className="muted small">Contacts anyone flagged with “Flag for review”. Keep clears the flag; Delete is permanent and unlinks the contact from its deals and activities.</span></div>
      <div className="card-b">
        {queue.loading && !queue.data ? <div className="muted">Loading…</div> : items.length === 0 ? <div className="muted">Nothing waiting. Users can flag a contact from its page.</div> : (
          <table className="table">
            <thead><tr><th>Contact</th><th>Company</th><th>Flagged</th><th>Note</th><th className="num">Deals</th><th className="num">Activities</th><th /></tr></thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id}>
                  <td><Link to={`/contacts/${c.id}`}><strong>{c.first_name} {c.last_name}</strong></Link>{c.archived_at && <span className="badge warn" style={{ marginLeft: 6 }}>archived</span>}<div className="small muted">{c.email ?? ''}</div></td>
                  <td>{c.company_name ?? <span className="muted">—</span>}</td>
                  <td className="small">{c.review_requested_by_name ?? 'someone'}<div className="muted">{fmtDateTime(c.review_requested_at!)}</div></td>
                  <td className="small">{c.review_note ?? <span className="muted">—</span>}</td>
                  <td className="num">{c.deal_count ?? 0}</td>
                  <td className="num">{c.activity_count ?? 0}</td>
                  <td className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                    <ConfirmButton className="btn sm" label="Keep" confirmLabel="Clear flag?" onConfirm={() => act(() => api.delete(`/api/contacts/${c.id}/review`), 'Kept')} />
                    {!c.archived_at && <ConfirmButton className="btn sm" label="Archive" confirmLabel="Archive & clear?" onConfirm={() => act(async () => { await api.post(`/api/contacts/${c.id}/archive`); await api.delete(`/api/contacts/${c.id}/review`) }, 'Archived')} />}
                    <ConfirmButton className="btn sm danger" label="Delete" confirmLabel={`Delete for good? Unlinks ${c.deal_count ?? 0} deals / ${c.activity_count ?? 0} activities.`} onConfirm={() => act(() => api.delete(`/api/contacts/${c.id}`), 'Deleted')} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

export function SettingsPage() {
  const { user } = useAuth()
  const { pipelines, users, lostReasons, refresh } = useRefData()
  const toast = useToast()
  const isAdmin = user?.role === 'admin'
  const [newPipeline, setNewPipeline] = useState('')
  const [newReason, setNewReason] = useState('')
  const run = async (fn: () => Promise<unknown>, msg = 'Saved') => {
    try {
      await fn()
      toast(msg)
      await refresh()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }
  return (
    <>
      <div className="topbar"><h1>Settings</h1>{!isAdmin && <span className="badge warn">read-only · ask an admin to change these</span>}</div>
      <div className="content grid" style={{ gap: 16 }}>
        <div>
          <div className="row" style={{ marginBottom: 10 }}>
            <h2>Pipelines &amp; stages</h2>
            {isAdmin && (
              <form className="row right" onSubmit={(e) => { e.preventDefault(); if (newPipeline.trim()) run(() => api.post('/api/pipelines', { name: newPipeline.trim() }), 'Pipeline created').then(() => setNewPipeline('')) }}>
                <input className="input sm" placeholder="New pipeline name" value={newPipeline} onChange={(e) => setNewPipeline(e.target.value)} />
                <button className="btn sm primary">Add pipeline</button>
              </form>
            )}
          </div>
          <p className="muted small" style={{ marginBottom: 10 }}>Probability feeds the weighted pipeline. Forecast category groups open deals in reports (Salesforce-style). “Rots after” flags deals that sit idle in a stage with no logged activity (Pipedrive-style).</p>
          <div className="grid">{pipelines.map((p) => <PipelineCard key={p.id} p={p} isAdmin={isAdmin} />)}</div>
        </div>

        <div className="grid c2">
          <GoogleCard />
          <LogInbox />
          <SlackCard />
          <BriefingCard isAdmin={isAdmin} />
          <EconetCard isAdmin={isAdmin} />
        </div>

        <ProductsCard isAdmin={isAdmin} />
        {isAdmin && <ContactReviewCard />}
        {isAdmin && <ImportCard />}
        {isAdmin && <LinkCard />}

        <div className="grid c2">
          <BusinessUnitsCard isAdmin={isAdmin} />
          <div className="card">
            <div className="card-h"><h2>Lost reasons</h2></div>
            <div className="card-b">
              {lostReasons.map((r) => (
                <div key={r.id} className="row" style={{ padding: '4px 0' }}>
                  <span className="grow">{r.label}</span>
                  {isAdmin && <ConfirmButton className="btn sm ghost" label="✕" confirmLabel="Remove?" onConfirm={() => run(() => api.delete(`/api/lost-reasons/${r.id}`), 'Removed')} />}
                </div>
              ))}
              {isAdmin && (
                <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (newReason.trim()) run(() => api.post('/api/lost-reasons', { label: newReason.trim() }), 'Added').then(() => setNewReason('')) }}>
                  <input className="input sm" placeholder="Add a reason" value={newReason} onChange={(e) => setNewReason(e.target.value)} />
                  <button className="btn sm">Add</button>
                </form>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-h"><h2>Users</h2><span className="muted small right">anyone with an ecolens.io Google account is added on first sign-in as a member · admins can add people ahead of time and manage products, pipelines, imports and roles</span></div>
            {isAdmin && <AddUserForm onAdded={refresh} />}
            <table className="table">
              <thead><tr><th>User</th><th>Role</th><th>Last sign-in</th><th>Status</th>{isAdmin && <th />}</tr></thead>
              <tbody>
                {users.map((u: User) => (
                  <tr key={u.id}>
                    <td><span className="row"><Avatar name={u.name} src={u.picture_url} /><span><div>{u.name}</div><div className="muted small">{u.email}</div></span></span></td>
                    <td>{isAdmin && u.id !== user?.id ? (
                      <select className="select sm" value={u.role} onChange={(e) => run(() => api.patch(`/api/users/${u.id}`, { role: e.target.value }))}><option value="member">member</option><option value="admin">admin</option></select>
                    ) : <span className="badge">{u.role}</span>}</td>
                    <td className="muted small">{u.last_login_at ? fmtDateTime(u.last_login_at) : 'never'}</td>
                    <td>{u.is_active ? <span className="badge good">active</span> : <span className="badge danger">deactivated</span>}</td>
                    {isAdmin && <td>{u.id !== user?.id && <ConfirmButton className="btn sm ghost" label={u.is_active ? 'Deactivate' : 'Reactivate'} onConfirm={() => run(() => api.patch(`/api/users/${u.id}`, { is_active: !u.is_active }))} />}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {isAdmin && <DangerZone />}
        <VersionLine />
        <div className="card pad">
          <h2 style={{ marginBottom: 6 }}>Data export</h2>
          <p className="muted small" style={{ marginBottom: 10 }}>Everything is exportable as CSV, including the full audit trail and stage history (for time-in-stage analysis in a spreadsheet).</p>
          <div className="row wrap">
            {['deals', 'contacts', 'companies', 'activities', 'stage_history', 'audit_log'].map((e) => <a key={e} className="btn sm" href={`/api/export/${e}.csv`} download>⤓ {e.replace('_', ' ')}</a>)}
          </div>
        </div>
      </div>
    </>
  )
}


/** Admin-only: create a user before they sign in, so work can be assigned to them. Their Google name and photo fill in at first login. */
function AddUserForm({ onAdded }: { onAdded: () => Promise<unknown> | void }) {
  const toast = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'member' | 'admin'>('member')
  const [busy, setBusy] = useState(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const u = await api.post<User>('/api/users', { name: name.trim(), email: email.trim(), role })
      toast(`Added ${u.name} as ${u.role}`)
      setName('')
      setEmail('')
      setRole('member')
      await onAdded()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="row wrap" style={{ gap: 8, padding: '10px 16px', borderBottom: '1px solid var(--border)' }} onSubmit={submit}>
      <input className="input sm" style={{ width: 200 }} placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} required />
      <input className="input sm" style={{ width: 240 }} type="email" placeholder="name@ecolens.io" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <select className="select sm" style={{ width: 'auto' }} value={role} onChange={(e) => setRole(e.target.value as 'member' | 'admin')}><option value="member">member</option><option value="admin">admin</option></select>
      <button className="btn primary sm" disabled={busy || !name.trim() || !email.trim()}>Add user</button>
      <span className="muted small">They sign in with Google as usual; the role set here sticks.</span>
    </form>
  )
}
