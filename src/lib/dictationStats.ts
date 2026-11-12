import type { DictationMetrics, HistoryEntry } from '../stores/appStore'

export type Period = 'day' | 'week' | 'month' | 'custom'
export function localDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
export function periodRange(period: Exclude<Period, 'custom'>, anchor: Date): [Date, Date] {
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate())
  if (period === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  if (period === 'month') start.setDate(1)
  const end = new Date(start)
  if (period === 'month') end.setMonth(end.getMonth() + 1)
  else end.setDate(end.getDate() + (period === 'week' ? 7 : 1))
  return [start, end]
}
export function validMetrics(
  entry: HistoryEntry,
): entry is HistoryEntry & { metrics: DictationMetrics } {
  const m = entry.metrics
  return (
    !!m &&
    m.version === 1 &&
    Number.isFinite(m.total_ms) &&
    m.total_ms > 0 &&
    Number.isFinite(m.characters) &&
    m.characters > 0 &&
    (!entry.output_status || ['inserted', 'copied'].includes(entry.output_status))
  )
}
export function inRange(entries: HistoryEntry[], start: Date, end: Date) {
  return entries.filter(validMetrics).filter((e) => {
    const time = new Date(e.created_at).getTime()
    return time >= start.getTime() && time < end.getTime()
  })
}
export function summarize(entries: HistoryEntry[]) {
  const valid = entries.filter(validMetrics)
  const characters = valid.reduce((n, e) => n + e.metrics.characters, 0)
  const totalMs = valid.reduce((n, e) => n + e.metrics.total_ms, 0)
  const average = (key: keyof DictationMetrics) => {
    const values = valid
      .map((e) => e.metrics[key])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
  return {
    count: valid.length,
    characters,
    totalMs,
    speed: totalMs ? (characters * 60000) / totalMs : null,
    average,
  }
}
export function buckets(entries: HistoryEntry[], hourly: boolean) {
  const groups = new Map<string, HistoryEntry[]>()
  for (const entry of entries.filter(validMetrics)) {
    const key = localDateTime(new Date(entry.created_at)).slice(0, hourly ? 13 : 10)
    const group = groups.get(key)
    if (group) group.push(entry)
    else groups.set(key, [entry])
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, items]) => ({ key, items, ...summarize(items) }))
}
