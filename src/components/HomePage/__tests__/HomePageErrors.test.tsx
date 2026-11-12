import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HomePage } from '../index'
import { usePipelineFailureStore } from '../../../stores/pipelineFailureStore'
import { useAppStore } from '../../../stores/appStore'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}))

afterEach(() => {
  cleanup()
  usePipelineFailureStore.getState().clearFailure()
  useAppStore.setState(useAppStore.getInitialState())
})

describe('HomePage error details', () => {
  it('does not direct local model users to Apple Speech permission', () => {
    useAppStore.getState().updateConfig({ stt_provider: 'local-model' })
    render(<HomePage />)
    expect(screen.getByText(/Speech is recognized on this Mac/)).toBeInTheDocument()
    expect(screen.getByText('System default')).toBeInTheDocument()
    expect(screen.queryByText(/Apple Speech may use online processing/)).not.toBeInTheDocument()
  })
  it('shows the full last system error and lets the user dismiss it', () => {
    usePipelineFailureStore.getState().setFailure({
      message: 'Speech recognition failed',
      details: 'NSError domain=kAFAssistantErrorDomain code=1101: failed to start recognition',
    })
    render(<HomePage />)
    expect(screen.getByRole('alert')).toHaveTextContent(
      'NSError domain=kAFAssistantErrorDomain code=1101',
    )
    expect(screen.getByText(/NSError domain=/)).toHaveClass('select-text')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(usePipelineFailureStore.getState().failure).toBeNull()
  })
})
