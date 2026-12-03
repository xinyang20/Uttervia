// Places a dropdown below its trigger, or above it when there is more room there.
const MENU_MAX_HEIGHT = 280
const MENU_GAP = 4

export interface MenuPosition {
  left: number
  width: number
  top?: number
  bottom?: number
  maxHeight: number
}

export function menuPosition(trigger: HTMLElement): MenuPosition {
  const rect = trigger.getBoundingClientRect()
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight
  const below = viewportHeight - rect.bottom - MENU_GAP - 8
  const above = rect.top - MENU_GAP - 8
  const width = Math.max(rect.width, 160)
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  if (below >= Math.min(MENU_MAX_HEIGHT, 160) || below >= above) {
    return {
      left,
      width,
      top: rect.bottom + MENU_GAP,
      maxHeight: Math.max(96, Math.min(MENU_MAX_HEIGHT, below)),
    }
  }
  return {
    left,
    width,
    bottom: viewportHeight - rect.top + MENU_GAP,
    maxHeight: Math.max(96, Math.min(MENU_MAX_HEIGHT, above)),
  }
}
