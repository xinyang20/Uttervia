import { useTranslation } from 'react-i18next'
import type { HistoryEntry } from '../../stores/appStore'
import { validMetrics } from '../../lib/dictationStats'
import { ReadingDialog } from '../ReadingDialog'

const seconds = (ms: number | null | undefined) =>
  ms == null ? '—' : `${(ms / 1000).toFixed(1)} s`

export function TimingSummary({ entry }: { entry: HistoryEntry }) {
  const { i18n } = useTranslation()
  if (!validMetrics(entry)) return null
  const zh = i18n.language.startsWith('zh')
  const { characters, total_ms } = entry.metrics
  return (
    <p className="mt-1 text-[11px] tabular-nums text-text-secondary">
      {characters} {zh ? '字符' : 'chars'} · {seconds(total_ms)} ·{' '}
      {((characters * 60000) / total_ms).toFixed(1)} {zh ? '字符/分钟' : 'chars/min'}
    </p>
  )
}

export function TimingDetails({
  entry,
  onDismiss,
}: {
  entry: HistoryEntry
  onDismiss: () => void
}) {
  const { i18n } = useTranslation()
  if (!validMetrics(entry)) return null
  const zh = i18n.language.startsWith('zh')
  const m = entry.metrics
  const stages = [
    [zh ? '准备' : 'Preparation', seconds(m.preparation_ms)],
    [zh ? '录音' : 'Recording', seconds(m.recording_ms)],
    [zh ? '停止后等待' : 'After stop', seconds(m.after_stop_ms)],
    [zh ? '其中：识别收尾' : 'Of which: recognition', seconds(m.recognition_finalize_ms)],
    [
      zh ? '其中：润色' : 'Of which: polishing',
      m.polish_ms == null ? (zh ? '未执行' : 'Not run') : seconds(m.polish_ms),
    ],
  ]
  return (
    <ReadingDialog title={zh ? '耗时明细' : 'Timing details'} onDismiss={onDismiss}>
      <p className="text-[13px] text-text-primary">
        {entry.output_status === 'copied'
          ? zh
            ? '仅复制'
            : 'Copied only'
          : zh
            ? '自动输入'
            : 'Inserted'}
      </p>
      <TimingSummary entry={entry} />
      <dl className="mt-3 divide-y divide-border text-[13px]">
        {stages.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
            <dt className="text-text-secondary">{label}</dt>
            <dd className="tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </ReadingDialog>
  )
}
