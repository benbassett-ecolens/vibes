// Types shared by the server (API responses) and the client.

export type Role = 'admin' | 'member'

export interface User {
  id: string
  email: string
  name: string
  picture_url: string | null
  role: Role
  is_active: boolean
  last_login_at: string | null
  created_at: string
  updated_at: string
}

export type StageKind = 'open' | 'won' | 'lost'
export type DealType = 'new_business' | 'renewal' | 'upsell'
export type DealAge = 'lt7' | '7to30' | '30to90' | 'gt90'
export type DealFlag = 'close_overdue' | 'activity_overdue' | 'no_next_step' | 'rotting'
export type ForecastCategory = 'pipeline' | 'best_case' | 'commit' | 'closed' | 'omitted'

export interface Stage {
  id: string
  pipeline_id: string
  name: string
  position: number
  probability: number
  kind: StageKind
  forecast_category: ForecastCategory
  rot_after_days: number | null
  color: string
  created_at: string
  updated_at: string
}

export interface Pipeline {
  id: string
  name: string
  is_default: boolean
  position: number
  created_at: string
  updated_at: string
  stages: Stage[]
}

export interface Company {
  id: string
  name: string
  domain: string | null
  website: string | null
  industry: string | null
  phone: string | null
  address: string | null
  notes: string | null
  ecosystems: string[]
  partner_type: string | null
  kind: CompanyKind
  owner_id: string | null
  owner_name?: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  archived_at: string | null
  // EcoNet link (filled by the nightly roster sync)
  econet_id: string | null
  econet_kind: 'var' | 'isv' | null
  econet_status: string | null
  econet_licensed_users: number | null
  econet_active_users: number | null
  econet_ecosystems: string[]
  econet_last_sign_in_at: string | null
  econet_overage_opened_at: string | null
  econet_synced_at: string | null
  // list-view aggregates
  contact_count?: number
  open_deal_count?: number
  open_deal_value?: number
}

export interface Contact {
  id: string
  first_name: string
  last_name: string
  email: string | null
  phone: string | null
  title: string | null
  notes: string | null
  company_id: string | null
  company_name?: string | null
  owner_id: string | null
  owner_name?: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  archived_at: string | null
  last_activity_at?: string | null
  reports_to_id: string | null
  reports_to_name?: string | null
  report_count?: number
  department: string | null
  influence: ContactInfluence | null
  review_requested_at: string | null
  review_requested_by: string | null
  review_note: string | null
  review_requested_by_name?: string | null
  deal_count?: number
  activity_count?: number
}

export type ContactInfluence = 'decision_maker' | 'champion' | 'influencer' | 'blocker' | 'user'
export const INFLUENCE_LABEL: Record<ContactInfluence, string> = { decision_maker: 'Decision maker', champion: 'Champion', influencer: 'Influencer', blocker: 'Blocker', user: 'User' }

export interface Deal {
  id: string
  title: string
  pipeline_id: string
  stage_id: string
  stage_name?: string
  stage_kind?: StageKind
  amount: number
  currency: string
  company_id: string | null
  company_name?: string | null
  company_ecosystems?: string[]
  company_partner_type?: string | null
  contact_id: string | null
  contact_name?: string | null
  owner_id: string | null
  owner_name?: string | null
  expected_close_date: string | null
  closed_at: string | null
  lost_reason: string | null
  lead_source: string | null
  amount_from_products: boolean
  deal_type: DealType
  business_unit: string | null // business_units.key
  business_units?: string[] | null // every unit across the product lines
  contract_months: number | null
  contract_start_date: string | null
  contract_end_date?: string | null
  renewal_due_date?: string | null
  renewal_of_deal_id: string | null
  renewal_of_title?: string | null
  renewal_deal_id?: string | null
  renewal_created_at: string | null
  contract_value?: number | null
  description: string | null
  position: number
  stage_entered_at: string
  last_activity_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  archived_at: string | null
  // derived for the board
  next_activity_at?: string | null
  next_activity_subject?: string | null
  next_activity_type?: ActivityType | null
  stage_color?: string | null
  retainer_amount?: number
  weighted_retainer_amount?: number
  overdue_task_count?: number
  open_task_count?: number
  weighted_amount?: number
  probability?: number
  rot_after_days?: number | null
}

export type ActivityType = 'note' | 'call' | 'email' | 'meeting' | 'task' | 'text'

export interface Activity {
  id: string
  type: ActivityType
  subject: string
  body: string | null
  deal_id: string | null
  deal_title?: string | null
  contact_id: string | null
  contact_name?: string | null
  company_id: string | null
  company_name?: string | null
  owner_id: string | null
  owner_name?: string | null
  due_at: string | null
  completed_at: string | null
  created_by: string | null
  created_by_name?: string | null
  created_at: string
  updated_at: string
  source: ActivitySource
  slack_channel?: string | null
  slack_ts?: string | null
  external_id: string | null
  external_url: string | null
  ends_at: string | null
  meta: ActivityMeta
  attachments?: Attachment[]
}

export type ActivitySource = 'manual' | 'gmail' | 'gcal' | 'slack'

export interface Attachment {
  id: string
  filename: string
  mimetype: string
  size: number
}

export type CompanyKind = 'company' | 'var' | 'erp' | 'isv'
export type PartnerKind = Exclude<CompanyKind, 'company'>
export const COMPANY_KIND_LABEL: Record<CompanyKind, { one: string; many: string; sub: string; path: string }> = {
  company: { one: 'company', many: 'Companies', sub: 'customers and prospects', path: '/companies' },
  var: { one: 'VAR', many: 'VARs', sub: 'value-added resellers', path: '/vars' },
  erp: { one: 'ERP', many: 'ERPs', sub: 'ERP publishers', path: '/erps' },
  isv: { one: 'ISV', many: 'ISVs', sub: 'independent software vendors', path: '/isvs' },
}

/** A news question about a VAR/ERP (or all of them) answered by Claude with web search. */
export interface CompanyNews {
  id: string
  company_id: string | null
  company_name: string | null
  scope_kind: CompanyKind
  question: string
  answer: string // Markdown
  sources: Array<{ url: string; title: string | null }>
  model: string | null
  created_at: string
  created_by_name: string | null
}

/** A text message emailed to the log address that is still waiting for a deal. */
export interface LogInboxItem {
  id: string
  subject: string | null
  text: string
  files: Array<{ attachment_id: string; name: string; mimetype: string; size: number }>
  status: 'pending' | 'logged' | 'dismissed'
  received_at: string
  activity_id: string | null
  deal_id: string | null
  deal_title: string | null
}

export interface EmailParty {
  name: string | null
  email: string
}

/** Extra data carried by synced activities. */
export interface ActivityMeta {
  direction?: 'sent' | 'received'
  from?: EmailParty
  to?: EmailParty[]
  cc?: EmailParty[]
  attendees?: Array<EmailParty & { status?: string; organizer?: boolean }>
  thread_id?: string
  location?: string | null
  conference_url?: string | null
  cancelled?: boolean
  synced_by?: string
}

export interface GoogleConnection {
  user_id: string
  google_email: string
  scopes: string[]
  gmail_sync_window_days: number
  gmail_sync_enabled: boolean
  calendar_sync_enabled: boolean
  gmail_synced_through: string | null
  gmail_last_synced_at: string | null
  calendar_last_synced_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

export interface SyncRun {
  id: number
  user_id: string
  user_name?: string
  kind: 'gmail' | 'calendar'
  trigger: 'manual' | 'scheduled' | 'connect'
  started_at: string
  finished_at: string | null
  status: 'running' | 'ok' | 'error'
  items_seen: number
  items_logged: number
  items_updated: number
  error: string | null
}

export interface UnmatchedItem {
  id: number
  user_id: string
  source: 'gmail' | 'gcal'
  external_id: string
  occurred_at: string
  subject: string | null
  addresses: EmailParty[]
  external_url: string | null
  created_at: string
  dismissed_at: string | null
}

export interface GoogleStatus {
  configured: boolean
  connection: GoogleConnection | null
  runs: SyncRun[]
  unmatched_count: number
  totals?: { emails: number; meetings: number }
  calendar_feature?: boolean
  /** The connected account granted calendar access (older connections need a reconnect to add it). */
  calendar_scope?: boolean
}

export interface AuditEntry {
  id: number
  entity_type: string
  entity_id: string
  action: string
  actor_id: string | null
  actor_name?: string | null
  changes: Record<string, { from: unknown; to: unknown }> | Record<string, unknown>
  summary: string | null
  created_at: string
}

export interface StageHistoryEntry {
  id: number
  deal_id: string
  from_stage_id: string | null
  from_stage_name?: string | null
  to_stage_id: string
  to_stage_name?: string
  changed_by: string | null
  changed_by_name?: string | null
  entered_at: string
  exited_at: string | null
}

export type PricingType = 'one_time' | 'monthly' | 'percent'

export interface Product {
  id: string
  name: string
  sku: string | null
  pricing_type: PricingType
  unit_price: number
  description: string | null
  is_active: boolean
  business_unit: string | null // business_units.key
  position: number
  created_at: string
  updated_at: string
}

export interface DealProduct {
  id: string
  deal_id: string
  product_id: string
  product_name?: string
  pricing_type: PricingType
  quantity: number
  unit_price: number
  term_months: number
  basis_amount: number
  notes: string | null
  position: number
  line_total?: number
  created_at: string
  updated_at: string
}

export interface SlackStatus {
  configured: boolean
  team_name?: string | null
  bot_user?: string | null
  me_linked: boolean
  my_slack_user_id: string | null
  error?: string | null
}

/** An admin-managed business unit (Settings → Business units). Products and deals reference `key`. */
export interface BusinessUnit {
  id: string
  key: string
  name: string
  position: number
  products_count?: number
  deals_count?: number
}

export interface LostReason {
  id: string
  label: string
  position: number
}

export interface Paged<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}

export interface TimelineItem {
  kind: 'activity' | 'audit' | 'stage'
  at: string
  activity?: Activity
  audit?: AuditEntry
  stage?: StageHistoryEntry
}

// ---- Reports ----

export type ReportBasis = 'closed' | 'created' | 'expected'

export interface ReportFilters {
  pipeline_id?: string
  owner_id?: string
  from?: string // ISO date, inclusive
  to?: string // ISO date, inclusive
  basis?: ReportBasis // which date puts a deal "in range": closed_at (default), created_at or expected_close_date
  deal_type?: DealType
  lead_source?: string
  product_id?: string
  ecosystem?: string
  partner_type?: string
  stage_id?: string
}

export interface CycleSplitRow {
  key: string
  label: string
  won_n: number
  won_median_days: number | null
  won_avg_days: number | null
  lost_n: number
  lost_median_days: number | null
}

export interface CycleReport {
  won_n: number
  won_median_days: number | null
  won_avg_days: number | null
  won_p25_days: number | null
  won_p75_days: number | null
  lost_n: number
  lost_median_days: number | null
  histogram: { bucket: string; won: number; lost: number }[]
  by: { deal_type: CycleSplitRow[]; owner: CycleSplitRow[]; lead_source: CycleSplitRow[]; ecosystem: CycleSplitRow[] }
}

export interface StageDurationRow {
  stage_id: string
  stage_name: string
  position: number
  color: string
  won_n: number
  won_avg_days: number | null
  won_median_days: number | null
  lost_n: number
  lost_avg_days: number | null
  lost_median_days: number | null
}

export interface RenewalReport {
  due: { window: '30' | '60' | '90' | 'overdue'; deal_count: number; total_amount: number }[]
  won_n: number
  won_value: number
  lost_n: number
  lost_value: number
  win_rate: number | null
  prior_value: number // first-year value of the contracts the won renewals replaced
  uplift: number | null // won_value / prior_value - 1
  unrenewed_ending_90: number // won contracts ending within 90 days with no renewal deal yet
  upcoming: Deal[]
}

export interface LeadSourceRow {
  lead_source: string
  created_n: number
  open_n: number
  open_value: number
  won_n: number
  won_value: number
  lost_n: number
  win_rate: number | null
  median_cycle_days: number | null
}

export interface PipelineByStageRow {
  stage_id: string
  stage_name: string
  stage_kind: StageKind
  position: number
  probability: number
  color: string
  deal_count: number
  total_amount: number
  weighted_amount: number
  avg_days_in_stage: number | null
}

export interface ReportSummary {
  open_deals: number
  open_value: number
  weighted_value: number
  open_retainer_value: number // monthly retainer lines × 12 on open deals; variables left out
  weighted_retainer_value: number
  won_retainer_value: number
  won_deals: number
  won_value: number
  lost_deals: number
  lost_value: number
  win_rate: number | null // 0..1 over closed deals in range
  avg_deal_size: number | null // won deals in range
  avg_cycle_days: number | null // created -> closed_at, won in range
  velocity_per_day: number | null // open deals * win rate * avg deal size / avg cycle days
  by_stage: PipelineByStageRow[]
  by_forecast: { category: ForecastCategory; deal_count: number; total_amount: number }[]
  won_by_month: { month: string; won_count: number; won_amount: number; lost_count: number; lost_amount: number }[]
  by_owner: { owner_id: string | null; owner_name: string; open_count: number; open_value: number; won_count: number; won_value: number; lost_count: number; activities: number }[]
  lost_reasons: { reason: string; deal_count: number; total_amount: number }[]
  funnel: { stage_id: string; stage_name: string; position: number; reached: number }[]
  activity_by_type: { type: ActivityType; count: number }[]
  by_deal_type: { deal_type: DealType; open_count: number; open_value: number; won_count: number; won_value: number }[]
  close_overdue_deals: Deal[]
  activity_overdue_deals: Deal[]
  by_product: { product_id: string; product_name: string; pricing_type: PricingType; open_deals: number; open_amount: number; won_deals: number; won_amount: number }[]
  stale_deals: Deal[]
  cycle: CycleReport
  stage_durations: StageDurationRow[]
  renewals: RenewalReport
  lead_sources: LeadSourceRow[]
  conversion: StageConversionRow[]
  moves: { forward: number; backward: number; skipped: number }
  flow_by_month: FlowMonthRow[]
  slippage: SlippageReport
  recurring: RecurringReport
  previous: PreviousPeriod | null
}

/** Of deals created in range that entered this stage: what happened next. */
export interface StageConversionRow {
  stage_id: string
  stage_name: string
  position: number
  color: string
  entered: number
  advanced: number // moved to any later open stage, or won
  won_direct: number // went straight to won from this stage
  lost_here: number // lost while in this stage
  still_here: number
  conversion_rate: number | null // (advanced) / (entered - still_here)
}

export interface FlowMonthRow {
  month: string
  created_n: number
  created_value: number
  won_n: number
  won_value: number
  lost_n: number
  lost_value: number
}

export interface SlippageReport {
  deals_pushed: number
  pushes: number
  avg_days_pushed: number | null
  pulled_in: number // changes that moved a close date earlier
  offenders: { deal_id: string; title: string; owner_name: string | null; pushes: number; days_pushed: number; expected_close_date: string | null; stage_name: string | null }[]
}

export interface RecurringReport {
  active_contracts: number
  mrr: number // monthly lines on won deals whose contract is running today
  arr: number
  pipeline_mrr: number // monthly lines on open deals (in window when basis = expected)
  won_contract_value: number // full contract value of deals won in range
  won_first_year_value: number
  ending_90: { deal_count: number; mrr: number } // running contracts that end within 90 days
}

export interface PreviousPeriod {
  from: string
  to: string
  open_deals: number
  open_value: number
  won_deals: number
  won_value: number
  lost_deals: number
  lost_value: number
  win_rate: number | null
  avg_deal_size: number | null
  median_cycle_days: number | null
  created_n: number
  renewal_win_rate: number | null
  mrr: number
}

// ---- Outcomes (what Ecolens wins for its clients) ----

export type OutcomeStatus = 'submitted' | 'accepted' | 'adjusted' | 'declined' | 'invoiced' | 'paid'
export const OUTCOME_STATUSES: OutcomeStatus[] = ['submitted', 'accepted', 'adjusted', 'declined', 'invoiced', 'paid']

export interface ClientTerms {
  company_id: string
  sql_fee: number
  win_pct: number
  notes: string | null
  effective_from: string | null
  updated_at: string
}

export interface Outcome {
  id: string
  client_company_id: string
  client_name?: string
  partner_company_id: string | null
  partner_record_name?: string | null
  partner_name: string | null
  customer_name: string
  product: string | null
  sql_at: string | null
  won_at: string | null
  lost_at: string | null
  lcv_reported: number | null
  lcv_accepted: number | null
  sql_fee: number
  win_fee: number
  total_fee?: number
  fees_manual: boolean
  status: OutcomeStatus
  decided_by: string | null
  decided_at: string | null
  period: string
  invoice_ref: string | null
  notes: string | null
  created_by: string | null
  created_by_name?: string | null
  created_at: string
  updated_at: string
  archived_at: string | null
}

export interface OutcomeClient {
  id: string
  name: string
  kind: CompanyKind
  sql_fee: number | null
  win_pct: number | null
  outcome_count: number
  sql_count: number
  win_count: number
  fees_total: number
  fees_uninvoiced: number
}

export interface OutcomeStatement {
  month: string
  items: Outcome[]
  clients: Array<{ client_id: string; client_name: string; sql_count: number; win_count: number; lcv: number; sql_fees: number; win_fees: number; total: number; declined: number }>
}
