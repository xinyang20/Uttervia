import { describe, expect, it } from 'vitest'
import packageJson from '../../../package.json'
import tauriConfig from '../../../src-tauri/tauri.conf.json'
import cargoSource from '../../../src-tauri/Cargo.toml?raw'
import { APP_NAME, APP_VERSION } from '../constants'

describe('Uttervia development release', () => {
  it('keeps the executable, package and UI on the requested version', () => {
    expect(packageJson.version).toBe(APP_VERSION)
    expect(tauriConfig.version).toBe(APP_VERSION)
    expect(cargoSource).toContain(`name = "uttervia"\nversion = "${APP_VERSION}"`)
    expect(APP_NAME).toBe('Uttervia')
    expect(tauriConfig.productName).toBe(APP_NAME)
  })

  it('uses pnpm and keeps the development package private and disables updater artifacts', () => {
    expect(packageJson.packageManager).toMatch(/^pnpm@/)
    expect(tauriConfig.build.beforeDevCommand).toBe('pnpm run dev')
    expect(tauriConfig.build.beforeBuildCommand).toBe('pnpm run build')
    expect(tauriConfig.plugins).not.toHaveProperty('updater')
    expect(tauriConfig.bundle.createUpdaterArtifacts).toBe(false)
    expect(tauriConfig.identifier).toBe('com.uttervia.desktop')
  })
})
