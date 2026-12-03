import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Select } from '../Select'

const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', disabled: true },
  { value: 'c', label: 'Gamma', description: 'Third choice' },
]

afterEach(cleanup)

describe('Select', () => {
  it('shows the selected label and picks an option with the pointer', () => {
    const onChange = vi.fn()
    render(<Select aria-label="Letter" value="a" options={options} onChange={onChange} />)

    const trigger = screen.getByRole('combobox', { name: 'Letter' })
    expect(trigger).toHaveTextContent('Alpha')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('option', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Third choice')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: 'Beta' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: /Gamma/ }))
    expect(onChange).toHaveBeenCalledWith('c')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('supports keyboard selection and skips disabled options', () => {
    const onChange = vi.fn()
    render(<Select aria-label="Letter" value="a" options={options} onChange={onChange} />)
    const trigger = screen.getByRole('combobox', { name: 'Letter' })

    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    expect(trigger.getAttribute('aria-activedescendant')).toMatch(/-2$/)
    fireEvent.keyDown(trigger, { key: 'Enter' })

    expect(onChange).toHaveBeenCalledWith('c')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('closes on Escape without letting a surrounding dialog see the key', () => {
    const dialogEscape = vi.fn()
    window.addEventListener('keydown', dialogEscape)
    render(<Select aria-label="Letter" value="a" options={options} onChange={vi.fn()} />)
    const trigger = screen.getByRole('combobox', { name: 'Letter' })

    fireEvent.click(trigger)
    fireEvent.keyDown(trigger, { key: 'Escape' })

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(dialogEscape).not.toHaveBeenCalled()
    window.removeEventListener('keydown', dialogEscape)
  })

  it('closes when clicking outside and stays closed while disabled', () => {
    const { rerender } = render(
      <Select aria-label="Letter" value="a" options={options} onChange={vi.fn()} />,
    )
    fireEvent.click(screen.getByRole('combobox', { name: 'Letter' }))
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    rerender(<Select aria-label="Letter" value="a" options={options} onChange={vi.fn()} disabled />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Letter' }))
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
})
