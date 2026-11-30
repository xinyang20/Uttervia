import { invoke } from '@tauri-apps/api/core'

export interface PersonalizationSample {
  id: number
  original_text: string
  corrected_text: string
  context_family: string
  created_at: string
}

export interface PersonalizationState {
  enabled: boolean
  style_instructions: string
  samples: PersonalizationSample[]
}

export function getPersonalization(): Promise<PersonalizationState> {
  return invoke('get_personalization')
}

export function savePersonalizationSettings(
  enabled: boolean,
  styleInstructions: string,
): Promise<PersonalizationState> {
  return invoke('save_personalization_settings', { enabled, styleInstructions })
}

export function teachPersonalization(
  originalText: string,
  correctedText: string,
  contextFamily: string,
): Promise<PersonalizationState> {
  return invoke('teach_personalization', { originalText, correctedText, contextFamily })
}

export function deletePersonalizationSample(id: number): Promise<void> {
  return invoke('delete_personalization_sample', { id })
}

export function clearPersonalizationSamples(): Promise<void> {
  return invoke('clear_personalization_samples')
}

export function personalizationCopy(language: string) {
  return language.startsWith('zh')
    ? {
        title: '个人风格',
        description: '告诉 Uttervia 你的表达偏好，并用修改过的历史文字教它。',
        enabled: '在润色和选区改写时使用个人风格和修改样例',
        instructions: '表达偏好',
        placeholder: '例如：保留英文技术名词；用短句；聊天时不要客套；没有明确列举时不要使用列表。',
        privacy:
          '设置和样例保存在本机，保存样例不会调用模型。启用后，表达偏好和最多两条相关修改样例会用于润色和整段改写；如果选择云端模型，它们会随文字发送到你配置的服务商，使用本地模型则在本机处理。关闭后不参与润色。',
        save: '保存设置',
        saving: '保存中…',
        saved: '个人风格已保存',
        samples: '修改样例',
        sampleLimit: '保留最近 200 条；同一原文在同一场景下再次修改，会更新原来的样例。',
        empty: '还没有修改样例。到历史记录中选择“修改并学习”，保存你更喜欢的表达。',
        original: '原输出',
        corrected: '我更喜欢的表达',
        remove: '删除样例',
        clear: '清空样例',
        clearConfirm: '清空全部修改样例？表达偏好和历史记录会保留。',
        confirm: '确认清空',
        cancel: '取消',
        loading: '正在读取个人风格…',
        loadError: '无法读取个人风格，请重试。',
        saveError: '保存失败，请重试。',
        deleteError: '删除失败，请重试。',
        retry: '重试',
        teach: '修改并学习',
        teachSave: '保存并学习',
        teachHint:
          '修改下面的文字，保存为后续润色的参考，不会创建整句替换规则或修改其他应用中的文字。',
        teachSuccess: '修改样例已保存',
        teachDisabled: '样例已保存；在“个人风格”中启用后才会用于润色',
      }
    : {
        title: 'Personal style',
        description: 'Tell Uttervia how you write and teach it with corrections from your history.',
        enabled: 'Use my style and examples for polishing and selection rewrites',
        instructions: 'Writing preferences',
        placeholder:
          'For example: keep English technical terms; use short sentences; avoid formal greetings in chat; use lists only when I enumerate.',
        privacy:
          'Settings and examples are stored on this device. Saving an example does not call a model. When enabled, up to two relevant corrections and your preferences are used for polishing and passage rewrites. A cloud model receives them with your text; a local model processes them on this device. They are not used when disabled.',
        save: 'Save settings',
        saving: 'Saving…',
        saved: 'Personal style saved',
        samples: 'Correction examples',
        sampleLimit:
          'Keeps the latest 200 examples. Saving another correction for the same original text and context updates its existing example.',
        empty:
          'No examples yet. Choose “Correct & teach” in History and save the wording you prefer.',
        original: 'Original output',
        corrected: 'My preferred wording',
        remove: 'Delete example',
        clear: 'Clear examples',
        clearConfirm:
          'Clear all correction examples? Your preferences and dictation history will remain.',
        confirm: 'Confirm clear',
        cancel: 'Cancel',
        loading: 'Loading personal style…',
        loadError: 'Could not load personal style. Please try again.',
        saveError: 'Could not save. Please try again.',
        deleteError: 'Could not delete. Please try again.',
        retry: 'Retry',
        teach: 'Correct & teach',
        teachSave: 'Save & teach',
        teachHint:
          'Edit the text below to guide future polishing. This will not create a whole-sentence replacement rule or change text in another app.',
        teachSuccess: 'Correction example saved',
        teachDisabled: 'Example saved. Enable Personal style to use it when polishing.',
      }
}
