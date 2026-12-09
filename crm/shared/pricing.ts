import type { PricingType } from './types.js'

export interface LineInput {
  pricing_type: PricingType
  quantity: number
  unit_price: number
  term_months: number
  basis_amount: number
}

/** Months of a monthly line that fall in the first year (a 6-month retainer counts 6, a 24-month one counts 12). */
export const firstYearMonths = (termMonths: number | null | undefined): number => {
  const t = Number(termMonths) || 0
  return t > 0 ? Math.min(t, 12) : 12
}

/**
 * First-year value of a line. This is what the deal's amount is built from.
 *   one_time: qty x price          monthly: qty x price x months in the first year (term, capped at 12)
 *   percent:  deals expected in 12 months (qty) x average contract value (basis) x price%
 */
export function lineTotal(l: LineInput): number {
  const q = Number(l.quantity) || 0
  const p = Number(l.unit_price) || 0
  let total: number
  if (l.pricing_type === 'percent') total = q * (Number(l.basis_amount) || 0) * (p / 100)
  else if (l.pricing_type === 'monthly') total = q * p * firstYearMonths(l.term_months)
  else total = q * p
  return Math.round(total * 100) / 100
}

/** Value of a line over the whole contract: monthly x the line's own length (else the deal's contract length). */
export function lineContractTotal(l: LineInput, contractMonths: number | null): number {
  if (l.pricing_type !== 'monthly') return lineTotal(l)
  const months = (Number(l.term_months) || 0) > 0 ? Number(l.term_months) : contractMonths ?? 12
  return Math.round((Number(l.quantity) || 0) * (Number(l.unit_price) || 0) * months * 100) / 100
}

/** First-year deal value. */
export function dealTotal(lines: LineInput[]): number {
  return Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100
}

/** Total contract value given the contract length. */
export function contractTotal(lines: LineInput[], contractMonths: number | null): number {
  return Math.round(lines.reduce((s, l) => s + lineContractTotal(l, contractMonths), 0) * 100) / 100
}

export const PRICING_LABEL: Record<PricingType, string> = { one_time: 'One-time $', monthly: 'Monthly $', percent: '% of revenue' }

export const DEAL_TYPES = ['new_business', 'renewal', 'upsell'] as const
export const BUSINESS_UNITS = ['erp_services', 'isv_services', 'ai_services', 'econet'] as const
export type BusinessUnit = (typeof BUSINESS_UNITS)[number]
export const BUSINESS_UNIT_LABEL: Record<BusinessUnit, string> = { erp_services: 'ERP Services', isv_services: 'ISV Services', ai_services: 'AI Services', econet: 'EcoNet' }
export const DEAL_TYPE_LABEL: Record<(typeof DEAL_TYPES)[number], string> = { new_business: 'New business', renewal: 'Renewal', upsell: 'Upsell' }
