import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore, type HistoryEntry } from '../../stores/appStore'
import {
  buckets,
  inRange,
  localDateTime,
  periodRange,
  summarize,
  type Period,
} from '../../lib/dictationStats'

import { DateFilter } from './DateFilter'
import { TimingDetails, TimingSummary } from '../History/TimingDetails'

const seconds = (ms: number | null | undefined) =>
  ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`
export function Statistics() {
  const entries = useAppStore((s) => s.history)
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const [timingEntry, setTimingEntry] = useState<HistoryEntry | null>(null)
  const [visibleCount, setVisibleCount] = useState(50)
  const [period, setPeriod] = useState<Period>('day')
  const [anchor, setAnchor] = useState(() => localDateTime(new Date()).slice(0, 10))
  const [from, setFrom] = useState(() => localDateTime(periodRange('day', new Date())[0]))
  const [to, setTo] = useState(() => localDateTime(new Date()))
  const [selected, setSelected] = useState<string | null>(null)
  const [start, end] =
    period === 'custom'
      ? [new Date(from), new Date(new Date(to).getTime() + 60000)]
      : periodRange(period, new Date(`${anchor}T12:00:00`))
  const invalid =
    !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start >= end
  const startMs = start.getTime()
  const endMs = end.getTime()
  const hourly = endMs - startMs <= 86400000
  const { rangeEntries, stats, groups } = useMemo(() => {
    const rangeEntries = inRange(entries, new Date(startMs), new Date(endMs))
    return { rangeEntries, stats: summarize(rangeEntries), groups: buckets(rangeEntries, hourly) }
  }, [entries, startMs, endMs, hourly])
  const displayed = selected ? (groups.find((g) => g.key === selected)?.items ?? []) : rangeEntries
  const max = Math.max(1, ...groups.map((g) => g.speed ?? 0))
  const options: [Period, string][] = [
    ['day', zh ? '日' : 'Day'],
    ['week', zh ? '周' : 'Week'],
    ['month', zh ? '月' : 'Month'],
    ['custom', zh ? '自定义' : 'Custom'],
  ]
  const stages = useMemo(
    () =>
      [
        ['preparation_ms', zh ? '启动准备' : 'Preparation'],
        ['recording_ms', zh ? '录音' : 'Recording'],
        ['after_stop_ms', zh ? '停止后等待' : 'After stop'],
        ['recognition_finalize_ms', zh ? '识别收尾' : 'Recognition finalization'],
        ['polish_ms', zh ? '文本润色' : 'Polishing'],
      ] as const,
    [zh],
  )
  return (
    <section className="space-y-4 px-5 py-4">
      <h1 className="text-[15px] font-semibold">{t('nav.statistics')}</h1>
      <div className="glass-control inline-flex max-w-full flex-wrap gap-0.5 rounded-full p-1">
        {options.map(([value, label]) => (
          <button
            key={value}
            onClick={() => {
              setVisibleCount(50)
              setPeriod(value)
              setSelected(null)
            }}
            aria-pressed={period === value}
            className={`rounded-full px-3 py-1.5 text-xs ${period === value ? 'bg-[var(--glass-selection)] text-white' : 'text-text-secondary hover:bg-bg-secondary'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <DateFilter
        period={period}
        key={period}
        start={period === 'custom' ? from : anchor}
        end={period === 'custom' ? to : undefined}
        onSelect={(first, last) => {
          if (last === undefined) setAnchor(first)
          else {
            setFrom(first)
            setTo(last)
          }
          setSelected(null)
        }}
      />
      {invalid ? (
        <p role="alert" className="text-xs text-warning">
          {zh ? '请选择有效的起止时间。' : 'Choose a valid time range.'}
        </p>
      ) : (
        <>
          <p className="text-xs text-text-tertiary">
            {localDateTime(start).replace('T', ' ')} —{' '}
            {localDateTime(new Date(end.getTime() - 60000)).replace('T', ' ')}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {[
              [
                zh ? '平均速度' : 'Average speed',
                stats.speed == null
                  ? '—'
                  : `${stats.speed.toFixed(1)} ${zh ? '字符/分钟' : 'chars/min'}`,
              ],
              [zh ? '总字符数' : 'Characters', stats.characters],
              [zh ? '总输入用时' : 'Total input time', seconds(stats.totalMs)],
              [zh ? '有效次数' : 'Inputs', stats.count],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-bg-secondary p-3">
                <p className="text-xs text-text-tertiary">{label}</p>
                <p className="mt-1 text-lg font-medium">{value}</p>
              </div>
            ))}
          </div>
          {!stats.count ? (
            <p className="text-sm text-text-tertiary py-4">
              {zh ? '该时间段暂无有效统计数据。' : 'No valid data in this range.'}
            </p>
          ) : (
            <>
              <section className="rounded-xl border border-border p-3">
                <h2 className="mb-2 text-[13px] font-medium">
                  {zh ? '阶段平均耗时' : 'Average stage durations'}
                </h2>
                <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
                  {stages.map(([key, label]) => (
                    <div key={key}>
                      <dt className="text-text-secondary">{label}</dt>
                      <dd className="mt-0.5 tabular-nums">{seconds(stats.average(key))}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2 text-[11px] text-text-tertiary">
                  {zh
                    ? '各项按实际执行次数平均。停止后等待包含识别收尾和润色。'
                    : 'Each average uses runs of that stage. After-stop time includes recognition finalization and polishing.'}
                </p>
              </section>
              <div className="rounded-xl border border-border p-3">
                <p className="text-xs mb-3">
                  {zh
                    ? '速度趋势 · 点击时段查看记录'
                    : 'Speed trend · select a period to view records'}
                </p>
                <div className="space-y-2 max-h-60 overflow-auto">
                  {groups.map((g) => (
                    <button
                      key={g.key}
                      onClick={() => setSelected(selected === g.key ? null : g.key)}
                      aria-pressed={selected === g.key}
                      className="w-full flex items-center gap-2 text-[11px] text-left"
                    >
                      <span className="w-24 shrink-0">
                        {g.key.replace('T', ' ') + (hourly ? ':00' : '')}
                      </span>
                      <span className="flex-1 h-4 bg-bg-secondary rounded overflow-hidden">
                        <span
                          className={`block h-full rounded ${selected === g.key ? 'bg-accent' : 'bg-accent/50'}`}
                          style={{ width: `${Math.max(1, ((g.speed ?? 0) / max) * 100)}%` }}
                        />
                      </span>
                      <span className="w-14 shrink-0 text-right">{g.speed?.toFixed(1)}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-text-tertiary mt-2">
                  {zh
                    ? '单位：字符/分钟；无记录的时段省略，不计为零。'
                    : 'Unit: chars/min. Empty periods are omitted, not counted as zero.'}
                </p>
              </div>
              <div>
                <div className="flex justify-between text-xs mb-2">
                  <span>
                    {zh ? '对应记录' : 'Matching records'} ({displayed.length})
                  </span>
                  {selected && (
                    <button className="text-accent" onClick={() => setSelected(null)}>
                      {zh ? '查看整个区间' : 'Show full range'}
                    </button>
                  )}
                </div>
                {displayed.slice(0, visibleCount).map((entry) => (
                  <article key={entry.id} className="border-b border-border py-3">
                    <p className="text-[11px] text-text-tertiary">
                      {entry.created_at.replace('T', ' ')} · {entry.context_label}
                    </p>
                    <p className="text-sm mt-1 break-words">{entry.polished_text}</p>
                    <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3">
                      <TimingSummary entry={entry} />
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        className="min-h-7 rounded-md px-1.5 text-[11px] text-text-secondary hover:bg-bg-secondary hover:text-text-primary"
                        onClick={(event) => {
                          event.currentTarget.focus()
                          setTimingEntry(entry)
                        }}
                      >
                        {zh ? '耗时明细' : 'Timing details'}
                      </button>
                    </div>
                  </article>
                ))}
                {displayed.length > visibleCount && (
                  <button
                    className="mt-2 text-xs text-accent"
                    onClick={() => setVisibleCount((count) => count + 50)}
                  >
                    {zh ? '显示更多记录' : 'Show more records'}
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {timingEntry && <TimingDetails entry={timingEntry} onDismiss={() => setTimingEntry(null)} />}
      <p className="text-[11px] text-text-tertiary leading-relaxed">
        {zh
          ? '平均速度＝总字符数÷总输入用时，包含准备、录音及处理等待。仅复制模式截止到复制完成，不含手动粘贴。按本地时间统计，仅使用当前保留的有效历史记录；旧记录不补算，清空或自动清理历史会同步减少统计数据。'
          : 'Speed = total characters / total input time, including preparation, recording and waiting. Copy-only ends at clipboard completion, before manual paste. Uses local time and retained valid history only. Older entries are not estimated; deleting or expiring history removes its statistics.'}
      </p>
    </section>
  )
}
