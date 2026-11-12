import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export function OptionsSection({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()

  return (
    <div className="border-t border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className="flex min-h-9 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-[13px] text-text-secondary hover:bg-bg-secondary hover:text-text-primary"
      >
        {title}
        <ChevronDown
          aria-hidden="true"
          size={14}
          className={`shrink-0 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <div id={panelId} hidden={!open}>
        {open && <div className="space-y-3 px-2 pb-2 pt-1">{children}</div>}
      </div>
    </div>
  )
}
