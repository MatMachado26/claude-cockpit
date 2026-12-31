export type Mood = 'idle' | 'thinking' | 'working' | 'done' | 'error'
export type LogLine = { at: number; icon: string; text: string; isError: boolean }
export type AgentRow = {
  id: string; type: string; description: string; model: string
  isDone: boolean; startedAt: number; endedAt: number | null
  tools: number; errors: number; last: string
  plan: Task[]; isBackground: boolean
  effort?: string
  ctxTokens?: number; outTokens?: number
}
export type BgJob = {
  id: string; kind: 'shell' | 'monitor' | 'workflow'; label: string; taskId: string
  startedAt: number; endedAt: number | null; status: 'running' | 'completed' | 'failed' | 'killed'
}
/** Concluídos: o que já virou linha-resumo, a lista aberta e os descartados do teto de linhas. */
export type TeamDone = { foldedBefore: number; isOpen: boolean; dropped: { n: number; failed: number; errors: number } }
export type Task = { text: string; status: 'pending' | 'in_progress' | 'completed' }
export type Live = {
  mood: Mood
  icon: string
  action: string
  detail: string
  model: string
  turnStartedAt: number
  turnEndedAt: number | null
  sessionStartedAt: number
  steps: number
  tools: number
  edits: number
  errors: number
  turns: number
  compactions: number
  effort: string
  prompt: string
  outTokens: number
}
export type BarPanel = '' | 'ask' | 'find' | 'ready' | 'confirm' | 'compacting' | 'done' | 'server'
export type ServerRow = { url: string; from: string; isOn: boolean }
export type Bar = {
  panel: BarPanel; seq: number; query: string; filter: '' | 'builtin' | 'plugin' | 'user' | 'mcp'; page: number
  question: string; answer: string; isAsking: boolean; error: string; note: string; found: number; rows: ServerRow[]; tokens: number
}
export type BarCtx = { used: string; window: string; isHigh: boolean }
export type Limit = { kind: string; pct: number; resetsAt: number | null }
export type Usage = { pct: number | null; tokens: number | null; window: number | null; costUsd: number | null; limits: Limit[] }

declare module 'claude-code' {
  interface PluginState {
    cockpit: { live: Live; usage: Usage; log: LogLine[]; agents: AgentRow[]; team: TeamDone; tasks: Task[]; bg: BgJob[]; anim: number; bar: Bar; barCtx: BarCtx | null; servers: string[]
 tick: number }
  }
}
