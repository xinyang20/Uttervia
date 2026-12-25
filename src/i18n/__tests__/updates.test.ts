import { describe, expect, it } from 'vitest'
import en from '../locales/en.json'

const locales = import.meta.glob<{ updates: unknown }>('../locales/*.json', {
  eager: true,
  import: 'default',
})

function shape(value: unknown): unknown {
  if (typeof value === 'string') return [...value.matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort()
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, shape(child)]),
  )
}

describe('update text', () => {
  it.each(Object.entries(locales))('%s covers every message and placeholder', (_, locale) => {
    expect(shape(locale.updates)).toEqual(shape(en.updates))
  })
})
