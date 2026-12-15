import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, qs } from '../api'
import { fmtDateTime, money } from '../format'
import { useQuery } from '../hooks'
import { ActivityComposer } from '../components/ActivityComposer'
import { ContactForm, DealForm } from '../components/Forms'
import { Timeline } from '../components/Timeline'
import { useAuth } from '../auth'
import { Avatar, ConfirmButton, Field, Modal, useToast } from '../components/ui'
import type { Activity, AuditEntry, Contact, Deal, Paged, TimelineItem } from '../../shared/types'
import { INFLUENCE_LABEL } from '../../shared/types'

export function ContactDetail() {
  const { id } = useParams()
  const toast = useToast()
  const contact = useQuery(() => api.get<Contact>(`/api/contacts/${id}`), [id])
  const deals = useQuery(() => api.get<Paged<Deal>>(`/api/deals${qs({ contact_id: id, sort: 'updated_at', dir: 'desc', limit: 100 })}`), [id])
  const activities = useQuery(() => api.get<Paged<Activity>>(`/api/activities${qs({ contact_id: id, limit: 200 })}`), [id])
  const audit = useQuery(() => api.get<{ items: AuditEntry[] }>(`/api/audit${qs({ entity_type: 'contact', entity_id: id, limit: 100 })}`), [id])
  const [editing, setEditing] = useState(false)
  const [newDeal, setNewDeal] = useState(false)
  const [flagging, setFlagging] = useState(false)
  const [note, setNote] = useState('')
  const navigate = useNavigate()
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const c = contact.data
  const refreshAll = () => { contact.refresh(); activities.refresh(); audit.refresh(); deals.refresh() }
  const archive = async () => {
    if (!c) return
    await api.post(`/api/contacts/${c.id}/archive${c.archived_at ? '?restore=true' : ''}`)
    toast(c.archived_at ? 'Restored' : 'Archived')
    refreshAll()
  }
  const flag = async () => {
    if (!c) return
    try {
      await api.post(`/api/contacts/${c.id}/review`, { note: note.trim() || null })
      toast('Flagged for admin review')
      setFlagging(false); setNote('')
      refreshAll()
    } catch (e) { toast((e as Error).message, 'error') }
  }
  const keep = async () => {
    if (!c) return
    await api.delete(`/api/contacts/${c.id}/review`)
    toast('Review cleared')
    refreshAll()
  }
  const remove = async () => {
    if (!c) return
    try {
      await api.delete(`/api/contacts/${c.id}`)
      toast('Contact deleted')
      navigate('/contacts')
    } catch (e) { toast((e as Error).message, 'error') }
  }
  if (contact.error) return <div className="content"><div className="error-box">{contact.error}</div></div>
  if (!c) return <div className="content muted">Loading…</div>
  const items: TimelineItem[] = [
    ...(activities.data?.items ?? []).map((a) => ({ kind: 'activity' as const, at: a.created_at, activity: a })),
    ...(audit.data?.items ?? []).map((a) => ({ kind: 'audit' as const, at: a.created_at, audit: a })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1))
  return (
    <>
      <div className="topbar">
        <div className="grow">
          <div className="small muted"><Link to="/contacts">Contacts</Link></div>
          <h1 className="row"><Avatar name={`${c.first_name} ${c.last_name}`} size="lg" /> {c.first_name} {c.last_name} {c.archived_at && <span className="badge warn">archived</span>}{c.review_requested_at && <span className="badge warn" title={c.review_note ?? undefined}>⚑ review requested</span>}</h1>
          {c.review_requested_at && <div className="small muted">Flagged by {c.review_requested_by_name ?? 'someone'} {fmtDateTime(c.review_requested_at)}{c.review_note ? <> · “{c.review_note}”</> : ''}{isAdmin && <> · <Link to="/settings#contact-review">open the review queue</Link></>}</div>}
        </div>
        <button className="btn" onClick={() => setNewDeal(true)}>+ Deal</button>
        <button className="btn" onClick={() => setEditing(true)}>Edit</button>
        <ConfirmButton className="btn" label={c.archived_at ? 'Restore' : 'Archive'} onConfirm={archive} />
        {!c.review_requested_at && <button className="btn" onClick={() => setFlagging(true)} title="Ask an admin to look at this contact (duplicate, left the company, junk…)">⚑ Flag for review</button>}
        {isAdmin && c.review_requested_at && <ConfirmButton className="btn" label="Keep" confirmLabel="Clear the flag?" onConfirm={keep} />}
        {isAdmin && <ConfirmButton className="btn danger" label="Delete" confirmLabel={`Delete for good? ${(deals.data?.items.length ?? 0)} deals and ${(activities.data?.items.length ?? 0)} activities lose the link.`} onConfirm={remove} />}
      </div>
      {flagging && (
        <Modal title="Flag for admin review" onClose={() => setFlagging(false)}>
          <p className="muted small" style={{ marginTop: 0 }}>Tell the admin what to do: duplicate of someone, left the company, wrong person, junk… The contact stays as is until an admin keeps, archives or deletes it.</p>
          <Field label="Note (optional)"><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Duplicate of Jane Doe at Acme" autoFocus /></Field>
          <div className="form-actions"><button className="btn" onClick={() => setFlagging(false)}>Cancel</button><button className="btn primary" onClick={flag}>Flag</button></div>
        </Modal>
      )}
      <div className="content detail-layout">
        <div className="grid">
          <ActivityComposer contactId={c.id} companyId={c.company_id ?? undefined} onCreated={refreshAll} />
          <div className="card">
            <div className="card-h"><h2>Timeline</h2></div>
            <div className="card-b" style={{ paddingTop: 4 }}><Timeline items={items} onChanged={refreshAll} showDeal /></div>
          </div>
        </div>
        <div className="grid">
          <div className="card">
            <div className="card-h"><h2>Details</h2></div>
            <div className="card-b">
              <dl className="kv">
                <dt>Title</dt><dd>{c.title ?? '—'}{c.department ? <span className="muted"> · {c.department}</span> : ''}</dd>
                <dt>Reports to</dt><dd>{c.reports_to_id ? <Link to={`/contacts/${c.reports_to_id}`}>{c.reports_to_name}</Link> : '—'}{(c.report_count ?? 0) > 0 && <span className="muted small"> · {c.report_count} direct report{c.report_count === 1 ? '' : 's'}</span>}</dd>
                <dt>Buying role</dt><dd>{c.influence ? INFLUENCE_LABEL[c.influence] : '—'}</dd>
                <dt>Company</dt><dd>{c.company_id ? <Link to={`/companies/${c.company_id}`}>{c.company_name}</Link> : '—'}</dd>
                <dt>Email</dt><dd>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—'}</dd>
                <dt>Phone</dt><dd>{c.phone ?? '—'}</dd>
                <dt>Owner</dt><dd>{c.owner_name ?? 'Unassigned'}</dd>
                <dt>Created</dt><dd>{fmtDateTime(c.created_at)}</dd>
                <dt>Updated</dt><dd>{fmtDateTime(c.updated_at)}</dd>
              </dl>
              {c.notes && <p className="small" style={{ marginTop: 12, whiteSpace: 'pre-wrap' }}>{c.notes}</p>}
            </div>
          </div>
          <div className="card">
            <div className="card-h"><h2>Deals</h2><span className="muted small right">{deals.data?.total ?? 0}</span></div>
            <div className="card-b" style={{ padding: 0 }}>
              {(deals.data?.items ?? []).map((d) => (
                <Link key={d.id} to={`/deals/${d.id}`} className="row" style={{ padding: '8px 16px', borderBottom: '1px solid var(--border)', color: 'inherit' }}>
                  <span className="grow truncate">{d.title}</span>
                  <span className={`badge ${d.stage_kind === 'won' ? 'good' : d.stage_kind === 'lost' ? 'danger' : ''}`}>{d.stage_name}</span>
                  <span className="mono">{money(d.amount, d.currency)}</span>
                </Link>
              ))}
              {!deals.data?.items.length && <div className="empty small">No deals</div>}
            </div>
          </div>
        </div>
      </div>
      {editing && <ContactForm initial={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refreshAll() }} />}
      {newDeal && <DealForm defaults={{ contact_id: c.id, contact_name: `${c.first_name} ${c.last_name}`, company_id: c.company_id, company_name: c.company_name }} onClose={() => setNewDeal(false)} onSaved={() => { setNewDeal(false); refreshAll() }} />}
    </>
  )
}
