import { GoogleAuth } from 'google-auth-library'
import { config } from '../config.js'

/** What EcoNet's GET /api/partner/roster returns (econet docs/partner-api.md). */
export interface RosterVar {
  id: string
  name: string
  website: string | null
  domain: string | null
  status: string
  licensed_users: number | null
  active_users: number
  ecosystems: string[]
  last_sign_in_at: string | null
  open_overage: { active_users: number; licensed_users: number; opened_at: string } | null
  created_at: string
  updated_at: string
}
export interface RosterIsv {
  id: string
  slug: string
  name: string
  website: string | null
  domain: string
  status: string
  listed: boolean
  ecosystems: string[]
  account_count: number
  created_at: string
  updated_at: string
}
export interface Roster { generated_at: string; vars: RosterVar[]; isvs: RosterIsv[] }

export type RosterFetcher = () => Promise<Roster>

export function econetConfigured(): boolean {
  return !!config.econetUrl
}

/** EcoNet admin pages for a synced record, for links in the CRM. */
export function econetAdminUrl(kind: 'var' | 'isv', id: string): string | null {
  if (!config.econetUrl) return null
  return kind === 'isv' ? `${config.econetUrl}/admin/isvs/${id}` : `${config.econetUrl}/admin/vars`
}

/**
 * Pull the roster. On Cloud Run the service identity mints a Google ID token for EcoNet's
 * address (no key anywhere); locally ECONET_DEV_TOKEN is sent as is.
 */
export async function fetchRoster(): Promise<Roster> {
  if (!config.econetUrl) throw new Error('ECONET_URL is not configured')
  const url = `${config.econetUrl}/api/partner/roster`
  let res: Response
  if (config.econetDevToken) {
    res = await fetch(url, { headers: { authorization: `Bearer ${config.econetDevToken}` } })
  } else {
    const client = await new GoogleAuth().getIdTokenClient(config.econetAudience)
    const r = await client.request<Roster>({ url, responseType: 'json' })
    if (r.status !== 200) throw new Error(`EcoNet answered ${r.status}`)
    return r.data
  }
  if (!res.ok) throw new Error(`EcoNet answered ${res.status}${res.status === 404 ? ' (partner API off, or wrong ECONET_URL)' : ''}`)
  return (await res.json()) as Roster
}
