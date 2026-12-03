import { motion } from 'framer-motion'

interface Props {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  size?: 'sm' | 'md'
  'aria-label'?: string
}

const SIZES = {
  md: { track: 'h-[26px] w-[44px]', knob: 22, off: 2, on: 20 },
  sm: { track: 'h-5 w-9', knob: 16, off: 2, on: 18 },
} as const

/** The app's single on/off control: teal when on, low-contrast track when off. */
export function Switch({
  checked,
  onChange,
  disabled = false,
  size = 'md',
  'aria-label': ariaLabel,
}: Props) {
  const spec = SIZES[size]
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative shrink-0 rounded-full border-none p-0 transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${spec.track} ${
        checked ? 'bg-accent hover:bg-accent-hover' : 'bg-bg-tertiary hover:bg-border'
      } ${disabled ? '' : 'cursor-pointer'}`}
    >
      <motion.span
        aria-hidden="true"
        className="absolute left-0 rounded-full bg-white shadow-sm"
        style={{ width: spec.knob, height: spec.knob, top: '50%', marginTop: -spec.knob / 2 }}
        initial={false}
        animate={{ x: checked ? spec.on : spec.off }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
      />
    </button>
  )
}
