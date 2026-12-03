import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { menuPosition, type MenuPosition } from './menuPosition'

export interface Suggestion {
  value: string
  label?: string
}

interface SuggestInputProps {
  value: string
  suggestions: Suggestion[]
  onChange: (value: string) => void
  'aria-label'?: string
  id?: string
  placeholder?: string
  disabled?: boolean
  className?: string
}

function matches(suggestions: Suggestion[], value: string) {
  const query = value.trim().toLowerCase()
  if (!query || suggestions.some((item) => item.value === value)) return suggestions
  return suggestions.filter((item) =>
    `${item.label ?? ''} ${item.value}`.toLowerCase().includes(query),
  )
}

/** Free-text input with an app-drawn suggestion list, used instead of the system datalist. */
export function SuggestInput({
  value,
  suggestions,
  onChange,
  'aria-label': ariaLabel,
  id,
  placeholder,
  disabled = false,
  className = '',
}: SuggestInputProps) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const visible = matches(suggestions, value)
  const expanded = open && visible.length > 0

  useLayoutEffect(() => {
    if (!expanded || !inputRef.current) return
    const update = () => inputRef.current && setPosition(menuPosition(inputRef.current))
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [expanded])

  useEffect(() => {
    if (!expanded || active < 0) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [active, expanded])

  const choose = (index: number) => {
    const item = visible[index]
    if (!item) return
    setOpen(false)
    setActive(-1)
    if (item.value !== value) onChange(item.value)
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (visible.length === 0) return
      event.preventDefault()
      setOpen(true)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current) =>
        current < 0 && step < 0
          ? visible.length - 1
          : (current + step + visible.length) % visible.length,
      )
    } else if (event.key === 'Enter' && expanded && active >= 0) {
      event.preventDefault()
      choose(active)
    } else if (event.key === 'Escape' && expanded) {
      // Keep Escape from also closing a surrounding dialog or menu.
      event.preventDefault()
      event.stopPropagation()
      event.nativeEvent.stopImmediatePropagation()
      setOpen(false)
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className={className}
      />
      {expanded &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            style={
              position
                ? {
                    left: position.left,
                    width: position.width,
                    top: position.top,
                    bottom: position.bottom,
                    maxHeight: position.maxHeight,
                  }
                : { visibility: 'hidden' }
            }
            className="fixed z-[1000] overflow-y-auto rounded-[10px] border border-border bg-bg-primary p-1 shadow-float"
          >
            {visible.map((item, index) => {
              const isCurrent = item.value === value
              return (
                <div
                  key={item.value}
                  id={`${listId}-${index}`}
                  data-index={index}
                  data-value={item.value}
                  role="option"
                  aria-selected={isCurrent}
                  onPointerEnter={() => setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(index)}
                  className={`cursor-pointer rounded-[7px] px-2.5 py-2 text-[13px] leading-snug ${
                    index === active ? 'bg-accent/10' : ''
                  }`}
                >
                  <span
                    className={`block truncate ${isCurrent ? 'font-medium text-accent' : 'text-text-primary'}`}
                  >
                    {item.label ?? item.value}
                  </span>
                  {item.label && item.label !== item.value && (
                    <span className="mt-0.5 block truncate text-[11px] text-text-tertiary">
                      {item.value}
                    </span>
                  )}
                </div>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
