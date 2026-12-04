import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ui } from '../types'

type Definition = { kind: 'definition'; heading: string; description: string; eli5: string; code?: string }
type Cheatsheet = { kind: 'cheatsheet'; heading: string; items: { cmd: string; does: string }[] }
type Quiz = { kind: 'quiz'; question: string; choices: string[]; answer: number; explanation: string }
type Mistake = { kind: 'mistake'; heading: string; mistake: string; fix: string; code?: string }
type Slide = Definition | Cheatsheet | Quiz | Mistake
type Deck = { id: string; title: string; match?: string[]; slides: Slide[] }
type Settings = {
  mode: string
  one: string
  active: string[]
  seconds: number
  autoOpen: boolean
  repeatWeak: boolean
  taskAware: boolean
  generate: boolean
}
type Rec = { seen: number; right: number; wrong: number; box: number; dueAt: number; label: string }
type Learning = { version: number; slides: Record<string, Rec> }
type Pick = { deckId: string; index: number; why: string }
type Trigger = { text: string; deckId: string; index: number }
type GenMode = 'level' | 'weak'

const PANE = 'ab-unvibe'
const TITLE = 'Unvibe slides'
const GEN_MODEL = 'sonnet'
const perTopic = 3
const day = 86400000
const boxDays = [0, 1, 3, 7, 21]
const speeds = [15, 30, 45, 60, 90]
const modes = ['mix', 'one', 'project']
const defaults: Settings = {
  mode: 'mix',
  one: '',
  active: [],
  seconds: 45,
  autoOpen: true,
  repeatWeak: true,
  taskAware: true,
  generate: false,
}
const accents = { definition: '#6cb6ff', cheatsheet: '#7ee0a1', quiz: '#f2c14e', mistake: '#ff8a80' }
const kindNames = { definition: 'DEFINITION', cheatsheet: 'CHEATSHEET', quiz: 'QUIZ', mistake: 'COMMON MISTAKE' }
const extTopics: Record<string, string> = {
  rs: 'rust',
  py: 'python',
  ts: 'typescript-react',
  tsx: 'typescript-react',
  js: 'typescript-react',
  jsx: 'typescript-react',
}
const panel = '#171c26'
const WHY_PROMPT = [
  'A learner is watching this session and wants to understand your last turn.',
  'Explain why you worked the way you did, not only what you ran.',
  'Answer with exactly 5 lines and nothing else. Each line starts with its label and a colon:',
  'Goal: what the user wanted, in one sentence.',
  'Approach: what you did, in one or two sentences.',
  'Why: why you picked this approach, in one or two sentences.',
  'Other options: one or two other ways and why you did not pick them.',
  'Learn: one thing the learner should remember from this turn.',
  'Use simple plain English and short sentences. No markdown, no lists, no code blocks.',
].join('\n')

const view = atom({ plugin: 'ab-unvibe', key: 'view' } as const, null)
const ui = atom({ plugin: 'ab-unvibe', key: 'ui' } as const, {
  screen: 'slides',
  isPaused: false,
  isDone: false,
  busy: '',
  offer: '',
  note: '',
  tick: 0,
})

const memory = {
  root: '',
  data: '',
  decks: [] as Deck[],
  settings: defaults,
  learning: { version: 1, slides: {} } as Learning,
  triggers: [] as Trigger[],
  projectTopic: '',
  taskTopic: '',
  elapsed: 0,
  isWorking: false,
  turn: { topicIndex: 0, shown: 0 },
  shownCount: 0,
  sinceReview: 0,
  requeue: [] as (Pick & { at: number })[],
  taskQueue: [] as Pick[],
  history: [] as Pick[],
  why: [] as { label: string; body: string }[],
}

const parse = <T,>(text: string, fallback: T): T => {
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

const isSlide = (value: unknown): value is Slide => {
  const slide = value as Record<string, unknown> | null
  if (!slide || typeof slide !== 'object') return false
  if (slide.kind === 'definition') return isText(slide.heading) && isText(slide.description) && isText(slide.eli5)
  if (slide.kind === 'mistake') return isText(slide.heading) && isText(slide.mistake) && isText(slide.fix)
  if (slide.kind === 'cheatsheet') {
    const items = Array.isArray(slide.items) ? (slide.items as Record<string, unknown>[]) : []
    return isText(slide.heading) && items.length >= 2 && items.every(item => item && isText(item.cmd) && isText(item.does))
  }
  if (slide.kind === 'quiz') {
    const choices = Array.isArray(slide.choices) ? slide.choices : []
    const answer = slide.answer
    const isIndex = typeof answer === 'number' && Number.isInteger(answer) && answer >= 0 && answer < 4
    return isText(slide.question) && choices.length === 4 && choices.every(isText) && isIndex && isText(slide.explanation)
  }
  return false
}

const labelOf = (slide: Slide) => (slide.kind === 'quiz' ? slide.question : slide.heading)

const keyOf = (deckId: string, slide: Slide) => `${deckId}:${labelOf(slide)}`

const deckById = (id: string) => memory.decks.find(deck => deck.id === id)

const slideAt = (pick: { deckId: string; index: number } | null) => {
  const deck = pick ? deckById(pick.deckId) : undefined
  const slide = pick && deck ? deck.slides[pick.index] : undefined
  return deck && slide ? { deck, slide } : null
}

const recOf = (deckId: string, slide: Slide): Rec =>
  memory.learning.slides[keyOf(deckId, slide)] ?? { seen: 0, right: 0, wrong: 0, box: 0, dueAt: 0, label: labelOf(slide) }

const triggerOf = (text: string) => {
  const clean = text.toLowerCase().replace(/<[^>]*>|"[^"]*"|'[^']*'/g, ' ').trim()
  const words = clean.split(/\s+/)
  const first = words[0] ?? ''
  const second = words[1] ?? ''
  if (!/^[a-z][a-z0-9-]+$/.test(first)) return ''
  if (/^[a-z][a-z0-9-]+$/.test(second)) return `${first} ${second}`
  return first.length >= 4 ? first : ''
}

const buildTriggers = () =>
  memory.decks.flatMap(deck =>
    deck.slides.flatMap((slide, index) => {
      const texts = slide.kind === 'cheatsheet' ? slide.items.map(item => item.cmd) : slide.kind === 'quiz' ? [] : [slide.code ?? '']
      return texts
        .map(triggerOf)
        .filter(text => text !== '')
        .map(text => ({ text, deckId: deck.id, index }))
    }),
  )

const matchCommand = (command: string): Pick[] => {
  const spaced = ` ${command.toLowerCase().replace(/[;&|()]/g, ' ')} `
  const hits = memory.triggers.filter(trigger => spaced.includes(` ${trigger.text} `))
  const longest = [...hits].sort((a, b) => b.text.length - a.text.length)
  const unique = longest.filter((hit, at) => longest.findIndex(other => other.deckId === hit.deckId && other.index === hit.index) === at)
  return unique.slice(0, 2).map(hit => ({ deckId: hit.deckId, index: hit.index, why: `Claude just used: ${hit.text}` }))
}

const queueTask = (picks: Pick[]) => {
  const recent = memory.history.slice(-20)
  const isNew = (pick: Pick) =>
    ![...recent, ...memory.taskQueue].some(other => other.deckId === pick.deckId && other.index === pick.index)
  memory.taskQueue = [...memory.taskQueue, ...picks.filter(isNew)].slice(0, 6)
}

const mixTopics = () => {
  const all = memory.decks.map(deck => deck.id)
  const active = memory.settings.active.filter(id => all.includes(id))
  return active.length > 0 ? active : all
}

const topics = () => {
  const settings = memory.settings
  const base =
    settings.mode === 'one' && deckById(settings.one)
      ? [settings.one]
      : settings.mode === 'project' && deckById(memory.projectTopic)
        ? [memory.projectTopic]
        : mixTopics()
  const task = settings.taskAware && deckById(memory.taskTopic) ? [memory.taskTopic] : []
  return [...task, ...base.filter(id => !task.includes(id))]
}

const weakList = () =>
  memory.decks
    .flatMap(deck =>
      deck.slides.map((slide, index) => ({ deck, index, rec: recOf(deck.id, slide) })),
    )
    .filter(item => item.rec.wrong > 0 && item.rec.box < 3)
    .sort((a, b) => b.rec.wrong - b.rec.right - (a.rec.wrong - a.rec.right) || a.rec.box - b.rec.box)

const dueReview = (now: number, current: Pick | null): Pick | null => {
  if (!memory.settings.repeatWeak) return null
  const allowed = topics()
  const due = memory.decks
    .filter(deck => allowed.includes(deck.id))
    .flatMap(deck => deck.slides.map((slide, index) => ({ deckId: deck.id, index, rec: recOf(deck.id, slide) })))
    .filter(item => item.rec.dueAt > 0 && item.rec.dueAt <= now)
    .filter(item => !(current && current.deckId === item.deckId && current.index === item.index))
    .sort((a, b) => a.rec.dueAt - b.rec.dueAt)[0]
  return due ? { deckId: due.deckId, index: due.index, why: 'Review: you marked this before' } : null
}

const bump = ($: EngineInterface, patch: Partial<Ui>) => update($, ui, old => ({ ...old, ...patch, tick: old.tick + 1 }))

const saveRec = async ($: EngineInterface, key: string, rec: Rec) => {
  const path = `${memory.data}/learning.json`
  const text = await $.fs.read(path).catch(() => '')
  const fresh = parse<Learning>(text, { version: 1, slides: {} })
  const next = { version: 1, slides: { ...(fresh.slides ?? {}), [key]: rec } }
  memory.learning = next
  await $.fs.write(path, `${JSON.stringify(next, null, 2)}\n`).catch(() => undefined)
}

const saveSettings = async ($: EngineInterface, patch: Partial<Settings>) => {
  const path = `${memory.data}/settings.json`
  const text = await $.fs.read(path).catch(() => '{}')
  const next = { ...parse<Record<string, unknown>>(text, {}), ...patch }
  memory.settings = { ...memory.settings, ...patch }
  await $.fs.write(path, `${JSON.stringify(next, null, 2)}\n`).catch(() => undefined)
  await bump($, {})
}

const readDecks = async ($: EngineInterface, dir: string): Promise<Deck[]> => {
  const entries = await $.fs.list(dir).catch(() => [])
  const names = entries.map(entry => entry.name).filter(name => name.endsWith('.json')).sort()
  const loaded = await Promise.all(
    names.map(name => $.fs.read(`${dir}/${name}`).then(text => parse<Deck | null>(text, null)).catch(() => null)),
  )
  return loaded
    .filter((deck): deck is Deck => deck !== null && isText(deck.id) && Array.isArray(deck.slides))
    .map(deck => ({ ...deck, slides: deck.slides.filter(isSlide) }))
}

const load = async ($: EngineInterface) => {
  const home = await $.env.get('HOME')
  memory.root = $.plugin.root
  memory.data = `${home}/.claude/ab-unvibe`
  const [own, added] = await Promise.all([readDecks($, `${memory.root}/decks`), readDecks($, `${memory.data}/decks`)])
  const merged = own.map(deck => ({ ...deck, slides: [...deck.slides, ...(added.find(extra => extra.id === deck.id)?.slides ?? [])] }))
  memory.decks = [...merged, ...added.filter(extra => !own.some(deck => deck.id === extra.id))].filter(deck => deck.slides.length > 0)
  const saved = await $.fs.read(`${memory.data}/settings.json`).catch(() => '{}')
  memory.settings = { ...defaults, ...parse<Partial<Settings>>(saved, {}) }
  const learned = await $.fs.read(`${memory.data}/learning.json`).catch(() => '')
  const learning = parse<Learning>(learned, { version: 1, slides: {} })
  memory.learning = { version: 1, slides: learning.slides ?? {} }
  memory.triggers = buildTriggers()
  const found = await Promise.all(
    memory.decks.map(deck =>
      Promise.all((deck.match ?? []).map(file => $.fs.exists(file).catch(() => false))).then(hits => (hits.some(Boolean) ? deck.id : '')),
    ),
  )
  memory.projectTopic = found.find(id => id !== '') ?? ''
}

const show = async ($: EngineInterface, pick: Pick, isBack: boolean) => {
  const found = slideAt(pick)
  if (!found) return
  if (!isBack) memory.history = [...memory.history, pick].slice(-50)
  memory.shownCount += 1
  memory.elapsed = 0
  const rec = recOf(pick.deckId, found.slide)
  await saveRec($, keyOf(pick.deckId, found.slide), { ...rec, seen: rec.seen + 1, label: labelOf(found.slide) })
  await update($, view, () => ({ deckId: pick.deckId, index: pick.index, picked: null, why: pick.why }))
}

const choose = async ($: EngineInterface): Promise<Pick | null> => {
  const ready = memory.requeue.find(item => item.at <= memory.shownCount)
  if (ready) {
    memory.requeue = memory.requeue.filter(item => item !== ready)
    return { deckId: ready.deckId, index: ready.index, why: ready.why }
  }
  const task = memory.taskQueue[0]
  if (task) {
    memory.taskQueue = memory.taskQueue.slice(1)
    return task
  }
  if (memory.sinceReview >= 2) {
    const current = await read($, view)
    const due = dueReview(await $.clock.now(), current)
    if (due) {
      memory.sinceReview = 0
      return due
    }
  }
  const list = topics()
  if (list.length === 0) return null
  if (memory.turn.shown >= perTopic) memory.turn = { topicIndex: memory.turn.topicIndex + 1, shown: 0 }
  const deck = deckById(list[memory.turn.topicIndex % list.length] ?? '')
  if (!deck) return null
  const saved = Number((await $.store.get(`pos.${deck.id}`)) ?? 0)
  const index = saved % deck.slides.length
  await $.store.set(`pos.${deck.id}`, index + 1)
  memory.turn = { ...memory.turn, shown: memory.turn.shown + 1 }
  memory.sinceReview += 1
  const isLast = index === deck.slides.length - 1
  if (isLast && memory.settings.generate) await bump($, { offer: deck.id })
  return { deckId: deck.id, index, why: '' }
}

const advance = async ($: EngineInterface) => {
  const pick = await choose($)
  if (pick) await show($, pick, false)
}

const back = async ($: EngineInterface) => {
  if (memory.history.length < 2) return
  memory.history = memory.history.slice(0, -1)
  const previous = memory.history[memory.history.length - 1]
  if (previous) await show($, previous, true)
}

const applyTopics = async ($: EngineInterface, patch: Partial<Settings>, isPicked: boolean) => {
  await saveSettings($, patch)
  memory.turn = { topicIndex: 0, shown: 0 }
  memory.taskTopic = ''
  memory.taskQueue = []
  const current = await read($, view)
  if (current === null || !topics().includes(current.deckId)) await advance($)
  if (isPicked) await bump($, { screen: 'slides' })
}

const mark = async ($: EngineInterface, pick: Pick, isGood: boolean) => {
  const found = slideAt(pick)
  if (!found) return
  const now = await $.clock.now()
  const rec = recOf(pick.deckId, found.slide)
  const box = isGood ? Math.min(4, Math.max(1, rec.box + 1)) : 0
  const next = {
    ...rec,
    right: rec.right + (isGood ? 1 : 0),
    wrong: rec.wrong + (isGood ? 0 : 1),
    box,
    dueAt: isGood ? now + (boxDays[box] ?? 1) * day : now,
    label: labelOf(found.slide),
  }
  if (!isGood) {
    memory.requeue = [...memory.requeue, { deckId: pick.deckId, index: pick.index, why: 'Again: you missed this', at: memory.shownCount + 3 }]
  }
  await saveRec($, keyOf(pick.deckId, found.slide), next)
  await bump($, {})
}

const slideRules = [
  'Reply with only a JSON array of slides. No other text.',
  'Slide shapes:',
  '{"kind":"definition","heading":"short term","description":"1-2 short plain sentences","eli5":"explain like I am 5 with a real-life example","code":"optional one short command or code line"}',
  '{"kind":"cheatsheet","heading":"short title","items":[{"cmd":"command","does":"what it does"}]} with 4 to 6 items',
  '{"kind":"quiz","question":"...","choices":["a","b","c","d"],"answer":0,"explanation":"1-2 sentences why"} with exactly 4 choices, answer is the 0-based index, vary the right index',
  '{"kind":"mistake","heading":"short title","mistake":"what people do wrong","fix":"the right way","code":"optional"}',
  'Rules: simple plain English, short sentences, no idioms. Every fact and command must be correct. Text must be short.',
].join('\n')

const promptFor = (mode: GenMode, deck: Deck | undefined) => {
  const have = (deck?.slides ?? []).map(labelOf).join('; ')
  if (mode === 'weak') {
    const weak = weakList()
      .filter(item => item.deck.id === deck?.id)
      .slice(0, 5)
      .map(item => item.rec.label)
      .join('; ')
    return [
      `Topic: ${deck?.title}. The learner got these wrong: ${weak}.`,
      'Write 5 new slides that teach these weak points in another way: 2 definition, 1 cheatsheet or mistake, 2 quiz.',
      `Do not repeat these existing slides: ${have}`,
      slideRules,
    ].join('\n\n')
  }
  return [
    `Topic: ${deck?.title}. The learner finished all existing slides.`,
    'Write 8 new slides one level harder: 3 definition, 2 cheatsheet, 2 quiz, 1 mistake.',
    `Do not repeat these existing slides: ${have}`,
    slideRules,
  ].join('\n\n')
}

const generate = async ($: EngineInterface, mode: GenMode, deckId: string) => {
  if (!memory.settings.generate) return bump($, { note: 'Turn on "Generated slides" in Settings first.' })
  const deck = deckById(deckId)
  if (!deck) return undefined
  await bump($, { busy: 'Making slides...', note: '', offer: '' })
  const answer = await $.model
    .complete({ model: GEN_MODEL, prompt: promptFor(mode, deck), maxTokens: 4000, timeoutMs: 120000 })
    .catch(() => null)
  const text = answer && answer.isAnswered ? answer.text : ''
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  const made = (start >= 0 && end > start ? parse<unknown[]>(text.slice(start, end + 1), []) : []).filter(isSlide)
  if (made.length === 0) return bump($, { busy: '', note: 'Could not make slides this time.' })
  const path = `${memory.data}/decks/${deckId}.json`
  const stored = parse<Deck | null>(await $.fs.read(path).catch(() => ''), null)
  const extra = stored && Array.isArray(stored.slides) ? stored.slides : []
  const added = { id: deck.id, title: deck.title, match: deck.match ?? [], slides: [...extra, ...made] }
  await $.fs.write(path, `${JSON.stringify(added, null, 2)}\n`)
  const firstIndex = deck.slides.length
  await load($)
  const why = 'New slide made for you'
  memory.taskQueue = [...made.map((_, at) => ({ deckId, index: firstIndex + at, why })), ...memory.taskQueue].slice(0, 10)
  await bump($, { busy: '', note: `${made.length} new slides added.`, screen: 'slides' })
  return advance($)
}

const practiseWeak = async ($: EngineInterface) => {
  const weak = weakList().slice(0, 5)
  memory.requeue = [
    ...weak.map(item => ({ deckId: item.deck.id, index: item.index, why: 'Practice: weak point', at: 0 })),
    ...memory.requeue,
  ]
  await bump($, { screen: 'slides' })
  await advance($)
}

const noteFile = (path: string) => {
  const name = path.split('/').pop() ?? path
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : ''
  memory.taskTopic = extTopics[ext] ?? memory.taskTopic
}

const noteCommand = (command: string) => {
  if (memory.settings.taskAware) queueTask(matchCommand(command))
}

const explainWhy = async ($: EngineInterface) => {
  await bump($, { busy: 'Asking Claude why...', note: '' })
  const reply = await $.model.fork({ prompt: WHY_PROMPT }).catch(() => null)
  if (!reply || !reply.isAnswered) {
    const reason = reply && !reply.isAnswered ? reply.reason : 'error'
    const note = reason === 'nothing-to-fork' ? 'Nothing to explain yet. Send Claude a message first.' : 'Could not get an answer this time.'

    return bump($, { busy: '', note })
  }
  memory.why = reply.text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .map(line => {
      const at = line.indexOf(':')

      return at > 0 && at < 20 ? { label: line.slice(0, at), body: line.slice(at + 1).trim() } : { label: '', body: line }
    })

  return bump($, { busy: '', note: '' })
}

const open = ($: EngineInterface) => $.ui.open({ id: PANE, title: TITLE })

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'unvibe',
      description: 'Open the learning slides pane',
      argumentHint: 'on | off | why | stats | settings',
    })
    await load($).catch(() => undefined)
    $.clock.every(1000, () => {
      void (async () => {
        const now = await read($, view)
        const state = await read($, ui)
        const found = slideAt(now)
        const isWaitingQuiz = found?.slide.kind === 'quiz' && now?.picked === null
        if (!memory.isWorking || state.isPaused || state.screen !== 'slides' || isWaitingQuiz) return
        memory.elapsed += 1
        if (memory.elapsed >= memory.settings.seconds) await advance($)
      })().catch(() => undefined)
    })

    return next(e)
  })

  on('command.run', { command: 'unvibe' }, async ($, e) => {
    await load($)
    const word = e.args.trim().toLowerCase()
    if (word === 'off') {
      await saveSettings($, { autoOpen: false })

      return { text: 'Unvibe is off. The pane will not open by itself. Type /unvibe on to turn it on again.' }
    }
    if (word === 'on') await saveSettings($, { autoOpen: true })
    const screen = word === 'stats' ? 'stats' : word === 'settings' ? 'settings' : word === 'why' ? 'why' : 'slides'
    await bump($, { screen })
    if ((await read($, view)) === null) await advance($)
    await open($)

    return { text: `Unvibe ${screen} opened. ${memory.decks.length} decks, ${memory.settings.seconds}s per slide.` }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!memory.settings.autoOpen) return next(e)
    memory.isWorking = true
    memory.taskTopic = ''
    await bump($, { isDone: false, note: '' })
      .then(() => advance($))
      .then(() => open($))
      .catch(() => undefined)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    memory.isWorking = false
    await bump($, { isDone: true }).catch(() => undefined)

    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, ($, e, next) => {
    noteCommand(e.command)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Edit' }, ($, e, next) => {
    noteFile(e.file_path)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Write' }, ($, e, next) => {
    noteFile(e.file_path)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Read' }, ($, e, next) => {
    noteFile(e.file_path)

    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const now = await read($, view)
    const state = await read($, ui)
    const found = slideAt(now)
    const settings = memory.settings
    const weak = weakList()
    const go = (screen: Ui['screen']) => bump($, { screen })

    const tabs = (
      <Box gap="sm">
        <Button key="tab-slides" label="Slides" variant={state.screen === 'slides' ? 'primary' : 'secondary'} onPress={() => go('slides')} />
        <Button key="tab-stats" label="Stats" variant={state.screen === 'stats' ? 'primary' : 'secondary'} onPress={() => go('stats')} />
        <Button key="tab-why" label="Why" variant={state.screen === 'why' ? 'primary' : 'secondary'} onPress={() => go('why')} />
        <Button key="tab-settings" label="Settings" variant={state.screen === 'settings' ? 'primary' : 'secondary'} onPress={() => go('settings')} />
      </Box>
    )

    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column">
          <Text size="heading" weight="bold">{state.isDone ? 'Claude is done' : (found?.deck.title ?? 'Unvibe')}</Text>
          <Text size="heading" dimColor>{weak.length > 0 ? `${weak.length} weak points` : 'No weak points yet'}</Text>
        </Box>
      )
    }

    if (state.screen === 'settings') {
      const speedAt = speeds.indexOf(settings.seconds)
      const nextSpeed = speeds[(speedAt + 1) % speeds.length] ?? 45
      const nextMode = modes[(modes.indexOf(settings.mode) + 1) % modes.length] ?? 'mix'
      const toggle = (id: string) => {
        if (settings.mode === 'one') return applyTopics($, { one: id }, true)
        const active = settings.active.length > 0 ? settings.active : memory.decks.map(deck => deck.id)
        const next = active.includes(id) ? active.filter(item => item !== id) : [...active, id]
        return applyTopics($, { active: next }, false)
      }
      const isOn = (id: string) =>
        settings.mode === 'one' ? settings.one === id : settings.active.length === 0 || settings.active.includes(id)
      const row = (label: string, value: string, key: string, press: () => unknown) => (
        <Box gap="sm">
          <Button key={key} label={value} onPress={press} />
          <Text size="heading">{label}</Text>
        </Box>
      )

      return (
        <Box flexDirection="column" gap="md" padding="md">
          <Text size="title" weight="bold">Settings</Text>
          <Box flexDirection="column" gap="sm">
            {row('Unvibe (opens on every message)', settings.autoOpen ? 'On' : 'Off', 'set-open', () => saveSettings($, { autoOpen: !settings.autoOpen }))}
            {row('Seconds per slide', `${settings.seconds}s`, 'set-speed', () => saveSettings($, { seconds: nextSpeed }))}
            {row('Play mode (mix, one topic, match project)', settings.mode, 'set-mode', () => applyTopics($, { mode: nextMode }, false))}
            {row('Repeat slides I got wrong', settings.repeatWeak ? 'On' : 'Off', 'set-weak', () => saveSettings($, { repeatWeak: !settings.repeatWeak }))}
            {row('Show slides about what Claude is doing', settings.taskAware ? 'On' : 'Off', 'set-task', () => saveSettings($, { taskAware: !settings.taskAware }))}
            {row('Generated slides (uses tokens)', settings.generate ? 'On' : 'Off', 'set-gen', () => saveSettings($, { generate: !settings.generate }))}
          </Box>
          <Text size="title" weight="semibold">{settings.mode === 'one' ? 'Topic (pick one)' : 'Topics'}</Text>
          <Box flexDirection="column" gap="xs">
            {memory.decks.map(deck => (
              <Button key={`topic-${deck.id}`} label={`${isOn(deck.id) ? '✓' : '·'} ${deck.title}`} onPress={() => toggle(deck.id)} />
            ))}
          </Box>
          {memory.projectTopic !== '' && <Text size="heading" dimColor>{`This project matches: ${deckById(memory.projectTopic)?.title ?? ''}`}</Text>}
          {tabs}
        </Box>
      )
    }

    if (state.screen === 'why') {
      return (
        <Box flexDirection="column" gap="md" padding="md">
          {tabs}
          <Text size="title" weight="bold">Why Claude did it this way</Text>
          <Text size="heading" dimColor>Claude explains its last turn: the goal, the approach, the reason and the other options. It uses tokens, so it runs only when you press the button.</Text>
          {state.busy === '' && <Button key="why-ask" label={memory.why.length > 0 ? 'Explain the last turn again' : 'Explain the last turn'} variant="primary" onPress={() => explainWhy($)} />}
          {state.busy !== '' && <Text size="heading" color="warning">{state.busy}</Text>}
          {state.note !== '' && <Text size="heading" color="warning">{state.note}</Text>}
          {memory.why.map(item => (
            <Box flexDirection="column" backgroundColor={panel} padding="sm">
              {item.label !== '' && <Text size="heading" weight="bold" color={accents.definition}>{item.label}</Text>}
              <Text size="heading">{item.body}</Text>
            </Box>
          ))}
        </Box>
      )
    }

    if (state.screen === 'stats') {
      const rows = memory.decks.map(deck => {
        const recs = deck.slides.map(slide => ({ slide, rec: recOf(deck.id, slide) }))
        const seen = recs.filter(item => item.rec.seen > 0).length
        const quiz = recs.filter(item => item.slide.kind === 'quiz')
        const right = quiz.reduce((sum, item) => sum + item.rec.right, 0)
        const tries = quiz.reduce((sum, item) => sum + item.rec.right + item.rec.wrong, 0)
        return { deck, seen, score: tries > 0 ? `${Math.round((right / tries) * 100)}%` : 'no quiz yet' }
      })
      const top = weak.slice(0, 5)
      const weakDeck = top[0]?.deck.id ?? ''

      return (
        <Box flexDirection="column" gap="md" padding="md">
          <Text size="title" weight="bold">Stats</Text>
          <Box flexDirection="column" gap="xs" borderStyle="round" backgroundColor={panel} padding="sm">
            {rows.map(item => (
              <Box gap="sm">
                <Text size="heading" weight="semibold">{item.deck.title}</Text>
                <Text size="heading" dimColor>{`seen ${item.seen}/${item.deck.slides.length} · quiz ${item.score}`}</Text>
              </Box>
            ))}
          </Box>
          <Text size="title" weight="semibold" color="error">What you are weak in</Text>
          {top.length === 0 && <Text size="heading" dimColor>Nothing yet. Answer some quizzes first.</Text>}
          {top.map(item => (
            <Box flexDirection="column">
              <Text size="heading">{item.rec.label}</Text>
              <Text size="body" dimColor>{`${item.deck.title} · wrong ${item.rec.wrong}, right ${item.rec.right}`}</Text>
            </Box>
          ))}
          {state.busy !== '' && <Text size="heading" color="warning">{state.busy}</Text>}
          {state.note !== '' && <Text size="heading" dimColor>{state.note}</Text>}
          {top.length > 0 && state.busy === '' && (
            <Box gap="sm">
              <Button key="practise" variant="primary" label="Practise weak" onPress={() => practiseWeak($)} />
              <Button key="gen-weak" label="Make slides for weak points" onPress={() => generate($, 'weak', weakDeck)} />
            </Box>
          )}
          {tabs}
        </Box>
      )
    }

    if (!now || !found) {
      return (
        <Box flexDirection="column" gap="md" padding="md">
          <Text size="heading" dimColor>No slides yet. Send a message or run /unvibe.</Text>
          {tabs}
        </Box>
      )
    }

    const { deck, slide } = found
    const pick: Pick = { deckId: now.deckId, index: now.index, why: now.why ?? '' }
    const accent = accents[slide.kind]
    const status = state.isDone ? 'Claude is done' : state.isPaused ? 'Paused' : ''
    const offerDeck = deckById(state.offer)
    const answer = (choice: number) =>
      update($, view, old => (old && old.picked === null ? { ...old, picked: choice } : old)).then(() =>
        mark($, pick, slide.kind === 'quiz' && choice === slide.answer),
      )
    const rate = (isGood: boolean) => mark($, pick, isGood).then(() => advance($))

    return (
      <Box flexDirection="column" gap="md" padding="md">
        {status !== '' && (
          <Box borderStyle="round" borderColor="success" paddingX="sm">
            <Text size="heading" weight="semibold" color="success">{status}</Text>
          </Box>
        )}
        <Box gap="sm">
          <Text size="body" weight="bold" color={accent}>{kindNames[slide.kind]}</Text>
          <Text size="body" weight="semibold">{deck.title}</Text>
          <Text size="body" dimColor>{`${now.index + 1} / ${deck.slides.length}`}</Text>
        </Box>
        {pick.why !== '' && <Text size="body" color="warning">{pick.why}</Text>}

        {slide.kind === 'definition' && (
          <Box flexDirection="column" gap="md">
            <Text size="title" weight="bold" color={accent}>{slide.heading}</Text>
            <Text size="title">{slide.description}</Text>
            <Box flexDirection="column" gap="xs" borderStyle="round" borderColor={accent} backgroundColor={panel} padding="sm">
              <Text size="body" weight="bold" color={accent}>EXPLAIN LIKE I AM 5</Text>
              <Text size="title">{slide.eli5}</Text>
            </Box>
            {slide.code && (
              <Box borderStyle="round" backgroundColor={panel} padding="sm">
                <Text size="heading" mono color="#7ee0a1">{slide.code}</Text>
              </Box>
            )}
          </Box>
        )}

        {slide.kind === 'cheatsheet' && (
          <Box flexDirection="column" gap="md">
            <Text size="title" weight="bold" color={accent}>{slide.heading}</Text>
            <Box flexDirection="column" gap="sm" borderStyle="round" borderColor={accent} backgroundColor={panel} padding="sm">
              {slide.items.map(item => (
                <Box flexDirection="column">
                  <Text size="heading" mono weight="semibold" color={accent}>{item.cmd}</Text>
                  <Text size="heading">{item.does}</Text>
                </Box>
              ))}
            </Box>
          </Box>
        )}

        {slide.kind === 'quiz' && (
          <Box flexDirection="column" gap="md">
            <Text size="title" weight="bold" color={accent}>{slide.question}</Text>
            {now.picked === null && (
              <Box flexDirection="column" gap="sm">
                {slide.choices.map((choice, index) => (
                  <Button key={`choice-${index}`} label={`${index + 1}.  ${choice}`} hotkey={String(index + 1)} onPress={() => answer(index)} />
                ))}
              </Box>
            )}
            {now.picked !== null && (
              <Box flexDirection="column" gap="sm">
                {slide.choices.map((choice, index) => (
                  <Text
                    size="title"
                    color={index === slide.answer ? 'success' : index === now.picked ? 'error' : undefined}
                    dimColor={index !== slide.answer && index !== now.picked}
                  >
                    {`${index === slide.answer ? '✓' : index === now.picked ? '✗' : ' '} ${index + 1}.  ${choice}`}
                  </Text>
                ))}
                <Box flexDirection="column" gap="xs" borderStyle="round" borderColor={now.picked === slide.answer ? 'success' : 'error'} backgroundColor={panel} padding="sm">
                  <Text size="title" weight="bold" color={now.picked === slide.answer ? 'success' : 'error'}>
                    {now.picked === slide.answer ? 'Right.' : 'Not right.'}
                  </Text>
                  <Text size="title">{slide.explanation}</Text>
                </Box>
              </Box>
            )}
          </Box>
        )}

        {slide.kind === 'mistake' && (
          <Box flexDirection="column" gap="md">
            <Text size="title" weight="bold" color={accent}>{slide.heading}</Text>
            <Box flexDirection="column" gap="xs" borderStyle="round" borderColor="error" backgroundColor={panel} padding="sm">
              <Text size="body" weight="bold" color="error">MISTAKE</Text>
              <Text size="title">{slide.mistake}</Text>
            </Box>
            <Box flexDirection="column" gap="xs" borderStyle="round" borderColor="success" backgroundColor={panel} padding="sm">
              <Text size="body" weight="bold" color="success">DO THIS</Text>
              <Text size="title">{slide.fix}</Text>
            </Box>
            {slide.code && (
              <Box borderStyle="round" backgroundColor={panel} padding="sm">
                <Text size="heading" mono color="#7ee0a1">{slide.code}</Text>
              </Box>
            )}
          </Box>
        )}

        {slide.kind !== 'quiz' && (
          <Box gap="sm">
            <Button key="got" label="Got it" hotkey="g" onPress={() => rate(true)} />
            <Button key="again" label="Show again" hotkey="a" onPress={() => rate(false)} />
          </Box>
        )}

        {state.busy !== '' && <Text size="heading" color="warning">{state.busy}</Text>}
        {state.note !== '' && <Text size="heading" dimColor>{state.note}</Text>}

        {offerDeck && state.busy === '' && (
          <Box flexDirection="column" gap="xs" borderStyle="round" borderColor="warning" padding="sm">
            <Text size="heading">{`You finished ${offerDeck.title}. Make 8 harder slides? This uses tokens.`}</Text>
            <Box gap="sm">
              <Button key="offer-yes" variant="primary" label="Make them" onPress={() => generate($, 'level', offerDeck.id)} />
              <Button key="offer-no" label="Not now" onPress={() => bump($, { offer: '' })} />
            </Box>
          </Box>
        )}

        <Box gap="sm">
          <Button key="back" label="Back" hotkey="b" onPress={() => back($)} />
          <Button key="next" variant="primary" label="Next" hotkey="n" onPress={() => advance($)} />
          <Button key="pause" label={state.isPaused ? 'Resume' : 'Pause'} hotkey="p" onPress={() => bump($, { isPaused: !state.isPaused })} />
        </Box>
        {tabs}
      </Box>
    )
  })
}
