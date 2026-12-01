import { useState } from 'react'
import { api, qs } from '../api'
import { useAuth } from '../auth'
import { fmtDateTime, relative } from '../format'
import { useQuery } from '../hooks'
import { useToast } from './ui'
import { ACTIVITY_ICON } from './Timeline'
import { OwnerSelect } from './Pickers'
import type { Activity, Paged } from '../../shared/types'

const atNineIn = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.toISOString() }

/** Open tasks and meetings on a deal, with a one-line way to add the next one. */
export function NextSteps({ dealId, contactId, companyId, onChanged }: { dealId: string; contactId?: string | null; companyId?: string | null; onChanged: () => void }) {
  const toast = useToast()
  const { user } = useAuth()
  const open = useQuery(() => api.get<Paged<Activity>>(`/api/activities${qs({ deal_id: dealId, status: 'open', sort: 'due_at', dir: 'asc', limit: 50 })}`), [dealId])
  const [subject, setSubject] = useState('')
  const [type, setType] = useState<'task' | 'call' | 'email' | 'meeting'>('task')
  const [when, setWhen] = useState<'1' | '2' | '7' | '14' | 'date'>('2')
  const [date, setDate] = useState('')
  const [ownerId, setOwnerId] = useState<string | null>(user?.id ?? null)
  const [busy, setBusy] = useState(false)
  const refresh = () => { void open.refresh(); onChanged() }
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim()) return
    setBusy(true)
    try {
      const due = when === 'date' ? (date ? new Date(`${date}T09:00:00`).toISOString() : null) : atNineIn(Number(when))
      if (!due) throw new Error('Pick a date')
      await api.post('/api/activities', { type, subject: subject.trim(), due_at: due, deal_id: dealId, contact_id: contactId ?? null, company_id: companyId ?? null, owner_id: ownerId ?? user?.id })
      setSubject('')
      toast('Next step added')
      refresh()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const done = async (a: Activity) => {
    try { await api.patch(`/api/activities/${a.id}`, { completed: true }); refresh() } catch (err) { toast((err as Error).message, 'error') }
  }
  const reassign = async (a: Activity, id: string | null) => {
    try { await api.patch(`/api/activities/${a.id}`, { owner_id: id }); toast(id ? 'Reassigned' : 'Unassigned'); refresh() } catch (err) { toast((err as Error).message, 'error') }
  }
  const items = open.data?.items ?? []
  const overdue = items.filter((a) => a.due_at && new Date(a.due_at).getTime() < Date.now()).length
  return (
    <div className="card">
      <div className="card-h"><h2>Next Steps</h2><span className={`small right ${overdue ? 'error' : 'muted'}`}>{items.length ? `${items.length} open${overdue ? ` · ${overdue} overdue` : ''}` : 'nothing scheduled'}</span></div>
      <div className="card-b" style={{ paddingTop: 8 }}>
        {items.map((a) => {
          const late = a.due_at && new Date(a.due_at).getTime() < Date.now()
          return (
            <div key={a.id} className="row" style={{ gap: 10, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
              <input type="checkbox" checked={false} onChange={() => done(a)} title="Mark done" style={{ cursor: 'pointer' }} />
              <span className="ico">{ACTIVITY_ICON[a.type]}</span>
              <span className="grow">{a.subject}</span>
              <span className="ns-owner" title="Who owns this step"><OwnerSelect value={a.owner_id} onChange={(id) => reassign(a, id)} className="select sm" /></span>
              <span className={`flag ${late ? 'danger' : 'warn'}`} title={fmtDateTime(a.due_at)}>{late ? 'overdue' : 'due'} {relative(a.due_at)}</span>
            </div>
          )
        })}
        {open.data && !items.length && <div className="muted small" style={{ padding: '4px 0 8px' }}>No next step. Add one so the deal does not go stale.</div>}
        <form className="row wrap ns-form" style={{ gap: 8, marginTop: 10 }} onSubmit={add}>
          <select className="select sm" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="task">Task</option><option value="call">Call</option><option value="email">Email</option><option value="meeting">Meeting</option>
          </select>
          <input className="input sm grow" placeholder="What happens next?" value={subject} onChange={(e) => setSubject(e.target.value)} style={{ minWidth: 220 }} />
          <select className="select sm" value={when} onChange={(e) => setWhen(e.target.value as typeof when)}>
            <option value="1">Tomorrow</option><option value="2">In 2 days</option><option value="7">Next week</option><option value="14">In 2 weeks</option><option value="date">Pick a date…</option>
          </select>
          {when === 'date' && <input className="input sm" type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
          <span className="ns-owner" title="Assign to"><OwnerSelect value={ownerId} onChange={setOwnerId} className="select sm" /></span>
          <button className="btn primary sm" disabled={busy || !subject.trim()}>Add</button>
        </form>
      </div>
    </div>
  )
}
