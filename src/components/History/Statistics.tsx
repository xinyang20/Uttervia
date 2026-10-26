import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HistoryEntry } from '../../stores/appStore'
import {
  buckets,
  inRange,
  localDateTime,
  periodRange,
  summarize,
  validMetrics,
  type Period,
} from '../../lib/dictationStats'

const seconds = (ms: number | null | undefined) =>
  ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`
export function TimingDetails({ entry }: { entry: HistoryEntry }) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  if (!validMetrics(entry)) return null
  const m = entry.metrics
  return (
    <details className="mt-2 text-[11px] text-text-secondary">
      <summary className="cursor-pointer">
        {zh ? '输入详情' : 'Input details'} · {((m.characters * 60000) / m.total_ms).toFixed(1)}{' '}
        {zh ? '字符/分钟' : 'chars/min'}
      </summary>
      <p className="mt-1">
        {m.characters} {zh ? '字符' : 'characters'} · {zh ? '总用时' : 'Total'}{' '}
        {seconds(m.total_ms)} ·{' '}
        {entry.output_status === 'copied'
          ? zh
            ? '仅复制'
            : 'Copied only'
          : zh
            ? '自动输入'
            : 'Inserted'}
      </p>
      <p>
        {zh ? '准备' : 'Preparation'} {seconds(m.preparation_ms)} · {zh ? '录音' : 'Recording'}{' '}
        {seconds(m.recording_ms)} · {zh ? '结束后等待' : 'After stop'} {seconds(m.after_stop_ms)}
      </p>
      <p>
        {zh ? '识别收尾' : 'Recognition finalization'} {seconds(m.recognition_finalize_ms)} ·{' '}
        {zh ? '润色' : 'Polishing'}{' '}
        {m.polish_ms == null ? (zh ? '未执行' : 'Not run') : seconds(m.polish_ms)}
      </p>
    </details>
  )
}

export function Statistics({ entries }: { entries: HistoryEntry[] }) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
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
  const rangeEntries = inRange(entries, start, end)
  const stats = summarize(rangeEntries)
  const hourly = end.getTime() - start.getTime() <= 86400000
  const groups = buckets(rangeEntries, hourly)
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
        ['after_stop_ms', zh ? '结束后等待' : 'After stop'],
        ['recognition_finalize_ms', zh ? '识别收尾' : 'Recognition finalization'],
        ['polish_ms', zh ? '文本润色' : 'Polishing'],
      ] as const,
    [zh],
  )
  const inputClass = 'rounded-lg border border-border bg-bg-secondary px-2 py-1.5 text-xs min-w-0'
  return (
    <div className="space-y-4 py-4">
      <div className="flex flex-wrap gap-2">
        {options.map(([value, label]) => (
          <button
            key={value}
            onClick={() => {
              setPeriod(value)
              setSelected(null)
            }}
            aria-pressed={period === value}
            className={`rounded-lg px-3 py-1.5 text-xs border ${period === value ? 'border-accent text-accent bg-accent/10' : 'border-border text-text-secondary'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {period === 'custom' ? (
        <div className="flex flex-wrap gap-2 text-xs items-center">
          <label>
            {zh ? '开始' : 'From'}{' '}
            <input
              aria-label={zh ? '开始时间' : 'Start time'}
              type="datetime-local"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value)
                setSelected(null)
              }}
              className={inputClass}
            />
          </label>
          <label>
            {zh ? '结束' : 'To'}{' '}
            <input
              aria-label={zh ? '结束时间' : 'End time'}
              type="datetime-local"
              value={to}
              onChange={(e) => {
                setTo(e.target.value)
                setSelected(null)
              }}
              className={inputClass}
            />
          </label>
        </div>
      ) : (
        <input
          aria-label={zh ? '统计日期' : 'Statistics date'}
          type="date"
          value={anchor}
          onChange={(e) => {
            setAnchor(e.target.value)
            setSelected(null)
          }}
          className={inputClass}
        />
      )}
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
              <details className="text-xs text-text-secondary">
                <summary className="cursor-pointer">
                  {zh ? '阶段平均耗时' : 'Average stage durations'}
                </summary>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  {stages.map(([key, label]) => (
                    <p key={key}>
                      {label}：{seconds(stats.average(key))}
                    </p>
                  ))}
                </div>
                <p className="mt-2 text-text-tertiary">
                  {zh
                    ? '各阶段按实际执行次数平均。识别收尾是停止录音后的等待，不是全部推理时间；它与润色均包含在“结束后等待”中，不重复相加。实时输出与处理可能重叠，暂不单列输出耗时。'
                    : 'Each average uses runs of that stage. Finalization is post-stop waiting, not total inference. It and polishing are included in after-stop time; do not add them again. Streaming output overlaps processing and is not shown separately.'}
                </p>
              </details>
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
                {displayed.map((entry) => (
                  <article key={entry.id} className="border-b border-border py-3">
                    <p className="text-[11px] text-text-tertiary">
                      {entry.created_at.replace('T', ' ')} · {entry.context_label}
                    </p>
                    <p className="text-sm mt-1 break-words">{entry.polished_text}</p>
                    <TimingDetails entry={entry} />
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}
      <p className="text-[11px] text-text-tertiary leading-relaxed">
        {zh
          ? '平均速度＝总字符数÷总输入用时，包含准备、录音及处理等待。仅复制模式截止到复制完成，不含手动粘贴。按本地时间统计，仅使用当前保留的有效历史记录；旧记录不补算，清空或自动清理历史会同步减少统计数据。'
          : 'Speed = total characters / total input time, including preparation, recording and waiting. Copy-only ends at clipboard completion, before manual paste. Uses local time and retained valid history only. Older entries are not estimated; deleting or expiring history removes its statistics.'}
      </p>
    </div>
  )
}
