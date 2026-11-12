import { expect, it, vi } from 'vitest'

vi.mock('../constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../constants')>()),
  API_BASE_URL: '',
}))

it('loads the desktop without constructing an account client or reading credentials', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch')
  try {
    const { getAuthClient, requestPasswordReset } = await import('../auth-client')
    expect(() => getAuthClient()).toThrow('not configured')
    await expect(requestPasswordReset('fixture@example.test', 'en')).rejects.toThrow(
      'not configured',
    )
    expect(fetchMock).not.toHaveBeenCalled()
  } finally {
    fetchMock.mockRestore()
  }
})
