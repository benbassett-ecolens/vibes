import { describe, expect, it } from 'vitest'
import { computeFees, outcomeKind, periodFor } from './fees.js'

describe('outcome fees', () => {
  const t = { sql_fee: 250, win_pct: 12 }
  it('charges the SQL fee on submission and the win percentage on the accepted LCV', () => {
    expect(computeFees({ sql_at: '2026-09-14', won_at: null, lost_at: null, lcv_reported: null, lcv_accepted: null, status: 'submitted' }, t)).toEqual({ sql_fee: 250, win_fee: 0 })
    expect(computeFees({ sql_at: null, won_at: '2026-09-26', lost_at: null, lcv_reported: 80000, lcv_accepted: 60000, status: 'adjusted' }, t)).toEqual({ sql_fee: 0, win_fee: 7200 })
    expect(computeFees({ sql_at: '2026-06-03', won_at: '2026-09-26', lost_at: null, lcv_reported: 60000, lcv_accepted: null, status: 'accepted' }, t)).toEqual({ sql_fee: 250, win_fee: 7200 })
  })
  it('earns nothing when declined', () => {
    expect(computeFees({ sql_at: '2026-10-01', won_at: null, lost_at: null, lcv_reported: null, lcv_accepted: null, status: 'declined' }, t)).toEqual({ sql_fee: 0, win_fee: 0 })
  })
  it('bills in the win month, else the SQL month', () => {
    expect(periodFor({ sql_at: '2026-06-03', won_at: '2026-09-26' })).toBe('2026-09-01')
    expect(periodFor({ sql_at: '2026-06-03', won_at: null })).toBe('2026-06-01')
    expect(outcomeKind({ sql_at: '2026-06-03', won_at: '2026-09-26', lost_at: null })).toBe('sql_win')
    expect(outcomeKind({ sql_at: null, won_at: null, lost_at: '2026-09-15' })).toBe('lost')
  })
})
