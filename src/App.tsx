import { useEffect, useState } from 'react'
import i18n from './i18n'
import { useTauriEvents } from './hooks/useTauriEvents'
import { useTheme } from './hooks/useTheme'
import { useAppStore } from './stores/appStore'
import { useRoute } from './lib/router'
import {
  loadOnboardingCompleted,
  getConfig,
  getHistory,
  getDictionary,
  getCorrectionRules,
  checkAccessibilityPermission,
  getPlatformCapabilities,
  getHotkeyRegistrationError,
} from './lib/tauri'
import { Capsule } from './components/Capsule'
import { Settings } from './components/Settings'
import { Statistics } from './components/Statistics'
import { History } from './components/History'
import { PersonalizationPage } from './components/Personalization'
import { DictionaryPage } from './components/DictionaryPage'
import { ScenesPage } from './components/ScenesPage'
import { Onboarding } from './components/Onboarding'
import { MainLayout } from './components/MainLayout'
import { HomePage } from './components/HomePage'
import { OutputPreview } from './components/OutputPreview'
import { ToastContainer } from './components/Toast'
import { RequiredUpdate, UpdatePrompt } from './components/UpdatePrompt'
import { useUpdateEvents } from './hooks/useUpdateEvents'
import { useUpdateStore } from './stores/updateStore'

function CapsuleApp() {
  useTauriEvents(false)
  useTheme()

  const setConfig = useAppStore((s) => s.setConfig)

  useEffect(() => {
    // Load config so DurationTimer gets the correct max_recording_seconds
    getConfig()
      .then((config) => {
        setConfig(config)
        // Restore UI language from config
        if (config.ui_language && config.ui_language !== i18n.language) {
          i18n.changeLanguage(config.ui_language)
          localStorage.setItem('ui_language', config.ui_language)
        }
      })
      .catch((e) => {
        console.error('Failed to load config in capsule:', e)
      })
  }, [setConfig])

  // Window show is handled by useCapsuleResize (setSize → setPosition → show),
  // which works on both Windows and macOS. The previous rAF-based show approach
  // failed on macOS because WKWebView pauses requestAnimationFrame in hidden windows.
  return <Capsule />
}

function PreviewApp() {
  useTheme()
  const setConfig = useAppStore((s) => s.setConfig)

  useEffect(() => {
    getConfig()
      .then((config) => {
        setConfig(config)
        if (config.ui_language && config.ui_language !== i18n.language) {
          i18n.changeLanguage(config.ui_language)
          localStorage.setItem('ui_language', config.ui_language)
        }
      })
      .catch((e) => {
        console.error('Failed to load config in output preview:', e)
      })
  }, [setConfig])

  return (
    <>
      <OutputPreview />
      <ToastContainer />
    </>
  )
}

function MainApp() {
  useTauriEvents()
  useTheme()
  useUpdateEvents()
  const updateRequired = useUpdateStore((s) => s.state?.status === 'required')

  const onboardingCompleted = useAppStore((s) => s.onboardingCompleted)
  const setOnboardingCompleted = useAppStore((s) => s.setOnboardingCompleted)
  const setConfig = useAppStore((s) => s.setConfig)
  const setSavedConfig = useAppStore((s) => s.setSavedConfig)
  const setHistory = useAppStore((s) => s.setHistory)
  const setDictionary = useAppStore((s) => s.setDictionary)
  const setCorrectionRules = useAppStore((s) => s.setCorrectionRules)
  const setAccessibilityTrusted = useAppStore((s) => s.setAccessibilityTrusted)
  const setPlatformCapabilities = useAppStore((s) => s.setPlatformCapabilities)
  const setHotkeyRegistrationError = useAppStore((s) => s.setHotkeyRegistrationError)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const { route } = useRoute()

  useEffect(() => {
    getConfig()
      .then(async (config) => {
        setConfig(config)
        setSavedConfig(config)
        const done = await loadOnboardingCompleted()
        setOnboardingCompleted(done)
        if (done) {
          try {
            const [
              history,
              dictionary,
              correctionRules,
              platformCapabilities,
              hotkeyRegistrationError,
            ] = await Promise.all([
              getHistory(5000, 0),
              getDictionary(),
              getCorrectionRules(),
              getPlatformCapabilities(),
              getHotkeyRegistrationError(),
            ])
            setHistory(history)
            setDictionary(dictionary)
            setCorrectionRules(correctionRules)
            setPlatformCapabilities(platformCapabilities)
            setHotkeyRegistrationError(hotkeyRegistrationError)
            // Check macOS Accessibility permission
            if (navigator.platform.toUpperCase().indexOf('MAC') >= 0) {
              checkAccessibilityPermission().then((trusted) => {
                setAccessibilityTrusted(trusted)
              })
            }
            // Restore UI language from config
            if (config.ui_language && config.ui_language !== i18n.language) {
              i18n.changeLanguage(config.ui_language)
              localStorage.setItem('ui_language', config.ui_language)
            }
          } catch (e) {
            console.error('Failed to load initial data:', e)
            setLoadError(true)
          }
        }
        setLoaded(true)
      })
      .catch(() => {
        setLoadError(true)
        setLoaded(true)
      })
  }, [
    setOnboardingCompleted,
    setConfig,
    setSavedConfig,
    setHistory,
    setDictionary,
    setCorrectionRules,
    setAccessibilityTrusted,
    setPlatformCapabilities,
    setHotkeyRegistrationError,
  ])

  if (updateRequired)
    return (
      <>
        <RequiredUpdate />
        <ToastContainer />
      </>
    )
  if (!loaded)
    return (
      <div className="flex items-center justify-center h-screen">
        <span className="text-text-tertiary text-[13px]">Loading...</span>
      </div>
    )
  if (loadError)
    return (
      <div className="flex flex-col items-center justify-center h-screen gap-3">
        <span className="text-error text-[13px]">
          {i18n.language.startsWith('zh')
            ? '无法读取应用数据。请检查设置文件后重试。'
            : 'Could not read application data. Check your settings file and retry.'}
        </span>
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-accent text-white rounded-[10px] text-[13px] border-none cursor-pointer hover:bg-accent-hover transition-colors"
        >
          {i18n.language.startsWith('zh') ? '重新读取' : 'Retry'}
        </button>
      </div>
    )
  if (!onboardingCompleted) return <Onboarding />

  return (
    <MainLayout>
      {route === 'home' && <HomePage />}
      {route === 'settings' && <Settings />}
      {route === 'history' && <History />}
      {route === 'statistics' && <Statistics />}
      {route === 'personalization' && <PersonalizationPage />}
      {route === 'dictionary' && <DictionaryPage />}
      {route === 'scenes' && <ScenesPage />}
      <UpdatePrompt />
      <ToastContainer />
    </MainLayout>
  )
}

function App() {
  // Capsule window loads with #capsule hash — detect synchronously, no race condition
  if (window.location.hash === '#capsule') return <CapsuleApp />
  if (window.location.hash === '#ask') return <PreviewApp />
  return <MainApp />
}

export default App
