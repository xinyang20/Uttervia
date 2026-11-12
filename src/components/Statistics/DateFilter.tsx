import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { localDateTime, periodRange, type Period } from '../../lib/dictationStats'

interface DateFilterProps {
  period: Period
  start: string
  end?: string
  onSelect: (start: string, end?: string) => void
}

const selectedStyle = 'glass-control glass-selected'
const navStyle = 'rounded-md p-1.5 text-text-secondary hover:bg-bg-secondary'
const clockPattern = /^([01]\d|2[0-3]):[0-5]\d$/

type WholePeriod = 'week' | 'month'

function periodLabel(period: WholePeriod, date: Date, locale: string) {
  if (period === 'month') return date.toLocaleDateString(locale, { year: 'numeric', month: 'long' })
  const [first, next] = periodRange('week', date)
  const last = new Date(next)
  last.setDate(last.getDate() - 1)
  return localDateTime(first).slice(0, 10) + ' — ' + localDateTime(last).slice(0, 10)
}

function PeriodChoices({
  period,
  page,
  start,
  locale,
  onSelect,
}: {
  period: WholePeriod
  page: Date
  start: string
  locale: string
  onSelect: (date: string) => void
}) {
  const anchor = new Date(start + 'T12:00:00')
  const selected = periodRange(period, anchor)[0].getTime()
  const options: Date[] = []
  if (period === 'month') {
    for (let m = 0; m < 12; m++) options.push(new Date(page.getFullYear(), m, 1))
  } else {
    const [firstOfMonth, nextMonth] = periodRange('month', page)
    for (
      let week = periodRange('week', firstOfMonth)[0];
      week < nextMonth;
      week = periodRange('week', week)[1]
    ) {
      options.push(week)
    }
  }
  return (
    <div className={period === 'month' ? 'mt-2 grid grid-cols-3 gap-1' : 'mt-2 grid gap-1'}>
      {options.map((date) => {
        const label = periodLabel(period, date, locale)
        const active = date.getTime() === selected
        return (
          <button
            key={date.getTime()}
            type="button"
            aria-label={label}
            aria-pressed={active}
            className={
              'rounded-full py-2 text-center tabular-nums ' +
              (active ? selectedStyle : 'hover:bg-bg-secondary')
            }
            onClick={() => onSelect(localDateTime(date).slice(0, 10))}
          >
            {period === 'month' ? date.toLocaleDateString(locale, { month: 'short' }) : label}
          </button>
        )
      })}
    </div>
  )
}

export function DateFilter({ period, start, end, onSelect }: DateFilterProps) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const title = {
    day: zh ? '统计日期' : 'Statistics date',
    week: zh ? '统计周' : 'Statistics week',
    month: zh ? '统计月份' : 'Statistics month',
    custom: zh ? '自定义日期范围' : 'Custom date range',
  }[period]
  const label =
    period === 'week' || period === 'month'
      ? periodLabel(period, new Date(start + 'T12:00:00'), i18n.language)
      : [start, end].filter(Boolean).join(' — ').replace(/T/g, ' ')
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <div
      ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          close()
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={title + ' ' + label}
        onClick={() => setOpen(!open)}
        className={
          'inline-flex max-w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs tabular-nums ' +
          (open ? selectedStyle : 'glass-control text-text-primary')
        }
      >
        <CalendarDays size={15} className="shrink-0" />
        <span>{label}</span>
        <ChevronDown size={14} className="shrink-0" />
      </button>
      {open && (
        <DatePanel
          period={period}
          start={start}
          end={end}
          anchor={trigger}
          title={title}
          locale={i18n.language}
          onSelect={(a, b) => {
            onSelect(a, b)
            close()
          }}
        />
      )}
    </div>
  )
}

function DatePanel({
  period,
  start,
  end,
  title,
  anchor,
  locale,
  onSelect,
}: DateFilterProps & {
  title: string
  anchor: RefObject<HTMLButtonElement | null>
  locale: string
}) {
  const zh = locale.startsWith('zh')
  const [month, setMonth] = useState(() => new Date(start.slice(0, 7) + '-01T12:00:00'))
  const [first, setFirst] = useState(start.slice(0, 10))
  const [last, setLast] = useState(end?.slice(0, 10) ?? '')
  const [fromTime, setFromTime] = useState(start.slice(11))
  const [toTime, setToTime] = useState(end?.slice(11) ?? '')
  const from = first + 'T' + fromTime
  const to = last + 'T' + toTime
  const valid = clockPattern.test(fromTime) && clockPattern.test(toTime) && from <= to
  const offset = (month.getDay() + 6) % 7
  const year = month.getFullYear()
  const m = month.getMonth()
  const byYear = period === 'month'
  function changePage(step: number) {
    setMonth(byYear ? new Date(year + step, 0, 1, 12) : new Date(year, m + step, 1, 12))
  }
  const count = new Date(year, m + 1, 0).getDate()
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    function position() {
      const popup = panel.current
      const rect = anchor.current?.getBoundingClientRect()
      if (!popup || !rect) return
      const margin = 8
      const below = window.innerHeight - rect.bottom - margin * 2
      const above = rect.top - margin * 2
      const flip = below < popup.scrollHeight + 2 && above > below
      popup.style.maxHeight = Math.max(0, flip ? above : below) + 'px'
      popup.style.left =
        Math.max(margin, Math.min(rect.left, window.innerWidth - popup.offsetWidth - margin)) + 'px'
      popup.style.top =
        (flip ? rect.top - margin - popup.offsetHeight : rect.bottom + margin) + 'px'
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [anchor, month, valid, last])
  useEffect(() => {
    panel.current?.focus({ preventScroll: true })
  }, [])
  function choose(day: string) {
    if (end === undefined) return onSelect(day)
    if (last) {
      setFirst(day)
      setLast('')
      return
    }
    setFirst(day < first ? day : first)
    setLast(day < first ? first : day)
  }
  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-label={title}
      className="glass-panel rounded-xl border border-border p-3 text-xs outline-none"
    >
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label={byYear ? (zh ? '上一年' : 'Previous year') : zh ? '上个月' : 'Previous month'}
          className={navStyle}
          onClick={() => changePage(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span aria-live="polite" className="font-medium">
          {month.toLocaleDateString(locale, {
            year: 'numeric',
            month: byYear ? undefined : 'long',
          })}
        </span>
        <button
          type="button"
          aria-label={byYear ? (zh ? '下一年' : 'Next year') : zh ? '下个月' : 'Next month'}
          className={navStyle}
          onClick={() => changePage(1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      {period === 'week' || period === 'month' ? (
        <PeriodChoices
          period={period}
          page={month}
          start={start}
          locale={locale}
          onSelect={onSelect}
        />
      ) : (
        <div className="mt-2 grid grid-cols-7 text-center">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className="pb-1 text-[10px] text-text-tertiary">
              {new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' })}
            </span>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={'blank' + i} />
          ))}
          {Array.from({ length: count }, (_, i) => {
            const day = localDateTime(new Date(year, m, i + 1, 12)).slice(0, 10)
            const edge = day === first || day === last
            const inside = day > first && day < last
            return (
              <button
                type="button"
                key={day}
                aria-label={day}
                aria-pressed={edge || inside}
                onClick={() => choose(day)}
                className={
                  'calendar-range-day h-8 tabular-nums ' +
                  (edge || inside
                    ? [
                        (day === first || !end) && 'rounded-l-full',
                        (day === last || !last) && 'rounded-r-full',
                      ]
                        .filter(Boolean)
                        .join(' ')
                    : 'rounded-full hover:bg-bg-secondary')
                }
              >
                {i + 1}
              </button>
            )
          })}
        </div>
      )}
      {end && (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <p aria-live="polite" className="text-text-secondary">
            {last
              ? zh
                ? '点击日期可重新选择范围'
                : 'Select a date to start a new range'
              : zh
                ? '选择结束日期'
                : 'Choose an end date'}
          </p>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                [zh ? '开始时间' : 'Start time', first, fromTime, setFromTime],
                [zh ? '结束时间' : 'End time', last, toTime, setToTime],
              ] as const
            ).map(([label, date, time, update]) => (
              <label key={label} className="text-text-secondary">
                {label} · {date || '—'}
                <input
                  aria-label={label}
                  value={time}
                  onChange={(e) => update(e.target.value)}
                  placeholder="HH:mm"
                  maxLength={5}
                  className="mt-1 w-full rounded-md border border-border px-2 py-1 tabular-nums text-text-primary"
                />
              </label>
            ))}
          </div>
          {last && !valid && (
            <p role="alert" className="text-text-secondary">
              {zh ? '请检查起止时间（HH:mm）。' : 'Check the start and end times (HH:mm).'}
            </p>
          )}
          <button
            type="button"
            disabled={!last || !valid}
            onClick={() => onSelect(from, to)}
            className={'w-full rounded-md py-2 disabled:opacity-40 ' + selectedStyle}
          >
            {zh ? '应用范围' : 'Apply range'}
          </button>
        </div>
      )}
    </div>
  )
}
