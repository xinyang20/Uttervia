import { Check, ChevronDown } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { menuPosition, type MenuPosition } from './menuPosition'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  description?: string
  disabled?: boolean
}

interface SelectProps<T extends string> {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  'aria-label'?: string
  'aria-describedby'?: string
  id?: string
  disabled?: boolean
  placeholder?: string
  size?: 'sm' | 'md'
  className?: string
}

/**
 * Single-choice dropdown drawn by the app instead of the system menu.
 * Focus stays on the trigger; the highlighted option is exposed with aria-activedescendant.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  id,
  disabled = false,
  placeholder,
  size = 'md',
  className = '',
}: SelectProps<T>) {
  const listId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const selectedIndex = options.findIndex((option) => option.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null

  const enabledIndex = useCallback(
    (start: number, step: 1 | -1) => {
      for (let offset = 0; offset < options.length; offset += 1) {
        const index = (start + step * offset + options.length * 2) % options.length
        if (!options[index]?.disabled) return index
      }
      return -1
    },
    [options],
  )

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return
    setActive(selectedIndex >= 0 ? selectedIndex : enabledIndex(0, 1))
    setOpen(true)
  }, [disabled, enabledIndex, options.length, selectedIndex])

  const close = useCallback(() => setOpen(false), [])

  const choose = (index: number) => {
    const option = options[index]
    if (!option || option.disabled) return
    close()
    if (option.value !== value) onChange(option.value)
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const update = () => triggerRef.current && setPosition(menuPosition(triggerRef.current))
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) return
      close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [close, open])

  useEffect(() => {
    if (!open || active < 0) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [active, open])

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault()
        openMenu()
      }
      return
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        setActive((current) => enabledIndex(current + 1, 1))
        break
      case 'ArrowUp':
        event.preventDefault()
        setActive((current) => enabledIndex(current - 1, -1))
        break
      case 'Home':
        event.preventDefault()
        setActive(enabledIndex(0, 1))
        break
      case 'End':
        event.preventDefault()
        setActive(enabledIndex(options.length - 1, -1))
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        choose(active)
        break
      case 'Escape':
        // Keep Escape from also closing a surrounding dialog or menu.
        event.preventDefault()
        event.stopPropagation()
        event.nativeEvent.stopImmediatePropagation()
        close()
        break
      case 'Tab':
        close()
        break
    }
  }

  const sizeClass =
    size === 'sm'
      ? 'min-h-[32px] rounded-[8px] px-2.5 py-1.5 text-[12px]'
      : 'min-h-[40px] rounded-[10px] px-3 py-2 text-[13px]'

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        data-value={value}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
        className={`group flex w-full min-w-0 items-center justify-between gap-2 border bg-bg-elevated text-left text-text-primary outline-none transition-colors ${sizeClass} ${
          open ? 'border-accent ring-2 ring-accent/15' : 'border-border hover:border-border-focus'
        } focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      >
        <span className={`min-w-0 truncate ${selected ? '' : 'text-text-tertiary'}`}>
          {selected?.label ?? placeholder ?? ''}
        </span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={`flex-none text-text-tertiary transition-transform duration-150 group-hover:text-text-secondary ${
            open ? 'rotate-180 text-accent' : ''
          }`}
        />
      </button>
      {open &&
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
            className="uttervia-select-menu fixed z-[1000] overflow-y-auto rounded-[10px] border border-border bg-bg-primary p-1 shadow-float"
          >
            {options.map((option, index) => {
              const isSelected = option.value === value
              return (
                <div
                  key={option.value}
                  id={`${listId}-${index}`}
                  data-index={index}
                  data-value={option.value}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  onPointerEnter={() => !option.disabled && setActive(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(index)}
                  className={`flex cursor-pointer items-start gap-2 rounded-[7px] px-2.5 py-2 text-[13px] leading-snug ${
                    option.disabled
                      ? 'cursor-not-allowed text-text-tertiary opacity-50'
                      : index === active
                        ? 'bg-accent/10 text-text-primary'
                        : 'text-text-primary'
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate ${isSelected ? 'font-medium text-accent' : ''}`}
                    >
                      {option.label}
                    </span>
                    {option.description && (
                      <span className="mt-0.5 block text-[11px] text-text-tertiary">
                        {option.description}
                      </span>
                    )}
                  </span>
                  <Check
                    size={14}
                    aria-hidden="true"
                    className={`mt-0.5 flex-none text-accent ${isSelected ? '' : 'invisible'}`}
                  />
                </div>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
