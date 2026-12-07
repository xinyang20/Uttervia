import { useTranslation } from 'react-i18next'
import type { SceneAppTarget, SceneTargetRule, SceneWebsiteTarget } from '../tauri'
import type {
  AppConfig,
  ContextFamily,
  CustomScene,
  PolishStyle,
  SceneCjkSpacing,
  SceneFormat,
  SceneFormatting,
  SceneReplacement,
  SceneStyle,
  SceneTone,
} from '../../stores/appStore'

export const SCENE_REPLACEMENTS_MAX = 30
const REPLACEMENT_MAX_CHARS = 200

const POLISH_STYLES: Array<PolishStyle | ''> = [
  '',
  'minimal',
  'clean',
  'structured',
  'professional',
]
const TONES: SceneTone[] = ['', 'casual', 'neutral', 'formal']
const FORMATS: SceneFormat[] = ['', 'paragraph', 'line_breaks', 'list', 'markdown']
const SPACING: SceneCjkSpacing[] = ['', 'add', 'remove']

/** Categories shown on the Scenes page, each with its own scene. */
export const CATEGORY_FAMILIES: ContextFamily[] = [
  'work_chat',
  'personal_chat',
  'document',
  'prompt_or_code',
  'developer_collaboration',
]

/** Categories an app can be assigned to; `general` means the app has no category. */
export const SCENE_FAMILIES: ContextFamily[] = [...CATEGORY_FAMILIES, 'general']

function pick<T extends string>(value: unknown, allowed: T[]): T {
  return typeof value === 'string' && (allowed as string[]).includes(value)
    ? (value as T)
    : allowed[0]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeSceneStyle(value: unknown): SceneStyle {
  const style = isRecord(value) ? value : {}
  return {
    polish_style: pick(style.polish_style, POLISH_STYLES),
    tone: pick(style.tone, TONES),
    format: pick(style.format, FORMATS),
  }
}

function normalizeReplacement(value: unknown, keepEmpty: boolean): SceneReplacement | null {
  if (!isRecord(value) || typeof value.pattern !== 'string') return null
  const pattern = value.pattern.replace(/\0/g, '').slice(0, REPLACEMENT_MAX_CHARS)
  if (!pattern && !keepEmpty) return null
  return {
    pattern,
    replacement:
      typeof value.replacement === 'string'
        ? value.replacement.replace(/\0/g, '').slice(0, REPLACEMENT_MAX_CHARS)
        : '',
    regex: value.regex === true,
    enabled: value.enabled !== false,
  }
}

/** `keepEmpty` keeps rows the user is still filling in; saved scenes drop them. */
export function normalizeSceneFormatting(value: unknown, keepEmpty = false): SceneFormatting {
  const formatting = isRecord(value) ? value : {}
  const replacements = Array.isArray(formatting.replacements) ? formatting.replacements : []
  return {
    drop_trailing_period: formatting.drop_trailing_period === true,
    cjk_spacing: pick(formatting.cjk_spacing, SPACING),
    fullwidth_punctuation: formatting.fullwidth_punctuation === true,
    replacements: replacements
      .map((rule) => normalizeReplacement(rule, keepEmpty))
      .filter((rule): rule is SceneReplacement => rule !== null)
      .slice(0, SCENE_REPLACEMENTS_MAX),
  }
}

/** Mirrors the Rust regex syntax closely enough to flag obvious mistakes before saving. */
export function invalidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'u')
    return false
  } catch {
    return true
  }
}

export function sceneSummary(scene: CustomScene, copy: SceneCopy): string[] {
  const style = normalizeSceneStyle(scene.style)
  const formatting = normalizeSceneFormatting(scene.formatting)
  const enabledRules = formatting.replacements.filter((rule) => rule.enabled).length
  return [
    style.polish_style && copy.polishStyles[style.polish_style],
    style.tone && copy.tones[style.tone],
    style.format && copy.formats[style.format],
    formatting.drop_trailing_period && copy.dropTrailingPeriodShort,
    formatting.cjk_spacing && copy.spacing[formatting.cjk_spacing],
    formatting.fullwidth_punctuation && copy.fullwidthShort,
    enabledRules > 0 && copy.replacementCount(enabledRules),
  ].filter((item): item is string => Boolean(item))
}

export type SceneCopy = ReturnType<typeof sceneCopy>

export function useSceneCopy(): SceneCopy {
  const { i18n } = useTranslation()
  return sceneCopy(i18n?.language ?? 'en')
}

export function sceneCopy(language: string) {
  const zh = language.startsWith('zh')
  return zh
    ? {
        pageDescription:
          '按正在使用的应用选用场景，调整整理方式和文字格式。可以使用默认场景，也可以自己新建、修改或删除。',
        enabledLabel: '场景优化',
        enabledHint: '关闭后所有应用都使用默认整理，不应用任何场景。',
        noAiHint: '未开启 AI 整理时，场景只应用文字处理规则。',
        categoriesTitle: '应用归类',
        categoriesHint:
          '每类应用使用一个场景；识别出的邮件应用会自动使用“邮件”场景，未归类的应用不使用场景。下方“本机应用”列出每个应用实际使用的场景，可以多选后单独设置；录音时也可以从浮窗切换并勾选“记住”。',
        noScene: '不使用场景',
        families: {
          work_chat: '工作聊天',
          personal_chat: '个人聊天',
          document: '文档笔记',
          developer_collaboration: '代码协作',
          prompt_or_code: 'AI 提示词与编辑器',
          general: '其他应用',
        } satisfies Record<ContextFamily, string>,
        scenesTitle: '我的场景',
        newScene: '新建场景',
        restorePresets: '恢复默认场景',
        restoredPresets: '已恢复默认场景',
        noScenes: '还没有场景。可以新建，或恢复默认场景。',
        usedBy: '用于',
        notUsed: '暂未分配给任何应用类别',
        usedByApps: (count: number) => `用于 ${count} 个本机应用`,
        edit: '编辑',
        duplicate: '复制',
        copyName: (name: string) => `${name} 副本`,
        remove: '删除',
        removeConfirm: '删除这个场景？使用它的应用类别会改为不使用场景。',
        cancel: '取消',
        save: '保存',
        resetPreset: '恢复此场景默认设置',
        name: '名称',
        description: '说明',
        styleTitle: '整理方式',
        styleHint: '开启 AI 整理时生效。',
        polishStyle: '整理力度',
        tone: '语气',
        format: '格式',
        polishStyles: {
          '': '跟随默认',
          minimal: '尽量保留原话',
          clean: '轻度整理',
          structured: '分点整理',
          professional: '工作沟通',
        } satisfies Record<PolishStyle | '', string>,
        tones: { '': '不指定', casual: '随意', neutral: '中性', formal: '正式' } satisfies Record<
          SceneTone,
          string
        >,
        formats: {
          '': '不指定',
          paragraph: '段落',
          line_breaks: '短句换行',
          list: '多项时用列表',
          markdown: 'Markdown',
        } satisfies Record<SceneFormat, string>,
        textRulesTitle: '文字处理',
        textRulesHint: '在 AI 整理之后按顺序执行；不开启 AI 整理时也会生效。',
        dropTrailingPeriod: '去掉最后的句号',
        dropTrailingPeriodShort: '去掉末尾句号',
        cjkSpacing: '中英文之间的空格',
        spacing: {
          '': '保持原样',
          add: '添加空格',
          remove: '去掉空格',
        } satisfies Record<SceneCjkSpacing, string>,
        fullwidth: '中文后的英文标点改为中文标点',
        fullwidthShort: '中文标点',
        extraTitle: '补充要求',
        extraHint: '写给 AI 的额外说明，开启 AI 整理时生效。不能要求补充原话没有的事实。',
        replacementsTitle: '替换规则',
        replacementCount: (count: number) => `${count} 条替换`,
        replacementsHint:
          '按顺序在整理后的文字中查找并替换。勾选“正则”后可使用正则表达式，替换内容中可用 $1 引用分组。',
        pattern: '查找',
        replacement: '替换为',
        regex: '正则',
        ruleEnabled: '启用',
        addRule: '添加规则',
        removeRule: '删除规则',
        invalidRegex: '正则表达式有误，这条规则不会执行',
        previewTitle: '试一下',
        previewHint: '用当前设置整理一段示例，不会保存。',
        previewSample:
          '嗯那个明天下午三点的会我可能要晚到十分钟, 你们先开始吧, 然后把PRD的链接发我一下.',
        previewRun: '整理示例',
        previewRunning: '整理中…',
        previewAiOff: 'AI 整理未开启，示例只演示文字处理规则。',
        previewUsedAi: '已使用当前配置的模型整理。',
        previewRulesOnly: '只应用了文字处理规则。',
        previewFailed: '示例整理失败',
        saveError: '保存失败，请重试。',
        apps: {
          title: '本机应用',
          hint: '列出本机已安装的应用，以及它们当前实际使用的场景。勾选多个应用后可以一次性设置场景或归类。',
          websitesHint:
            '在浏览器中打开这些网站时按下面的类别选用场景。录音时在浮窗里勾选“记住”保存的网站会显示为“单独设置”，可以多选后修改或恢复自动识别。',
          tabApps: '本机应用',
          tabWebsites: '网站',
          search: '搜索应用名称或 Bundle ID',
          allFamilies: '全部类别',
          allScenes: '全部场景',
          rescan: '重新扫描',
          scanning: '正在读取本机应用…',
          scanFailed: '无法读取本机应用列表。',
          empty: '没有符合条件的应用。',
          count: (count: number) => `${count} 个应用`,
          selectAll: (count: number) => `全选当前结果（${count}）`,
          selected: (count: number) => `已选 ${count} 个`,
          setScene: '设置场景',
          setFamily: '改归类',
          keepFamily: '类别不变',
          keepScene: '场景不变',
          applyChanges: '应用',
          followFamily: '跟随类别',
          reset: '恢复自动识别',
          clear: '取消选择',
          updated: (count: number) => `已更新 ${count} 个应用`,
          updateFailed: '批量设置失败，请重试。',
          source: {
            custom: '单独设置',
            builtin: '自动识别',
            unrecognized: '未识别',
          } satisfies Record<AppRuleSource, string>,
          sceneNone: '不使用场景',
          viewCategory: (name: string) => `查看${name}的应用`,
          allSources: '全部来源',
          notInstalled: '未在本机找到',
          hideOfficial: '隐藏官方应用',
          hideOfficialHint: '隐藏 Bundle ID 中包含 apple 的应用',
        },
        shortcutLabel: '切换本次场景',
        shortcutHint: '录音时按下可依次切换为自动、各个场景和不使用场景，只影响当前这次听写。',
        capsule: {
          chip: '本次场景',
          menu: '本次听写使用的场景',
          auto: (name: string | null) => `自动（${name ?? '不使用场景'}）`,
          off: '不使用场景',
          remember: (app: string) => `以后在 ${app} 中使用这个选择`,
          rememberUnavailable: '当前应用无法单独记住',
          remembered: '已记住',
          failed: '切换失败',
        },
        importExport: { export: '导出', import: '导入' },
      }
    : {
        pageDescription:
          'Pick a scene for the app you are typing in to adjust polishing and text formatting. Use the default scenes or create, edit, and delete your own.',
        enabledLabel: 'Scene adaptation',
        enabledHint: 'When off, every app uses default polishing and no scene.',
        noAiHint: 'With AI polish off, scenes only apply their text rules.',
        categoriesTitle: 'App categories',
        categoriesHint:
          'Each app category uses one scene. Recognized mail apps use the Email scene automatically, and apps without a category use no scene. “Local apps” below shows the scene each app actually uses and lets you set several at once. You can also switch in the capsule while recording and check “Remember”.',
        noScene: 'No scene',
        families: {
          work_chat: 'Work chat',
          personal_chat: 'Personal chat',
          document: 'Docs and notes',
          developer_collaboration: 'Code collaboration',
          prompt_or_code: 'AI prompts and editors',
          general: 'Other apps',
        } satisfies Record<ContextFamily, string>,
        scenesTitle: 'My scenes',
        newScene: 'New scene',
        restorePresets: 'Restore default scenes',
        restoredPresets: 'Default scenes restored',
        noScenes: 'No scenes yet. Create one or restore the default scenes.',
        usedBy: 'Used for',
        notUsed: 'Not assigned to any app category',
        usedByApps: (count: number) => `Used by ${count} local app${count === 1 ? '' : 's'}`,
        edit: 'Edit',
        duplicate: 'Duplicate',
        copyName: (name: string) => `${name} copy`,
        remove: 'Delete',
        removeConfirm: 'Delete this scene? App categories using it will switch to no scene.',
        cancel: 'Cancel',
        save: 'Save',
        resetPreset: 'Restore this scene’s defaults',
        name: 'Name',
        description: 'Description',
        styleTitle: 'Polishing',
        styleHint: 'Applies when AI polish is on.',
        polishStyle: 'Rewrite strength',
        tone: 'Tone',
        format: 'Format',
        polishStyles: {
          '': 'Use default',
          minimal: 'Keep wording',
          clean: 'Light cleanup',
          structured: 'Itemize',
          professional: 'Work message',
        } satisfies Record<PolishStyle | '', string>,
        tones: {
          '': 'Not set',
          casual: 'Casual',
          neutral: 'Neutral',
          formal: 'Formal',
        } satisfies Record<SceneTone, string>,
        formats: {
          '': 'Not set',
          paragraph: 'Paragraphs',
          line_breaks: 'Short lines',
          list: 'List when several items',
          markdown: 'Markdown',
        } satisfies Record<SceneFormat, string>,
        textRulesTitle: 'Text rules',
        textRulesHint: 'Run in order after AI polish, and also when AI polish is off.',
        dropTrailingPeriod: 'Remove the final period',
        dropTrailingPeriodShort: 'No final period',
        cjkSpacing: 'Spaces between Chinese and Latin text',
        spacing: {
          '': 'Keep as is',
          add: 'Add spaces',
          remove: 'Remove spaces',
        } satisfies Record<SceneCjkSpacing, string>,
        fullwidth: 'Use Chinese punctuation after Chinese text',
        fullwidthShort: 'Chinese punctuation',
        extraTitle: 'Extra instructions',
        extraHint:
          'Additional guidance for the AI when polish is on. It cannot ask for facts that were not spoken.',
        replacementsTitle: 'Replacements',
        replacementCount: (count: number) => `${count} replacement${count === 1 ? '' : 's'}`,
        replacementsHint:
          'Find and replace in the polished text, in order. Check “Regex” to use a regular expression; $1 refers to a group.',
        pattern: 'Find',
        replacement: 'Replace with',
        regex: 'Regex',
        ruleEnabled: 'On',
        addRule: 'Add rule',
        removeRule: 'Delete rule',
        invalidRegex: 'Invalid regular expression; this rule will be skipped',
        previewTitle: 'Try it',
        previewHint: 'Polish a sample with the current settings. Nothing is saved.',
        previewSample:
          'um so I might be like ten minutes late for the 3 pm meeting tomorrow, you guys go ahead and start. also send me the PRD link.',
        previewRun: 'Polish sample',
        previewRunning: 'Polishing…',
        previewAiOff: 'AI polish is off, so the sample only shows text rules.',
        previewUsedAi: 'Polished with the configured model.',
        previewRulesOnly: 'Only text rules were applied.',
        previewFailed: 'Could not polish the sample',
        saveError: 'Could not save. Please try again.',
        apps: {
          title: 'Local apps',
          hint: 'Apps installed on this Mac and the scene each one actually uses. Select several apps to set their scene or category at once.',
          websitesHint:
            'When these websites are open in a browser, scenes follow the categories below.',
          tabApps: 'Local apps',
          tabWebsites: 'Websites',
          search: 'Search by app name or bundle ID',
          allFamilies: 'All categories',
          allScenes: 'All scenes',
          rescan: 'Scan again',
          scanning: 'Reading local apps…',
          scanFailed: 'Could not read the list of local apps.',
          empty: 'No apps match.',
          count: (count: number) => `${count} app${count === 1 ? '' : 's'}`,
          selectAll: (count: number) => `Select all results (${count})`,
          selected: (count: number) => `${count} selected`,
          setScene: 'Set scene',
          setFamily: 'Set category',
          keepFamily: 'Keep category',
          keepScene: 'Keep scene',
          applyChanges: 'Apply',
          followFamily: 'Follow category',
          reset: 'Restore automatic',
          clear: 'Clear selection',
          updated: (count: number) => `Updated ${count} app${count === 1 ? '' : 's'}`,
          updateFailed: 'Could not update the selected apps. Please try again.',
          source: {
            custom: 'Own rule',
            builtin: 'Recognized',
            unrecognized: 'Not recognized',
          } satisfies Record<AppRuleSource, string>,
          sceneNone: 'No scene',
          viewCategory: (name: string) => `Show apps in ${name}`,
          allSources: 'All sources',
          notInstalled: 'Not found on this Mac',
          hideOfficial: 'Hide Apple apps',
          hideOfficialHint: 'Hides apps whose bundle ID contains “apple”',
        },
        shortcutLabel: 'Switch scene for this dictation',
        shortcutHint:
          'Press while recording to cycle through automatic, each scene, and no scene. Only the current dictation is affected.',
        capsule: {
          chip: 'Scene for this dictation',
          menu: 'Scene for this dictation',
          auto: (name: string | null) => `Automatic (${name ?? 'no scene'})`,
          off: 'No scene',
          remember: (app: string) => `Always use this choice in ${app}`,
          rememberUnavailable: 'This app cannot be remembered separately',
          remembered: 'Remembered',
          failed: 'Could not switch',
        },
        importExport: { export: 'Export', import: 'Import' },
      }
}

type SceneConfig = Pick<
  AppConfig,
  'context_adaptation_enabled' | 'custom_scenes' | 'family_scene_assignments'
>

export function familyScene(config: SceneConfig, family: ContextFamily): CustomScene | null {
  if (!config.context_adaptation_enabled) return null
  const id = config.family_scene_assignments.find((item) => item.family === family)?.scene_id
  return config.custom_scenes.find((scene) => scene.id === id) ?? null
}

type RuleTarget = {
  builtinFamily: ContextFamily
  builtinSceneId?: string | null
  mapping: SceneTargetRule | null
}

export function effectiveAppFamily(target: RuleTarget): ContextFamily {
  return target.mapping?.enabled ? target.mapping.family : target.builtinFamily
}

/**
 * Mirrors `scenes::automatic_scene` in Rust: the app rule (or, without one, the scene automatic
 * recognition suggests) first, then the app category.
 */
export function effectiveAppScene(config: SceneConfig, target: RuleTarget): CustomScene | null {
  if (!config.context_adaptation_enabled) return null
  const own = target.mapping?.enabled ? target.mapping.sceneId : (target.builtinSceneId ?? null)
  if (own === 'none') return null
  const fixed = own ? config.custom_scenes.find((scene) => scene.id === own) : null
  return fixed ?? familyScene(config, effectiveAppFamily(target))
}

export type AppRuleSource = 'custom' | 'builtin' | 'unrecognized'

export function appRuleSource(target: SceneAppTarget | SceneWebsiteTarget): AppRuleSource {
  if (target.mapping?.enabled) return 'custom'
  return 'recognized' in target && !target.recognized ? 'unrecognized' : 'builtin'
}

/** Apps made by Apple, which the local app list can hide. */
export function isOfficialApp(app: SceneAppTarget): boolean {
  return app.id.toLowerCase().includes('apple')
}
