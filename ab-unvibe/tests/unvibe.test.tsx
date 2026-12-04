import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const DATA = '/h/.claude/ab-unvibe'

const GIT = {
  id: 'git',
  title: 'Git',
  match: [],
  slides: [
    { kind: 'quiz', question: 'Q1?', choices: ['a', 'b', 'c', 'd'], answer: 2, explanation: 'Because.' },
    { kind: 'definition', heading: 'Commit', description: 'd', eli5: 'e' },
    { kind: 'definition', heading: 'Branch', description: 'd', eli5: 'e' },
    { kind: 'cheatsheet', heading: 'Rebase', items: [{ cmd: 'git rebase <branch>', does: 'x' }, { cmd: 'git stash', does: 'y' }] },
  ],
}

const VIM = { id: 'vim', title: 'Vim', match: [], slides: [{ kind: 'definition', heading: 'Normal mode', description: 'd', eli5: 'e' }] }

const PANE = {
  plugin: 'ab-unvibe',
  component: 'Pane',
  requestId: 'ab-unvibe',
  surface: 'desktop',
  props: {
    title: 'Unvibe slides',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const entry = (name: string) => ({ name, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false })

const world = (on: On, shipped: Record<string, unknown>, data: Record<string, unknown>, opened: string[] = []) => {
  const own = new Map(Object.entries(shipped).map(([name, deck]) => [name, JSON.stringify(deck)]))
  const files = new Map(Object.entries(data).map(([path, value]) => [`${DATA}/${path}`, JSON.stringify(value)]))
  mock.clock(on)
  mock.store(on)
  on('env.get', () => ({ value: '/h' }))
  on('fs.list', (_, e) => {
    const prefix = `${e.path}/`
    const mine = [...files.keys()].filter(path => path.startsWith(prefix)).map(path => entry(path.slice(prefix.length)))

    return { value: e.path.startsWith(DATA) ? mine : [...own.keys()].map(entry) }
  })
  on('fs.read', (_, e) => {
    const text = e.path.startsWith(DATA) ? files.get(e.path) : own.get(e.path.split('/').pop() ?? '')
    if (text === undefined) throw new Error('missing')

    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.exists', () => ({ value: false }))
  on('command.register', () => ({ value: { command: 'unvibe' } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)

    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))

  return files
}

test('a wrong quiz answer is saved and a used command brings its slide', async ($, on) => {
  const files = world(on, { 'git.json': GIT }, {})

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'unvibe', args: '' })

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Q1/ }))?.text).toBe('Q1?')

  await ui.press({ key: 'choice-0' })
  const learned = JSON.parse(files.get(`${DATA}/learning.json`) ?? '{}')
  expect(learned.slides['git:Q1?'].wrong).toBe(1)
  expect((await ui.find({ type: 'Text', text: /Not right/ }))?.text).toBe('Not right.')

  await $.tool.call({ tool: 'Bash', command: 'git rebase main' })
  await ui.press({ key: 'next' })
  expect((await ui.find({ type: 'Text', text: /Claude just used/ }))?.text).toBe('Claude just used: git rebase')

  await ui.press({ key: 'tab-stats' })
  expect((await ui.find({ type: 'Text', text: /^Q1/ }))?.text).toBe('Q1?')
  await ui.unmount()
})

test('make slides for weak points saves valid slides in the data folder', async ($, on) => {
  const made = [
    { kind: 'definition', heading: 'Staging', description: 'd', eli5: 'e' },
    { kind: 'quiz', question: 'Q2?', choices: ['a', 'b', 'c', 'd'], answer: 1, explanation: 'Why.' },
    { kind: 'quiz', question: 'broken', choices: ['a'], answer: 9, explanation: '' },
  ]
  const prompts: string[] = []
  const files = world(on, { 'git.json': GIT }, { 'settings.json': { generate: true } })
  on('model.complete', (_, e) => {
    prompts.push(e.prompt)

    return {
      value: {
        isAnswered: true,
        text: `Here you go:\n${JSON.stringify(made)}`,
        usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
      },
    }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'unvibe', args: '' })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'choice-0' })
  await ui.press({ key: 'tab-stats' })
  await ui.press({ key: 'gen-weak' })

  const added = JSON.parse(files.get(`${DATA}/decks/git.json`) ?? '{}')
  expect(added.slides.length).toBe(2)
  expect(prompts[0]?.includes('Q1?')).toBe(true)
  expect((await ui.find({ type: 'Text', text: /New slide made/ }))?.text).toBe('New slide made for you')
  expect((await ui.find({ type: 'Text', text: /^Staging/ }))?.text).toBe('Staging')
  await ui.unmount()
})

test('picking a topic in one-topic mode shows that topic at once', async ($, on) => {
  const files = world(on, { 'git.json': GIT, 'vim.json': VIM }, { 'settings.json': { mode: 'one', one: 'git' } })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'unvibe', args: '' })

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Q1/ }))?.text).toBe('Q1?')
  await ui.press({ key: 'tab-settings' })
  await ui.press({ key: 'topic-vim' })
  expect((await ui.find({ type: 'Text', text: /Normal mode/ }))?.text).toBe('Normal mode')
  expect(JSON.parse(files.get(`${DATA}/settings.json`) ?? '{}').one).toBe('vim')
  await ui.unmount()
})

test('every screen draws on every surface', async ($, on) => {
  world(on, { 'git.json': GIT, 'vim.json': VIM }, {})

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'unvibe', args: '' })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Button', key: 'next' })) !== undefined).toBe(true)
    await ui.press({ key: 'tab-stats' })
    expect((await ui.find({ type: 'Text', text: /^Stats$/ }))?.text).toBe('Stats')
    await ui.press({ key: 'tab-settings' })
    expect((await ui.find({ type: 'Text', text: /^Settings$/ }))?.text).toBe('Settings')
    await ui.press({ key: 'tab-slides' })
    await ui.unmount()
  }
})

test('unvibe off stops the pane from opening and unvibe on brings it back', async ($, on) => {
  const opened: string[] = []
  const files = world(on, { 'git.json': GIT }, {}, opened)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'unvibe', args: 'off' })
  expect(JSON.parse(files.get(`${DATA}/settings.json`) ?? '{}').autoOpen).toBe(false)

  await $.prompt.submit({ text: 'hello' })
  expect(opened.length).toBe(0)

  await $.command.run({ command: 'unvibe', args: 'on' })
  expect(JSON.parse(files.get(`${DATA}/settings.json`) ?? '{}').autoOpen).toBe(true)
  await $.prompt.submit({ text: 'hello' })
  expect(opened.length).toBe(2)
})

test('the why tab asks the session and shows the labelled answer', async ($, on) => {
  const prompts: string[] = []
  world(on, { 'git.json': GIT }, {})
  on('model.fork', (_, e) => {
    prompts.push(e.prompt)

    return {
      value: {
        isAnswered: true,
        text: 'Goal: Fix the login bug.\nApproach: Read the code, then changed one line.\nWhy: The error pointed at that line.\nOther options: Rewrite the file. Too risky.\nLearn: Read the error first.',
        usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        effort: 'low',
      },
    }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'unvibe', args: 'why' })

  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'why-ask' })
  expect(prompts.length).toBe(1)
  expect((await ui.find({ type: 'Text', text: /^Why$/ }))?.text).toBe('Why')
  expect((await ui.find({ type: 'Text', text: /error pointed/ }))?.text).toBe('The error pointed at that line.')
  await ui.unmount()
})
