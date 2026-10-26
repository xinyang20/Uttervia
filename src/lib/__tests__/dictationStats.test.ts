import { describe, expect, it } from 'vitest'
import type { HistoryEntry } from '../../stores/appStore'
import { buckets, inRange, localDateTime, periodRange, summarize } from '../dictationStats'

const entry = (
  characters: number,
  total_ms: number,
  created_at = '2026-10-26T09:00:00',
  output_status: string | null = 'inserted',
): HistoryEntry =>
  ({
    id: 1,
    created_at,
    output_status,
    metrics: {
      version: 1,
      characters,
      total_ms,
      preparation_ms: 100,
      recording_ms: total_ms - 200,
      after_stop_ms: 100,
      recognition_finalize_ms: 100,
      polish_ms: null,
    },
  }) as HistoryEntry

describe('dictation statistics', () => {
  it('uses total characters over total time, excludes old and failed records', () => {
    const result = summarize([
      entry(10, 1000),
      entry(90, 90000),
      entry(1000, 1, undefined, 'partial'),
      { ...entry(99, 9), metrics: null },
    ])
    expect(result.count).toBe(2)
    expect(result.speed).toBeCloseTo((100 * 60) / 91)
    expect(result.average('polish_ms')).toBeNull()
  })
  it('uses local calendar boundaries and Monday-based weeks across months', () => {
    const [start, end] = periodRange('week', new Date(2026, 10, 1, 15))
    expect(localDateTime(start)).toBe('2026-10-26T00:00')
    expect(localDateTime(end)).toBe('2026-11-02T00:00')
    const [month, next] = periodRange('month', new Date(2026, 11, 20))
    expect(localDateTime(month)).toBe('2026-12-01T00:00')
    expect(localDateTime(next)).toBe('2027-01-01T00:00')
  })
  it('includes start and excludes end; groups only populated buckets', () => {
    const entries = [
      entry(10, 1000, '2026-10-26T00:00:00'),
      entry(20, 2000, '2026-10-26T22:00:00', 'copied'),
      entry(99, 999, '2026-10-27T00:00:00'),
    ]
    const selected = inRange(entries, ...periodRange('day', new Date(2026, 9, 26)))
    expect(selected).toHaveLength(2)
    expect(buckets(selected, true).map((b) => b.key)).toEqual(['2026-10-26T00', '2026-10-26T22'])
    expect(buckets(selected, false)).toHaveLength(1)
  })
  it('averages optional stages only over runs that executed them', () => {
    const polished = entry(20, 2000)
    polished.metrics!.polish_ms = 1000
    expect(summarize([entry(10, 1000), polished]).average('polish_ms')).toBe(1000)
    expect(summarize([entry(10, 0)]).count).toBe(0)
  })
})
