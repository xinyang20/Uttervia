import { fireEvent, screen, within } from '@testing-library/react'

/** Helpers for the app's custom Select, which renders its options in a portal while open. */
export function openSelect(trigger: HTMLElement) {
  if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
  return screen.getByRole('listbox')
}

export function selectOption(trigger: HTMLElement, name: string | RegExp) {
  const listbox = openSelect(trigger)
  fireEvent.click(within(listbox).getByRole('option', { name }))
}

export function selectByValue(trigger: HTMLElement, value: string) {
  const listbox = openSelect(trigger)
  const option = listbox.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`)
  if (!option) throw new Error(`No option with value "${value}"`)
  fireEvent.click(option)
}

export function optionLabels(trigger: HTMLElement): string[] {
  const labels = within(openSelect(trigger))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '')
  fireEvent.click(trigger)
  return labels
}

export function optionValues(trigger: HTMLElement): string[] {
  const values = within(openSelect(trigger))
    .getAllByRole('option')
    .map((option) => option.getAttribute('data-value') ?? '')
  fireEvent.click(trigger)
  return values
}
