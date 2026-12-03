import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SuggestInput } from '../SuggestInput'

const suggestions = [
  { value: '/models/gemma-e2b', label: 'Gemma4 E2B' },
  { value: '/models/gemma-e4b', label: 'Gemma4 E4B' },
  { value: 'qwen3:4b' },
]

function Harness({ onChange = vi.fn() }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('')
  return (
    <SuggestInput
      aria-label="Model"
      value={value}
      suggestions={suggestions}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

afterEach(cleanup)

describe('SuggestInput', () => {
  it('keeps free text and filters suggestions by label or value', () => {
    render(<Harness />)
    const input = screen.getByRole('combobox', { name: 'Model' })

    fireEvent.focus(input)
    expect(screen.getAllByRole('option')).toHaveLength(3)
    expect(screen.getByText('/models/gemma-e2b')).toBeInTheDocument()

    fireEvent.change(input, { target: { value: 'e4b' } })
    expect(input).toHaveValue('e4b')
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Gemma4 E4B/models/gemma-e4b',
    ])

    fireEvent.change(input, { target: { value: 'custom-model' } })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(input).toHaveValue('custom-model')
  })

  it('fills the value from the keyboard and closes on Escape', () => {
    const onChange = vi.fn()
    const dialogEscape = vi.fn((event: KeyboardEvent) => event.key)
    window.addEventListener('keydown', dialogEscape)
    render(<Harness onChange={onChange} />)
    const input = screen.getByRole('combobox', { name: 'Model' })

    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith('/models/gemma-e4b')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    fireEvent.click(input)
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(dialogEscape.mock.results.map((result) => result.value)).not.toContain('Escape')
    window.removeEventListener('keydown', dialogEscape)
  })

  it('picks a suggestion with the pointer', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.focus(screen.getByRole('combobox', { name: 'Model' }))
    fireEvent.click(screen.getByRole('option', { name: /qwen3:4b/ }))
    expect(onChange).toHaveBeenCalledWith('qwen3:4b')
  })
})
