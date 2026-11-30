/** Fee math for client outcomes. Pure, unit-tested. */
export interface Terms { sql_fee: number; win_pct: number }
export interface OutcomeFacts { sql_at: string | null; won_at: string | null; lost_at: string | null; lcv_reported: number | null; lcv_accepted: number | null; status: string }

const r2 = (n: number) => Math.round(n * 100) / 100

/** SQL fee is earned when an SQL was submitted; win fee is a percentage of the accepted (else reported) LCV once won. Declined outcomes earn nothing. */
export function computeFees(o: OutcomeFacts, t: Terms): { sql_fee: number; win_fee: number } {
  if (o.status === 'declined') return { sql_fee: 0, win_fee: 0 }
  const sql_fee = o.sql_at ? r2(Number(t.sql_fee) || 0) : 0
  const basis = o.won_at ? Number(o.lcv_accepted ?? o.lcv_reported ?? 0) : 0
  const win_fee = o.won_at ? r2((basis * (Number(t.win_pct) || 0)) / 100) : 0
  return { sql_fee, win_fee }
}

/** The month an outcome is billed in: the win month if won, else the SQL month, else today. */
export function periodFor(o: Pick<OutcomeFacts, 'sql_at' | 'won_at'>, today = new Date()): string {
  const d = o.won_at ?? o.sql_at ?? today.toISOString().slice(0, 10)
  return `${d.slice(0, 7)}-01`
}

/** Type label derived from the dates. */
export function outcomeKind(o: Pick<OutcomeFacts, 'sql_at' | 'won_at' | 'lost_at'>): 'sql' | 'win' | 'sql_win' | 'lost' | 'sql_lost' {
  if (o.won_at) return o.sql_at ? 'sql_win' : 'win'
  if (o.lost_at) return o.sql_at ? 'sql_lost' : 'lost'
  return 'sql'
}
