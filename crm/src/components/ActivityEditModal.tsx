import { useState } from 'react'
import { api } from '../api'
import { fromLocalInputDateTime, toLocalInputDateTime } from '../format'
import { OwnerSelect } from './Pickers'
import { ConfirmButton, Field, Modal, useToast } from './ui'
import type { Activity, ActivityType } from '../../shared/types'

const TYPES: ActivityType[] = ['task', 'call', 'email', 'meeting', 'text', 'note']

/** Edit any task or logged activity: type, subject, notes, due date, assignee, done state. Synced items keep their link. */
export function ActivityEditModal({ activity, onClose, onSaved }: { activity: Activity; onClose: () => void; onSaved: () => void }) {
  const toast = useToast()
  const [type, setType] = useState<ActivityType>(activity.type)
  const [subject, setSubject] = useState(activity.subject)
  const [body, setBody] = useState(activity.body ?? '')
  const [due, setDue] = useState(toLocalInputDateTime(activity.due_at))
  const [owner, setOwner] = useState<string | null>(activity.owner_id)
  const [done, setDone] = useState(!!activity.completed_at)
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subject.trim()) return
    setBusy(true)
    try {
      await api.patch(`/api/activities/${activity.id}`, { type, subject: subject.trim(), body: body || null, due_at: due ? fromLocalInputDateTime(due) : null, owner_id: owner, completed: done })
      toast('Saved')
      onSaved()
    } catch (err) {
      toast((err as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    try { await api.delete(`/api/activities/${activity.id}`); toast('Deleted'); onSaved() } catch (err) { toast((err as Error).message, 'error') }
  }
  return (
    <Modal title={`Edit ${activity.type}`} onClose={onClose} width={560}>
      <form onSubmit={save}>
        <div className="form-grid">
          <Field label="Type"><select className="select" value={type} onChange={(e) => setType(e.target.value as ActivityType)}>{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
          <Field label="Assigned to"><OwnerSelect value={owner} onChange={setOwner} /></Field>
          <Field label="Subject" span2><input className="input" required value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
          <Field label="Notes" span2><textarea className="textarea" rows={4} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
          <Field label="Due / when"><input className="input" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <Field label="Status"><label className="row" style={{ paddingTop: 8 }}><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> completed</label></Field>
        </div>
        {activity.deal_title && <p className="small muted">On deal: {activity.deal_title}{activity.source !== 'manual' ? ` · synced from ${activity.source === 'gmail' ? 'Gmail' : 'Calendar'}; edits here do not change the original` : ''}</p>}
        <div className="form-actions">
          <ConfirmButton className="btn danger" label="Delete" onConfirm={remove} />
          <span className="right" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !subject.trim()}>Save</button>
        </div>
      </form>
    </Modal>
  )
}
