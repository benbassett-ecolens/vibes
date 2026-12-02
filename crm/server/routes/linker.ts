/** Link contacts to companies by email domain + company name, in bulk (review screen) and automatically. */
import { Router } from 'express'
import { z } from 'zod'
import { requireAdmin } from '../auth.js'
import { audit } from '../audit.js'
import { one, query, withTransaction } from '../db.js'
import { parse, wrap } from '../http.js'
import { config } from '../config.js'
import { FREE_MAIL, bestCompanyForDomain } from '../../shared/match.js'
import { pickDeal } from '../google/sync.js'

type CompanyLite = { id: string; name: string; domain: string | null }
export type Suggestion = { company: CompanyLite; score: number; reason: string }

/** A company's domain: the recorded one, else the host of its website. */
const COMPANY_DOMAIN_SQL = `COALESCE(lower(domain), NULLIF(regexp_replace(lower(website), '^(https?://)?(www\\.)?([^/:?#]+).*$', '\\3'), ''))`

export interface Candidates {
  companies: CompanyLite[]
  /** email domain -> company most of its linked contacts belong to */
  colleagues: Map<string, { company: CompanyLite; n: number }>
}

/** Everything domain matching needs, loaded once per batch. */
export async function loadCandidates(): Promise<Candidates> {
  const companies = await query<CompanyLite>(`SELECT id, name, ${COMPANY_DOMAIN_SQL} AS domain FROM companies WHERE archived_at IS NULL`)
  const byId = new Map(companies.map((c) => [c.id, c]))
  const rows = await query<{ domain: string; company_id: string; n: number }>(
    `SELECT lower(split_part(email, '@', 2)) AS domain, company_id, COUNT(*)::int AS n FROM contacts
     WHERE company_id IS NOT NULL AND email LIKE '%@%' AND archived_at IS NULL GROUP BY 1, 2 ORDER BY n DESC`,
  )
  const colleagues = new Map<string, { company: CompanyLite; n: number }>()
  for (const r of rows) {
    if (!r.domain || r.domain === config.allowedDomain || FREE_MAIL.has(r.domain) || colleagues.has(r.domain)) continue
    const company = byId.get(r.company_id)
    if (company) colleagues.set(r.domain, { company, n: r.n })
  }
  return { companies, colleagues }
}

/** Ranked company suggestions for an email address: company domain or website, colleagues already linked there, then name similarity. */
export function suggestFor(email: string, cand: Candidates): Suggestion[] {
  const domain = email.toLowerCase().split('@')[1] ?? ''
  if (!domain || domain === config.allowedDomain || FREE_MAIL.has(domain)) return []
  const out: Suggestion[] = bestCompanyForDomain(domain, cand.companies)
  const col = cand.colleagues.get(domain)
  if (col && !out.some((s) => s.company.id === col.company.id && s.score >= 0.9)) {
    out.push({ company: col.company, score: 0.9, reason: `${col.n} contact${col.n === 1 ? '' : 's'} at this domain already there` })
  }
  return out.filter((s, i) => out.findIndex((t) => t.company.id === s.company.id) === i).sort((a, b) => b.score - a.score).slice(0, 3)
}

export async function suggestCompaniesForEmail(email: string): Promise<Suggestion[]> {
  return suggestFor(email, await loadCandidates())
}

/** Called on contact creation: a confident match (company domain or near-exact name) links automatically. */
export async function autoCompanyForEmail(email: string | null | undefined): Promise<string | null> {
  if (!email) return null
  const s = await suggestCompaniesForEmail(email)
  return s[0] && s[0].score >= 0.85 ? s[0].company.id : null
}

/** Confidence needed to link without a person looking: the company's own domain/website, or colleagues already linked there. */
export const AUTO_LINK_SCORE = 0.9

/**
 * Link every unlinked contact whose email domain confidently identifies a company.
 * Runs after each Google sync and from the Settings button; audited per contact.
 */
export async function autoLinkContacts(actorId: string | null): Promise<{ linked: number; deals_updated: number }> {
  const contacts = await query<{ id: string; email: string }>(`SELECT id, email FROM contacts WHERE company_id IS NULL AND email LIKE '%@%' AND archived_at IS NULL`)
  if (!contacts.length) return { linked: 0, deals_updated: 0 }
  const cand = await loadCandidates()
  let linked = 0
  let dealsUpdated = 0
  for (const c of contacts) {
    const best = suggestFor(c.email, cand)[0]
    if (!best || best.score < AUTO_LINK_SCORE) continue
    await withTransaction(async (client) => {
      const r = await query('UPDATE contacts SET company_id = $2 WHERE id = $1 AND company_id IS NULL RETURNING id', [c.id, best.company.id], client)
      if (!r.length) return
      await audit(client, { entityType: 'contact', entityId: c.id, action: 'update', actorId, changes: { company_id: { from: null, to: best.company.id }, company: best.company.name, via: `auto: ${best.reason}` }, summary: `Linked to ${best.company.name} (${best.reason})` })
      linked++
      dealsUpdated += await propagateLink(client, c.id, best.company.id, c.email, actorId)
    })
  }
  return { linked, deals_updated: dealsUpdated }
}

/** After linking a contact, record the domain on the company and fill empty main-contact slots on its deals. */
export async function propagateLink(client: { query: (t: string, p?: unknown[]) => Promise<unknown> }, contactId: string, companyId: string, email: string | null, actorId: string | null): Promise<number> {
  const domain = (email ?? '').toLowerCase().split('@')[1]
  if (domain && domain !== config.allowedDomain && !FREE_MAIL.has(domain)) {
    await client.query('UPDATE companies SET domain = $2 WHERE id = $1 AND domain IS NULL', [companyId, domain])
  }
  // Carry the contact's existing emails/meetings onto the company and its best deal.
  await client.query('UPDATE activities SET company_id = $2 WHERE contact_id = $1 AND company_id IS NULL', [contactId, companyId])
  const deal = await pickDeal([{ id: contactId, company_id: companyId, email: email ?? '' }])
  if (deal) {
    const moved = await query<{ id: string }>('UPDATE activities SET deal_id = $2 WHERE contact_id = $1 AND deal_id IS NULL RETURNING id', [contactId, deal.id], client as never)
    if (moved.length) {
      await client.query('UPDATE deals SET last_activity_at = GREATEST(COALESCE(last_activity_at, to_timestamp(0)), (SELECT MAX(created_at) FROM activities WHERE deal_id = $1)) WHERE id = $1', [deal.id])
      await audit(client as never, { entityType: 'deal', entityId: deal.id, action: 'update', actorId, changes: { activities_attached: moved.length, contact_id: contactId }, summary: `${moved.length} synced item(s) attached from a newly linked contact` })
    }
  }
  const n = (await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM contacts WHERE company_id = $1 AND archived_at IS NULL', [companyId], client as never))!.n
  if (n !== 1) return 0
  const deals = await query<{ id: string; title: string }>('UPDATE deals SET contact_id = $2 WHERE company_id = $1 AND contact_id IS NULL AND archived_at IS NULL RETURNING id, title', [companyId, contactId], client as never)
  for (const d of deals) {
    await audit(client as never, { entityType: 'deal', entityId: d.id, action: 'update', actorId, changes: { contact_id: { from: null, to: contactId } }, summary: 'Main contact set from the company\'s only contact' })
  }
  return deals.length
}

export const linkerRouter = Router()
linkerRouter.use(requireAdmin)

linkerRouter.get(
  '/suggestions',
  wrap(async (req, res) => {
    const showHidden = req.query.hidden === 'true'
    const contacts = await query<{ id: string; first_name: string; last_name: string; email: string; link_hidden_at: string | null }>(
      `SELECT id, first_name, last_name, email, link_hidden_at FROM contacts WHERE company_id IS NULL AND email IS NOT NULL AND archived_at IS NULL
       AND ($1 OR link_hidden_at IS NULL) ORDER BY (link_hidden_at IS NOT NULL), lower(email)`,
      [showHidden],
    )
    const hidden = (await one<{ n: number }>('SELECT COUNT(*)::int AS n FROM contacts WHERE company_id IS NULL AND email IS NOT NULL AND archived_at IS NULL AND link_hidden_at IS NOT NULL'))!.n
    const cand = await loadCandidates()
    const items = contacts.map((c) => {
      const domain = c.email.toLowerCase().split('@')[1] ?? ''
      const suggestions = suggestFor(c.email, cand)
      return { contact: c, domain, suggestions: suggestions.map((s) => ({ company_id: s.company.id, company_name: s.company.name, score: s.score, reason: s.reason })) }
    })
    res.json({ items, unlinked: contacts.filter((c) => !c.link_hidden_at).length, hidden, with_suggestion: items.filter((i) => i.suggestions.length && !i.contact.link_hidden_at).length })
  }),
)

/** Leave contacts out of the review list (personal addresses, one-off senders) or bring them back. */
linkerRouter.post(
  '/hide',
  wrap(async (req, res) => {
    const { contact_ids, hidden } = parse(z.object({ contact_ids: z.array(z.string().uuid()).min(1).max(2000), hidden: z.boolean().default(true) }), req.body)
    const rows = await query<{ id: string }>(`UPDATE contacts SET link_hidden_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = ANY($1::uuid[]) RETURNING id`, [contact_ids, hidden])
    res.json({ updated: rows.length })
  }),
)

linkerRouter.post(
  '/auto',
  wrap(async (req, res) => {
    res.json(await autoLinkContacts(req.user.id))
  }),
)

linkerRouter.post(
  '/apply',
  wrap(async (req, res) => {
    const { links } = parse(z.object({ links: z.array(z.object({ contact_id: z.string().uuid(), company_id: z.string().uuid() })).min(1).max(2000) }), req.body)
    let linked = 0
    let dealsUpdated = 0
    await withTransaction(async (client) => {
      for (const l of links) {
        const c = await one<{ id: string; email: string | null; company_id: string | null; first_name: string; last_name: string }>('SELECT id, email, company_id, first_name, last_name FROM contacts WHERE id = $1', [l.contact_id], client)
        const co = await one<{ id: string; name: string }>('SELECT id, name FROM companies WHERE id = $1', [l.company_id], client)
        if (!c || !co || c.company_id === co.id) continue
        await query('UPDATE contacts SET company_id = $2 WHERE id = $1', [c.id, co.id], client)
        await audit(client, { entityType: 'contact', entityId: c.id, action: 'update', actorId: req.user.id, changes: { company_id: { from: c.company_id, to: co.id }, company: co.name, via: 'domain match' }, summary: `Linked to ${co.name}` })
        linked++
        dealsUpdated += await propagateLink(client, c.id, co.id, c.email, req.user.id)
      }
    })
    res.json({ linked, deals_updated: dealsUpdated })
  }),
)
