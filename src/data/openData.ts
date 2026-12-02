import { serverRequest } from './serverApi'

/** One row of an answer from the public data portal. Numbers and text are mixed, so values are read through the helpers below. */
export type OpenDataRow = Record<string, unknown>

/** The rows of an answer, whatever the wrapper of the service. No rows give an empty list. */
export function rowsOf(payload: unknown): OpenDataRow[] {
  const body = payload as { response?: { body?: { items?: { item?: unknown } } }; Response?: { body?: { items?: { item?: unknown } } } } | null
  const item = (body?.response ?? body?.Response)?.body?.items?.item
  if (!item) return []
  return (Array.isArray(item) ? item : [item]) as OpenDataRow[]
}

export const textOf = (row: OpenDataRow, key: string): string => (row[key] === undefined || row[key] === null ? '' : String(row[key]))
export const numberOf = (row: OpenDataRow, key: string): number => Number(row[key])

/** Asks one operation of a TAGO service through the server, which holds the key. */
export async function tagoRows(service: string, operation: string, params: Record<string, string | number> = {}): Promise<OpenDataRow[]> {
  const query = new URLSearchParams(Object.entries(params).map(([name, value]) => [name, String(value)]))
  return rowsOf(await serverRequest(`/api/tago/${service}/${operation}?${query}`))
}
