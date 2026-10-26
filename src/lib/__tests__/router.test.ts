import { afterEach, describe, expect, it } from 'vitest'
import { parseHash } from '../router'

afterEach(() => {
  window.location.hash = ''
})

describe('desktop route parsing', () => {
  it('opens personal style and ignores removed account routes', () => {
    window.location.hash = '#/personalization'
    expect(parseHash()).toBe('personalization')
    window.location.hash = '#/upgrade'
    expect(parseHash()).toBe('home')
    window.location.hash = '#/account'
    expect(parseHash()).toBe('home')
  })
  it('keeps direct recovery links inside Settings', () => {
    window.location.hash = '#/settings?pane=stt'
    expect(parseHash()).toBe('settings')
    window.location.hash = '#/settings?pane=llm'
    expect(parseHash()).toBe('settings')
  })
})
