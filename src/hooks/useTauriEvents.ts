import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { useAppStore } from '../stores/appStore'
import { useAuthStore } from '../stores/authStore'
import { usePipelineFailureStore } from '../stores/pipelineFailureStore'
import type {
  AppConfig,
  EditNotice,
  HistoryEntry,
  ContextProfileSummary,
  SessionSceneView,
  InsertResult,
  PipelineState,
  RecordingDeadlineSnapshot,
  VoiceMode,
} from '../stores/appStore'
import { getDictionary } from '../lib/tauri'
import { toast } from '../components/toast-service'
import {
  capsuleErrorKeyFromPayload,
  pipelineErrorDetailsFromPayload,
  type PipelineErrorPayload,
} from '../lib/capsuleError'
import { invalidateCloudSessionOnce } from '../lib/cloud-session'
import {
  managedCloudIncidentFromPipelineError,
  useCloudServiceStore,
} from '../stores/cloudServiceStore'

type Unlisten = () => void | Promise<void>

interface RecordingDeadlineNotice {
  sessionId: number
  recordingKind: 'dictation' | 'ask'
  secondsRemaining?: number
  effectiveMaxSeconds: number
  providerId: string
  explanationKey: string
}

function formatDeadlineDuration(seconds: number, t: ReturnType<typeof useTranslation>['t']) {
  if (seconds === 60) return t('recordingLimits.durationMinute', { count: 1 })
  if (seconds > 0 && seconds % 60 === 0) {
    return t('recordingLimits.durationMinutes', { count: seconds / 60 })
  }
  return t('recordingLimits.durationSeconds', { count: seconds })
}

function safeUnlisten(unlisten: Unlisten) {
  try {
    Promise.resolve(unlisten()).catch(() => {})
  } catch {
    // Dev HMR can leave Tauri listener handles stale.
  }
}

export function useTauriEvents(withHistory = true) {
  const { t } = useTranslation()
  const {
    setAudioVolume,
    setPartialTranscript,
    setFinalTranscript,
    appendPolishedChunk,
    setPipelineState,
    setRecordingDeadline,
    setActiveVoiceMode,
    setTargetApp,
    setLastInsertResult,
    setLastContext,
    setPipelineError,
    setAccessibilityTrusted,
    setHistory,
    applyPersistedConfigPatch,
    setHotkeyRegistrationError,
  } = useAppStore()

  useEffect(() => {
    let cancelled = false
    let managedRunActive = false
    const unlisteners: Unlisten[] = []

    function addListener<T>(event: string, handler: (payload: T) => void) {
      listen<T>(event, (e) => handler(e.payload))
        .then((unlisten) => {
          if (cancelled) {
            safeUnlisten(unlisten)
          } else {
            unlisteners.push(unlisten)
          }
        })
        .catch((err) => {
          console.error(`Failed to register listener for "${event}":`, err)
        })
    }

    if (withHistory) {
      addListener('dictionary:changed', () => {
        void getDictionary()
          .then((entries) => {
            if (!cancelled) useAppStore.getState().setDictionary(entries)
          })
          .catch(console.error)
      })
    } else {
      addListener<EditNotice>('edit:completed', (editNotice) =>
        useAppStore.setState({ editNotice }),
      )
      addListener<boolean>('edit:selection', (editingSelection) =>
        useAppStore.setState({ editingSelection }),
      )
    }
    addListener<number>('audio:volume', setAudioVolume)
    addListener<string>('stt:partial', setPartialTranscript)
    addListener<string>('stt:final', setFinalTranscript)
    addListener<string>('llm:chunk', appendPolishedChunk)
    addListener<PipelineState>('pipeline:state', (state) => {
      setPipelineState(state)
      if (state === 'preparing') {
        // Global shortcuts start in Rust and bypass useRecording.startRecording.
        useAppStore.getState().resetRecording()
        useAppStore.setState({ editNotice: null, editingSelection: false })
      }
      if (state === 'idle') useAppStore.setState({ editingSelection: false })
      if (state === 'preparing' || state === 'recording') {
        setLastInsertResult(null)
        const config = useAppStore.getState().config
        managedRunActive =
          config.stt_provider === 'cloud' ||
          (config.polish_enabled && config.llm_provider === 'cloud')
      }
      if (state === 'preparing' || state === 'idle') {
        setRecordingDeadline(null)
      }
      if (state === 'preparing' || state === 'recording') {
        // Clear any previous error when starting a new pipeline run
        setPipelineError(null)
        useCloudServiceStore.getState().clearIncident()
      }
      if (state === 'outputting') usePipelineFailureStore.getState().clearFailure()
      if (state === 'idle') {
        // Don't clear pipelineError here — CapsuleError auto-resets after 2.5s.
        // Clearing here would swallow errors from failed start() calls that
        // transition Recording → Idle in rapid succession.
        if (managedRunActive && useAuthStore.getState().user) {
          // The managed request has already completed, so this read cannot add
          // stop-to-output latency and Neon is already awake from real usage.
          void useAuthStore.getState().refreshSubscription()
        }
        managedRunActive = false
      }
    })
    if (withHistory)
      addListener<{ entry: HistoryEntry; limit: number; days: number }>(
        'history:added',
        ({ entry, limit, days }) => {
          const history = useAppStore.getState().history
          const cutoff = new Date(entry.created_at)
          cutoff.setDate(cutoff.getDate() - days)
          setHistory(
            [
              entry,
              ...history.filter(
                (row) => row.id !== entry.id && (!days || new Date(row.created_at) >= cutoff),
              ),
            ]
              .sort((a, b) => b.id - a.id)
              .slice(0, Math.min(5000, Math.max(1, limit))),
          )
        },
      )
    addListener<RecordingDeadlineSnapshot>('recording:deadline', setRecordingDeadline)
    addListener<RecordingDeadlineNotice>('recording:deadline-warning', (payload) => {
      toast(
        t('recordingLimits.deadlineWarning', {
          seconds: payload.secondsRemaining ?? 10,
        }),
        'info',
      )
    })
    addListener<RecordingDeadlineNotice>('recording:deadline-reached', (payload) => {
      toast(
        t('recordingLimits.deadlineReached', {
          duration: formatDeadlineDuration(payload.effectiveMaxSeconds, t),
          reason: t(payload.explanationKey),
        }),
        'info',
      )
    })
    addListener<VoiceMode | null>('pipeline:voice_mode', setActiveVoiceMode)
    addListener<string>('pipeline:target_app', setTargetApp)
    addListener<InsertResult>('pipeline:insert_result', (result) => {
      setLastInsertResult(result)
      if (
        result.status === 'copiedFallback' &&
        result.strategyUsed === 'clipboardCopyOnly' &&
        !result.warningCode
      ) {
        toast(t('capsule.copyOnlyDone'), 'info')
      }
    })
    addListener<ContextProfileSummary>('pipeline:context', setLastContext)
    addListener<SessionSceneView>('pipeline:scene', (sessionScene) =>
      useAppStore.setState({ sessionScene }),
    )
    addListener<PipelineErrorPayload>('pipeline:error', (payload) => {
      const capsuleErrorKey = capsuleErrorKeyFromPayload(payload)
      const message = t(`capsule.errors.${capsuleErrorKey}`)
      const details = pipelineErrorDetailsFromPayload(payload)
      setPipelineError(message)
      usePipelineFailureStore.getState().setFailure({ message, details })
      toast(details ? `${message}\n${details}` : message, 'error')
      if (capsuleErrorKey === 'accessibility_required') {
        setAccessibilityTrusted(false)
      }
      const incident = managedCloudIncidentFromPipelineError(payload, useAppStore.getState().config)
      if (incident) useCloudServiceStore.getState().setIncident(incident)
    })
    addListener<{ code: string; details?: string }>('pipeline:warning', (payload) => {
      const message = t(`errors.${payload.code}`, { details: payload.details ?? '' })
      toast(message, 'info')
    })
    addListener<string>('hotkey:registration-failed', (payload) => {
      setHotkeyRegistrationError(payload)
    })
    addListener<void>('hotkey:registration-recovered', () => {
      setHotkeyRegistrationError(null)
    })
    addListener<void>('auth:session-invalid', () => {
      void invalidateCloudSessionOnce().catch((error) => {
        console.error('Failed to invalidate cloud session:', error)
      })
    })
    addListener<Partial<AppConfig>>('config:patch', (patch) => {
      applyPersistedConfigPatch(patch)
      if (patch.ui_language) {
        i18n.changeLanguage(patch.ui_language)
        localStorage.setItem('ui_language', patch.ui_language)
      }
    })

    addListener<void>('tray:settings', () => {
      window.location.hash = '#/settings'
    })
    addListener<void>('tray:history', () => {
      window.location.hash = '#/history'
    })
    addListener<string>('navigate', (hash) => {
      window.location.hash = hash
    })
    addListener<void>('tray:about', () => {
      window.location.hash = '#/settings'
    })

    return () => {
      cancelled = true
      unlisteners.forEach(safeUnlisten)
    }
  }, [
    setAudioVolume,
    setPartialTranscript,
    setFinalTranscript,
    appendPolishedChunk,
    setPipelineState,
    setRecordingDeadline,
    setActiveVoiceMode,
    setTargetApp,
    setLastInsertResult,
    setLastContext,
    setPipelineError,
    setAccessibilityTrusted,
    setHistory,
    withHistory,
    applyPersistedConfigPatch,
    setHotkeyRegistrationError,
    t,
  ])
}
