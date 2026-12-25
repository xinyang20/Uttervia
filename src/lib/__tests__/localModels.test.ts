import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { llmProviderRequiresApiKey, LLM_PROVIDERS, STT_PROVIDERS } from '../constants'
import {
  getLocalModelStatus,
  loadLocalModels,
  scanLocalModels,
  unloadLocalModels,
} from '../localModels'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
beforeEach(() => vi.clearAllMocks())

describe('local model command contract', () => {
  it('offers the managed local runtime as a keyless provider', () => {
    expect(STT_PROVIDERS.some((provider) => provider.value === 'local-model')).toBe(true)
    expect(LLM_PROVIDERS.some((provider) => provider.value === 'local-model')).toBe(true)
    expect(llmProviderRequiresApiKey('local-model')).toBe(false)
    expect(llmProviderRequiresApiKey('ollama')).toBe(false)
    expect(llmProviderRequiresApiKey('openai')).toBe(true)
  })
  it('passes the user-selected directory to the scanner without using an external service', async () => {
    vi.mocked(invoke).mockResolvedValueOnce([
      {
        name: 'Qwen3 ASR',
        kind: 'qwen3-asr',
        path: '/chosen/models/qwen.gguf',
        projectorPath: '/chosen/models/mmproj.gguf',
      },
    ])
    const models = await scanLocalModels('/chosen/models')
    expect(invoke).toHaveBeenCalledWith('scan_local_models', { directory: '/chosen/models' })
    expect(models[0].projectorPath).toBe('/chosen/models/mmproj.gguf')
  })

  it('uses application lifecycle commands for loading, status, and unloading', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined)
    await getLocalModelStatus()
    await loadLocalModels()
    await unloadLocalModels()
    await loadLocalModels('speech')
    await loadLocalModels('writing')
    await unloadLocalModels('speech')
    await unloadLocalModels('writing')
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['get_local_model_status'],
      ['load_local_models'],
      ['unload_local_models'],
      ['load_local_models', { speechOnly: true }],
      ['load_local_models', { writingOnly: true }],
      ['unload_local_models', { speechOnly: true }],
      ['unload_local_models', { writingOnly: true }],
    ])
  })
})
