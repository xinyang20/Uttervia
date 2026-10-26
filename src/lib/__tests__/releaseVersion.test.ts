import { describe, expect, it } from 'vitest'
import packageJson from '../../../package.json'
import tauriConfig from '../../../src-tauri/tauri.conf.json'
import cargoSource from '../../../src-tauri/Cargo.toml?raw'
import { APP_NAME, APP_VERSION } from '../constants'

describe('Speakmore development release', () => {
  it('keeps the executable, package and UI on the requested version', () => {
    expect(APP_VERSION).toBe('0.0.1')
    expect(packageJson.version).toBe(APP_VERSION)
    expect(tauriConfig.version).toBe(APP_VERSION)
    expect(cargoSource).toMatch(/name = "speakmore"\nversion = "0\.0\.1"/)
    expect(APP_NAME).toBe('Speakmore')
    expect(tauriConfig.productName).toBe(APP_NAME)
  })

  it('uses pnpm and does not subscribe this fork to upstream updates', () => {
    expect(packageJson.packageManager).toMatch(/^pnpm@/)
    expect(tauriConfig.build.beforeDevCommand).toBe('pnpm run dev')
    expect(tauriConfig.build.beforeBuildCommand).toBe('pnpm run build')
    expect(tauriConfig.plugins).not.toHaveProperty('updater')
    expect(tauriConfig.bundle.createUpdaterArtifacts).toBe(false)
    expect(tauriConfig.identifier).toBe('com.speakmore.desktop')
  })
})
