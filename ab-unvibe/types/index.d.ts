export type View = { deckId: string; index: number; picked: number | null; why: string }

export type Ui = {
  screen: 'slides' | 'stats' | 'settings' | 'why'
  isPaused: boolean
  isDone: boolean
  busy: string
  offer: string
  note: string
  tick: number
}

declare module 'claude-code' {
  interface PluginState {
    'ab-unvibe': { view: View | null; ui: Ui }
  }
}
