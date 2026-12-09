import { describe, expect, it } from 'vitest'
import { writeTabs, type SheetsRequest, type Tab } from './publish.js'

/** The Sheets write path, against a fake API: tabs get created/removed, cleared, written, and formatted. */
describe('briefing writeTabs', () => {
  it('reconciles tabs, clears, writes RAW values, freezes headers', async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = []
    let sheets = [{ properties: { sheetId: 0, title: 'Sheet1' } }, { properties: { sheetId: 7, title: 'Open deals' } }]
    const request: SheetsRequest = async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> => {
      calls.push({ method, url, body })
      if (method === 'GET') return { sheets } as T
      if (url.endsWith(':batchUpdate') && calls.length === 2) {
        // After the first batchUpdate the workbook has exactly the wanted tabs.
        sheets = [{ properties: { sheetId: 1, title: 'Summary' } }, { properties: { sheetId: 7, title: 'Open deals' } }]
      }
      return {} as T
    }
    const tabs: Tab[] = [
      { title: 'Summary', rows: [['Metric', 'Value'], ['Open deals', 3]] },
      { title: 'Open deals', rows: [['Deal', 'CRM link'], ['A', 'https://crm/deals/1'], ['B', 'https://crm/deals/2']] },
    ]
    const n = await writeTabs('SHEET', tabs, request)
    expect(n).toBe(3)
    const first = calls[1].body as { requests: Array<Record<string, unknown>> }
    expect(first.requests).toEqual([
      { addSheet: { properties: { title: 'Summary', index: 0 } } },
      { deleteSheet: { sheetId: 0 } },
    ])
    expect(calls[2].url).toContain('values:batchClear')
    expect((calls[2].body as { ranges: string[] }).ranges).toEqual(["'Summary'", "'Open deals'"])
    const write = calls[3].body as { valueInputOption: string; data: Array<{ range: string; values: unknown[] }> }
    expect(write.valueInputOption).toBe('RAW')
    expect(write.data[1].range).toBe("'Open deals'!A1")
    expect(write.data[1].values).toHaveLength(3)
    const fmt = calls[5].body as { requests: Array<Record<string, unknown>> }
    expect(fmt.requests).toHaveLength(4)
    expect(fmt.requests[0]).toMatchObject({ updateSheetProperties: { properties: { sheetId: 1, index: 0, gridProperties: { frozenRowCount: 1 } } } })
  })

  it('never deletes the only sheet in a workbook with no tabs to write', async () => {
    const calls: string[] = []
    const request: SheetsRequest = async <T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> => {
      calls.push(url + (body ? JSON.stringify(body) : ''))
      return (method === 'GET' ? { sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] } : {}) as T
    }
    await writeTabs('SHEET', [], request)
    expect(calls.some((c) => c.includes('deleteSheet'))).toBe(false)
  })
})
