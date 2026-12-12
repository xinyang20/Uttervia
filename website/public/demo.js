const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const cancelled = Symbol('cancelled')
const copy = document.documentElement.lang.startsWith('en')
  ? {
      transcribing: 'Transcribing…',
      thinking: 'Thinking…',
      hero: {
        text: "Let's walk through the designs together on Friday at 3 PM. Please bring your Figma links.",
        chunks: ["Let's", ' walk through', ' the designs', ' together', ' on Friday', ' at 3 PM', ' please', ' bring', ' your Figma', ' links'],
      },
      dictate: {
        raw: "Um, so let's move tomorrow's standup to 10:30, and I'll, uh, finish reviewing the PR tonight.",
        polished: "Let's move tomorrow's standup to 10:30. I'll finish reviewing the PR tonight.",
        chunks: ['Um, so', " let's move", " tomorrow's", ' standup', ' to 10:30,', " and I'll,", ' uh,', ' finish reviewing', ' the PR', ' tonight'],
      },
      edit: {
        before: 'Jon',
        after: 'John',
        chunks: ['Change', ' Jon', ' to John', ' with', ' an H'],
        edited: 'Edited · John',
        remembered: 'Remembered · John',
      },
      translate: {
        text: '没问题，下周就上线。有任何问题随时告诉我。',
        chunks: ['Yes,', ' it ships', ' next week.', ' Let me know', ' if anything', ' comes up'],
      },
    }
  : {
      transcribing: '转录中…',
      thinking: '思考中…',
      hero: {
        text: '周五下午三点，我们一起过一遍设计稿。记得带上 Figma 链接。',
        chunks: ['周五', '下午', '三点', '我们', '一起', '过一遍', '设计稿，', '记得', '带上', ' Figma ', '链接'],
      },
      dictate: {
        raw: '嗯，那个明天的 standup 改到十点半吧，然后 PR 我今晚 review 完。',
        polished: '明天的 standup 改到十点半，PR 我今晚 review 完。',
        chunks: ['嗯，', '那个', '明天的', ' standup ', '改到', '十点半吧，', '然后', ' PR ', '我今晚', ' review ', '完'],
      },
      edit: {
        before: '王力',
        after: '王立',
        chunks: ['把', '王力的', '力', '改成', '立春的', '立'],
        edited: '已修改 · 王立',
        remembered: '已记住 · 王立',
      },
      translate: {
        text: 'Yes, it ships next week. Let me know if anything comes up.',
        chunks: ['对，', '下周', '上线，', '有什么', '问题', '随时', '跟我说'],
      },
    }

function flash(element) {
  element.classList.remove('flash')
  void element.offsetWidth
  element.classList.add('flash')
}

function createScene(root, script, reset) {
  const capsule = root.querySelector('.capsule')
  const preview = root.querySelector('.cap-preview')
  const timer = root.querySelector('.timer')
  const busyText = root.querySelector('.cap-busy-text')
  const output = root.querySelector('[data-slot="output"]')
  const button = root.querySelector('[data-play]')
  const placeholder = preview.textContent
  let run = 0
  let clock = 0

  const stopClock = () => window.clearInterval(clock)
  const ctx = {
    root,
    output,
    setState(state) {
      capsule.dataset.state = state
      if (state !== 'rec') stopClock()
    },
    async wait(ms, id) {
      await new Promise((resolve) => window.setTimeout(resolve, reducedMotion.matches ? 0 : ms))
      if (id !== run) throw cancelled
    },
    async record(id, chunks) {
      let seconds = 0
      timer.textContent = '0:00'
      preview.textContent = placeholder
      ctx.setState('rec')
      clock = window.setInterval(() => {
        seconds += 1
        timer.textContent = '0:' + String(seconds).padStart(2, '0')
      }, 1000)
      await ctx.wait(900, id)
      preview.textContent = ''
      for (const chunk of chunks) {
        preview.textContent += chunk
        preview.scrollTop = preview.scrollHeight
        await ctx.wait(170 + chunk.length * 45, id)
      }
      await ctx.wait(650, id)
    },
    async busy(id, text, ms) {
      busyText.textContent = text
      ctx.setState('busy')
      await ctx.wait(ms, id)
    },
    async finish(id) {
      ctx.setState('done')
      await ctx.wait(1200, id)
      ctx.setState('idle')
      await ctx.wait(1200, id)
      root.classList.remove('is-typing')
    },
  }

  const stop = () => {
    run += 1
    stopClock()
    root.classList.remove('is-typing')
    ctx.setState('idle')
    reset?.(ctx)
  }

  const play = async () => {
    stop()
    const id = run
    root.classList.add('is-typing')
    try {
      await script(ctx, id)
    } catch (error) {
      if (error !== cancelled) throw error
    }
  }

  button.hidden = false
  button.addEventListener('click', play)
  return { play, stop, ctx }
}

const hero = document.querySelector('[data-scene="hero"]')
const heroText = copy.hero.text
const heroScene = createScene(
  hero,
  async (ctx, id) => {
    ctx.output.textContent = ''
    await ctx.wait(500, id)
    await ctx.record(id, copy.hero.chunks)
    await ctx.busy(id, copy.transcribing, 700)
    ctx.output.textContent = heroText
    flash(ctx.output)
    await ctx.finish(id)
  },
  (ctx) => {
    ctx.output.textContent = heroText
  },
)

const dictate = document.querySelector('[data-scene="dictate"]')
const polish = dictate.closest('.panel').querySelector('[data-polish]')
const dictateText = () => (polish.checked ? copy.dictate.polished : copy.dictate.raw)
const dictateScene = createScene(
  dictate,
  async (ctx, id) => {
    ctx.output.textContent = ''
    await ctx.wait(400, id)
    await ctx.record(id, copy.dictate.chunks)
    await ctx.busy(id, copy.transcribing, 600)
    if (polish.checked) await ctx.busy(id, copy.thinking, 1000)
    ctx.output.textContent = dictateText()
    flash(ctx.output)
    await ctx.finish(id)
  },
  (ctx) => {
    ctx.output.textContent = dictateText()
  },
)
polish.addEventListener('change', () => {
  dictateScene.stop()
  flash(dictateScene.ctx.output)
})

const edit = document.querySelector('[data-scene="edit"]')
const name = edit.querySelector('[data-slot="name"]')
const editStatus = edit.querySelector('[data-edit-status]')
const rememberButton = edit.querySelector('[data-edit="remember"]')
const newTerm = edit.querySelector('[data-dict-new]')
const selectOriginal = () => {
  name.textContent = copy.edit.before
  name.classList.add('selection')
}
const editScene = createScene(
  edit,
  async (ctx, id) => {
    await ctx.wait(400, id)
    await ctx.record(id, copy.edit.chunks)
    await ctx.busy(id, copy.transcribing, 500)
    name.textContent = copy.edit.after
    name.classList.remove('selection')
    flash(name)
    editStatus.textContent = copy.edit.edited
    rememberButton.hidden = !newTerm.hidden
    ctx.setState('edit')
    ctx.root.classList.remove('is-typing')
  },
  selectOriginal,
)
edit.querySelector('.cap-edit').addEventListener('click', (event) => {
  const action = event.target.closest('[data-edit]')?.dataset.edit
  if (action === 'remember') {
    editStatus.textContent = copy.edit.remembered
    rememberButton.hidden = true
    newTerm.hidden = false
    flash(newTerm)
  } else if (action === 'undo') {
    editScene.stop()
  } else if (action === 'dismiss') {
    editScene.ctx.setState('idle')
  }
})

const translate = document.querySelector('[data-scene="translate"]')
const translation = copy.translate.text
const translateScene = createScene(
  translate,
  async (ctx, id) => {
    ctx.output.textContent = ''
    await ctx.wait(400, id)
    await ctx.record(id, copy.translate.chunks)
    await ctx.busy(id, copy.thinking, 1100)
    ctx.output.textContent = translation
    flash(ctx.output)
    await ctx.finish(id)
  },
  (ctx) => {
    ctx.output.textContent = translation
  },
)

const scenes = { dictate: dictateScene, edit: editScene, translate: translateScene }
const tabs = [...document.querySelectorAll('[role="tab"]')]
const played = new Set()
let modesVisible = false

function playOnce(key) {
  if (played.has(key) || reducedMotion.matches) return
  played.add(key)
  scenes[key].play()
}

function selectTab(tab) {
  for (const item of tabs) {
    const selected = item === tab
    item.setAttribute('aria-selected', String(selected))
    item.tabIndex = selected ? 0 : -1
    const panel = document.getElementById(item.getAttribute('aria-controls'))
    panel.hidden = !selected
    if (!selected) scenes[panel.id.replace('panel-', '')].stop()
  }
  if (modesVisible) playOnce(tab.id.replace('tab-', ''))
}

for (const tab of tabs) {
  tab.addEventListener('click', () => selectTab(tab))
  tab.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    const next = tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]
    next.focus()
    selectTab(next)
  })
}

const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      if (entry.target === hero) {
        if (!reducedMotion.matches) heroScene.play()
      } else {
        modesVisible = true
        playOnce(tabs.find((tab) => tab.getAttribute('aria-selected') === 'true').id.replace('tab-', ''))
      }
    }
  },
  { rootMargin: '0px 0px -35% 0px' },
)
observer.observe(hero)
observer.observe(document.querySelector('#modes'))

const sceneOptions = document.querySelectorAll('.scene-options button')
for (const option of sceneOptions) {
  option.addEventListener('click', () => {
    for (const item of sceneOptions) {
      const selected = item === option
      item.setAttribute('aria-pressed', String(selected))
      document.getElementById(item.getAttribute('aria-controls')).hidden = !selected
    }
  })
}
