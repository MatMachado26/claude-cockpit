import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { mascotSvg, mascotText, walkAt } from './mascot'
import type { MascotState, WalkPos } from './mascot'
import { prettyModel, safe, secondOf } from './format'
import { cardWidth, drawPanel } from './panel'
import { noteContext, noteServers, registerBar, resetBar } from './bar'
import type { AgentRow, BgJob, Live, LogLine, Mood, Task, TeamDone, Usage, Limit } from '../types'

const PANE = 'cockpit'
const TITLE = 'Cockpit do Claude'

const DEFAULT_LIVE: Live = {
  mood: 'idle', icon: '💤', action: 'esperando seu pedido', detail: '', model: '',
  turnStartedAt: 0, turnEndedAt: null, sessionStartedAt: 0,
  steps: 0, tools: 0, edits: 0, errors: 0, turns: 0, outTokens: 0, prompt: '', compactions: 0, effort: '',
}
const DEFAULT_USAGE: Usage = { pct: null, tokens: null, window: null, costUsd: null, limits: [] }

const limitOf = (r: { kind: string; percentUsed: number; resetsAt?: string }): Limit => {
  const at = r.resetsAt ? Date.parse(r.resetsAt) : NaN
  return { kind: r.kind, pct: r.percentUsed, resetsAt: Number.isFinite(at) ? at : null }
}
const DEFAULT_AGENT: AgentRow = {
  id: '', type: 'agente', description: '', model: '', isDone: false,
  startedAt: 0, endedAt: null, tools: 0, errors: 0, last: 'iniciando',
  plan: [], isBackground: false,
}

const DEFAULT_TEAM: TeamDone = { foldedBefore: 0, isOpen: false, dropped: { n: 0, failed: 0, errors: 0 } }

const live = atom({ plugin: 'cockpit', key: 'live' } as const, DEFAULT_LIVE)
const usage = atom({ plugin: 'cockpit', key: 'usage' } as const, DEFAULT_USAGE)
const log = atom({ plugin: 'cockpit', key: 'log' } as const, [] as LogLine[])
const agents = atom({ plugin: 'cockpit', key: 'agents' } as const, [] as AgentRow[])
const team = atom({ plugin: 'cockpit', key: 'team' } as const, DEFAULT_TEAM)
const tasks = atom({ plugin: 'cockpit', key: 'tasks' } as const, [] as Task[])
const bg = atom({ plugin: 'cockpit', key: 'bg' } as const, [] as BgJob[])
const anim = atom({ plugin: 'cockpit', key: 'anim' } as const, 0)
const tick = atom({ plugin: 'cockpit', key: 'tick' } as const, 0)

const ANIM_MS = 380
// Confere 4x por segundo e só redesenha quando o segundo vira: o contador não pula número.
const TICK_POLL_MS = 250
const IDLE_TICK_S = 1
// O terminal precisa do timer para animar; o desktop anima sozinho via SVG.
let lastSurface = ''

/** Base do palco: só a linha fina de progresso em degradê, sem caixa. */
const baseSvg = (width: number, pct: number | null, isBusy: boolean) => {
  const barW = width - 16
  const fillW = pct === null ? 0 : Math.round(pct * barW)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="24" viewBox="0 0 ${width} 24">`
    + `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="${width}"><stop offset="0" stop-color="#f472b6"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs>`
    + `<rect x="8" y="10" width="${barW}" height="4" rx="2" fill="#3b3a4a"/>`
    + (fillW > 0 ? `<rect x="8" y="10" width="${fillW}" height="4" rx="2" fill="url(#g)"/>` : '')
    + (pct === null && isBusy
      ? `<rect x="8" y="10" width="48" height="4" rx="2" fill="url(#g)"><animate attributeName="x" values="8;${barW - 40};8" dur="7s" repeatCount="indefinite"/></rect>`
      : '')
    + '</svg>'
}

/** Barrinha da etapa em andamento no desktop: corre por SMIL, sem timer. */
/** Estado do mascote para o que a IA está fazendo. */
const mascotOf = (mood: Mood, icon: string): MascotState => {
  if (mood !== 'working') return mood
  if (icon === '✏️' || icon === '⚙️') return 'coding' // edição ou comando: mascote no notebook
  return ['📖', '🔎', '🗂️', '🌐'].includes(icon) ? 'searching' : 'working'
}

// Fim de subagente que chega antes de a linha dele existir.
const earlyEnds = new Map<string, { at: number; last: string }>()
// Estado na tela: cada um fica pelo menos MIN_STATE_MS, e o "pensando" curto entre ferramentas não aparece.
// `from` é o estado anterior (para a transição): só muda junto com a troca, e a fonte do SVG fica estável.
let shown: { state: MascotState; from?: MascotState; fromPos: WalkPos | null; isCommand: boolean; since: number; seen: number } | null = null
const MIN_STATE_MS = 2000
const HOLD_MS = 2500
const showState = (wanted: MascotState, icon: string, width: number, now: number) => {
  const isRest = (s: MascotState) => s === 'done' || s === 'idle' || s === 'waiting'
  const isSettled = shown !== null && now - shown.since >= MIN_STATE_MS && (wanted !== 'thinking' || now - shown.seen >= HOLD_MS)
  if (!shown || (shown.state !== wanted && (isRest(wanted) || wanted === 'error' || isRest(shown.state) || isSettled))) {
    // Guarda onde o passeio estava (descontados os 0,4 s da transição anterior) para sair dali.
    const fromPos = shown ? walkAt(shown.state, width, (now - shown.since) / 1000 - (shown.from ? 0.4 : 0)) : null
    shown = { state: wanted, from: shown?.state, fromPos, isCommand: icon === '⚙️', since: now, seen: now }
  } else if (shown.state === wanted) {
    shown.seen = now
    shown.isCommand = icon === '⚙️'
  }
  return shown
}
// Turnos abertos pelo sistema ou por outros agentes: não são pedido da pessoa.
const INTERNAL_TURN = /^\s*(<(task-notification|agent-message|teammate-message|cross-session-message|side-sessions-event|ci-monitor-event)\b|\[Subagent hand-back\]|Another Claude session sent a message)/

/** Corta a lista sem nunca descartar quem ainda está rodando: saem os encerrados mais antigos. */
const keepRunning = <T,>(list: readonly T[], isRunning: (x: T) => boolean, max: number): T[] => {
  let extra = list.length - max
  return list.filter(x => extra <= 0 || isRunning(x) || extra-- <= 0)
}

const endOf = (reason: string | undefined) =>
  reason === 'aborted' ? '✖ interrompido' : reason === 'error' || reason === 'refusal' ? '✖ falhou' : '✔ terminou'

const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const bgKindOf = (tool: string, input: Record<string, unknown>): BgJob['kind'] | null =>
  SHELL_TOOLS.has(tool) && input.run_in_background === true ? 'shell' : tool === 'Monitor' ? 'monitor' : tool === 'Workflow' ? 'workflow' : null

/** O id que a ferramenta devolve para a tarefa em segundo plano, quando aparece no resultado. */
const taskIdOf = (ran: unknown): string => {
  const text = JSON.stringify(ran ?? '')
  const m = /(?:ID|[iI]d|_id)["':\s]+([A-Za-z0-9_-]{4,})/.exec(text)
  return m?.[1] ?? ''
}

/** Lê as notificações de tarefa (<task-notification>) que chegam como texto de turno. */
const notificationsOf = (text: string): { ids: string[]; status: string }[] =>
  [...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)].map(m => {
    const body = m[1] ?? ''
    const pick = (tag: string) => new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(body)?.[1]?.trim() ?? ''
    return { ids: [pick('task-id'), pick('tool-use-id'), pick('agent-id')].filter(Boolean), status: pick('status') }
  // Sem <status> é um evento (de um Monitor, por exemplo): a tarefa continua rodando.
  }).filter(n => n.status !== '')

/** O pedido como a pessoa escreveu, sem os blocos que o sistema anexa. */
const promptOf = (text: string): string =>
  text.replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>/g, ' ').trim()

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const PLAN_TOOLS = new Set(['TodoWrite', 'mcp__ccd_turn__update_plan'])
// No app desktop, o fechamento do turno marca a lista inteira como feita.
const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'
const C = { main: '#d97757', ok: '#4caf6e', bad: '#e5534b', agent: '#22d3ee' }

// ───────── descrições ─────────

const iconOf = (tool: string): string => {
  if (tool === 'Read') return '📖'
  if (EDIT_TOOLS.has(tool)) return '✏️'
  if (tool === 'Bash' || tool === 'PowerShell') return '⚙️'
  if (tool === 'Grep') return '🔎'
  if (tool === 'Glob') return '🗂️'
  if (tool === 'WebSearch' || tool === 'WebFetch') return '🌐'
  if (tool === 'Agent') return '🤝'
  if (tool === 'Skill') return '🧩'
  if (PLAN_TOOLS.has(tool)) return '📋'
  return tool.startsWith('mcp__') ? '🔌' : '🛠️'
}

/** Saneia todo texto do estado, inclusive o que foi gravado antes. */
const scrub = <T,>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_, v: unknown) => (typeof v === 'string' ? safe(v) : v)) as T

const clean = (s: string, max: number) => {
  const one = safe(s).trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

const shortPath = (raw: string) => {
  const p = safe(raw)
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length <= 2 ? p : `…/${parts.slice(-2).join('/')}`
}

const detailOf = (e: unknown): string => {
  const r = (e ?? {}) as Record<string, unknown>
  const str = (k: string) => (typeof r[k] === 'string' && (r[k] as string).length > 0 ? (r[k] as string) : null)
  const file = str('file_path') ?? str('notebook_path')
  if (file) return shortPath(file)
  const cmd = str('command')
  if (cmd) return `$ ${clean(cmd, 90)}`
  const pat = str('pattern')
  if (pat) return `"${clean(pat, 60)}"${str('path') ? ` em ${shortPath(str('path') ?? '')}` : ''}`
  const other = str('url') ?? str('query') ?? str('description') ?? str('skill') ?? str('prompt')
  return other ? clean(other, 90) : ''
}

const COMMANDS: [RegExp, string][] = [
  [/\bgit (status|diff|log|show)\b/, 'Conferindo as alterações'],
  [/\bgit commit\b/, 'Salvando as alterações (commit)'],
  [/\bgit push\b/, 'Enviando para o GitHub'],
  [/\bgit (pull|fetch|clone)\b/, 'Baixando do GitHub'],
  [/\b(test|pytest|vitest|jest)\b/, 'Rodando os testes'],
  [/\b(tsc|lint|eslint|validate)\b/, 'Verificando erros no código'],
  [/\b(install|add)\b/, 'Instalando dependências'],
  [/\bbuild\b/, 'Montando o projeto'],
  [/\b(grep|rg|find)\b/, 'Procurando nos arquivos'],
  [/\b(cp|mv|mkdir|rm)\b/, 'Organizando arquivos'],
  [/\b(cat|sed|head|tail|ls)\b/, 'Lendo arquivos'],
]

/** A ação em português comum, sem comando nem caminho completo. */
const plain = (tool: string, e: unknown): string => {
  const r = (e ?? {}) as Record<string, unknown>
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '')
  const path = str('file_path') || str('notebook_path')
  const name = path ? clean(path.split(/[\\/]/).filter(Boolean).pop() ?? '', 40) : ''
  if (name) return tool === 'Read' ? `Lendo ${name}` : tool === 'Write' ? `Criando ${name}` : `Editando ${name}`
  if (tool === 'Bash' || tool === 'PowerShell') {
    // A descrição que o modelo escreve já é uma frase; o comando cru só serve de pista.
    if (str('description')) return clean(str('description'), 90)
    return COMMANDS.find(([re]) => re.test(str('command')))?.[1] ?? 'Rodando um comando'
  }
  if (tool === 'Grep' || tool === 'Glob') return 'Procurando nos arquivos'
  if (tool === 'WebSearch') return `Pesquisando: ${clean(str('query'), 60)}`
  if (tool === 'WebFetch') return 'Lendo uma página da internet'
  if (tool === 'Agent') return `Chamando um ajudante: ${clean(str('description'), 60)}`
  if (PLAN_TOOLS.has(tool)) return 'Atualizando o plano'
  if (tool.startsWith('mcp__')) return 'Usando um conector'
  if (tool === 'Skill') return 'Carregando um guia'
  return str('description') ? clean(str('description'), 90) : 'Fazendo uma ação'
}

const EFFORTS: Record<string, string> = { low: 'baixo', medium: 'médio', high: 'alto', xhigh: 'extra', max: 'máximo' }
const effortName = (v: unknown) => (v === undefined || v === null || v === '' ? '' : EFFORTS[String(v)] ?? String(v))

// A versão tem uma fonte só: o plugin.json.
let version = ''
const loadVersion = async ($: EngineInterface) => {
  if (!version) {
    version = await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)
      .then(t => String(JSON.parse(String(t)).version ?? '')).catch(() => '')
  }
  return version
}

/** O que não deu certo, em palavras comuns. */
const failedWhat = (tool: string) =>
  tool === 'Bash' || tool === 'PowerShell' ? 'rodar um comando'
    : tool === 'Read' ? 'ler um arquivo'
      : EDIT_TOOLS.has(tool) ? 'editar um arquivo'
        : tool === 'Grep' || tool === 'Glob' ? 'procurar'
          : tool === 'WebSearch' || tool === 'WebFetch' ? 'abrir a internet'
            : tool.startsWith('mcp__') ? 'usar um conector' : 'uma ação'

const MOOD: Record<Mood, { label: string; dot: string; color: string }> = {
  idle: { label: 'Em espera', dot: '○', color: 'gray' },
  thinking: { label: 'Pensando', dot: '◆', color: C.main },
  working: { label: 'Trabalhando', dot: '●', color: C.main },
  done: { label: 'Concluído', dot: '✔', color: C.ok },
  error: { label: 'Corrigindo erro', dot: '✖', color: C.bad },
}

// ───────── plano de tarefas ─────────

const STATUS = new Set(['pending', 'in_progress', 'completed'])
const asStatus = (v: unknown): Task['status'] => (typeof v === 'string' && STATUS.has(v) ? (v as Task['status']) : 'pending')

/** Lê o plano de TodoWrite ou do update_plan do app desktop e devolve a nova lista. */
const planFrom = (tool: string, input: unknown, prev: Task[]): Task[] | null => {
  const r = (input ?? {}) as Record<string, unknown>
  const list = Array.isArray(r.todos) ? r.todos : Array.isArray(r.items) ? r.items : null
  if (list) {
    return list.map(it => {
      const o = (it ?? {}) as Record<string, unknown>
      const text = typeof o.content === 'string' ? o.content : typeof o.subject === 'string' ? o.subject : String(o.activeForm ?? '')
      return { text: clean(text, 80), status: asStatus(o.status) }
    })
  }
  if (tool !== 'mcp__ccd_turn__update_plan' || prev.length === 0) return null
  let next = prev.map(t => ({ ...t }))
  if (r.advance === true) {
    const cur = next.findIndex(t => t.status === 'in_progress')
    if (cur >= 0) next[cur] = { ...next[cur]!, status: 'completed' }
    const nxt = next.findIndex(t => t.status === 'pending')
    if (nxt >= 0) next[nxt] = { ...next[nxt]!, status: 'in_progress' }
  }
  if (Array.isArray(r.done)) {
    next = next.map((t, i) => ((r.done as unknown[]).includes(i + 1) ? { ...t, status: 'completed' } : t))
  }
  if (typeof r.start === 'number' && Number.isInteger(r.start) && r.start >= 1 && r.start <= next.length) {
    const at = r.start - 1
    next = next.map((t, i) => (i === at ? { ...t, status: 'in_progress' } : t.status === 'in_progress' ? { ...t, status: 'completed' } : t))
  }
  return next
}

// ───────── estado ─────────

async function say($: EngineInterface, icon: string, text: string, isError = false) {
  const at = await $.clock.now()
  await update($, log, l => [...l, { at, icon, text: safe(text), isError }].slice(-40))
}

async function setLive($: EngineInterface, fn: (x: Live) => Live) {
  await update($, live, x => fn({ ...DEFAULT_LIVE, ...x }))
}

async function setAgent($: EngineInterface, id: string, fn: (a: AgentRow) => AgentRow) {
  await update($, agents, l => l.map(a => (a.id === id ? fn({ ...DEFAULT_AGENT, ...a }) : a)))
}

async function refreshUsage($: EngineInterface) {
  const u = await $.session.usage().catch(() => null)
  if (!u) return
  await update($, usage, () => ({
    pct: u.context.percent ?? null,
    tokens: u.context.tokens ?? null,
    window: u.context.window ?? null,
    costUsd: u.cost?.usd ?? null,
    limits: u.rateLimits.map(limitOf),
  }))
  await noteContext($, u.context.tokens ?? null, u.context.window ?? null, u.context.percent ?? null)
}

async function applyPlan($: EngineInterface, tool: string, input: unknown, agentId: string | undefined) {
  if (agentId) {
    if (PLAN_TOOLS.has(tool)) await setAgent($, agentId, a => ({ ...a, plan: planFrom(tool, input, a.plan) ?? a.plan }))
  } else if (tool === WRAP_TOOL) {
    await update($, tasks, l => l.map(t => ({ ...t, status: 'completed' as const })))
  } else if (PLAN_TOOLS.has(tool)) {
    const plan = planFrom(tool, input, await read($, tasks))
    if (plan) await update($, tasks, () => plan)
  }
}

/** Marca como encerrados os subagentes e tarefas em segundo plano com um destes ids. */
async function endById($: EngineInterface, ids: readonly string[], status: BgJob['status'], now: number) {
  const isHit = (j: BgJob) => j.status === 'running' && (ids.includes(j.id) || (j.taskId !== '' && ids.includes(j.taskId)))
  const last = status === 'completed' ? '✔ terminou' : status === 'failed' ? '✖ falhou' : '✖ parado'
  if ((await read($, bg)).some(isHit)) await update($, bg, l => l.map(j => (isHit(j) ? { ...j, status, endedAt: now } : j)))
  if ((await read($, agents)).some(a => !a.isDone && ids.includes(a.id))) {
    await update($, agents, l => l.map(a => (!a.isDone && ids.includes(a.id) ? { ...a, isDone: true, endedAt: now, last } : a)))
  }
}

async function resetState($: EngineInterface) {
  const now = await $.clock.now()
  earlyEnds.clear()
  shown = null
  await update($, live, () => ({ ...DEFAULT_LIVE, sessionStartedAt: now }))
  await update($, log, () => [])
  await update($, agents, () => [])
  await update($, team, () => DEFAULT_TEAM)
  await update($, tasks, () => [])
  await update($, bg, () => [])
  await update($, anim, () => 0)
  await resetBar($)
}

const openPane = ($: EngineInterface) => $.ui.open({ id: PANE, title: TITLE })

// ───────── hooks ─────────

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'cockpit', description: 'Abre o Cockpit: o que o Claude está fazendo, progresso e uso' })
    await $.command.register({ name: 'cockpit-reset', description: 'Reinicia o Cockpit: limpa os dados e redesenha o painel' })
    const now = await $.clock.now()
    await setLive($, x => ({ ...x, sessionStartedAt: x.sessionStartedAt || now }))
    await refreshUsage($)
    void openPane($).catch(() => undefined)
    // Move o mascote só enquanto a IA trabalha: parada, nenhuma escrita e nenhum redesenho.
    $.clock.every(ANIM_MS, async () => {
      const l = await read($, live)
      if (lastSurface === 'terminal' && (l.mood === 'working' || l.mood === 'thinking')) await update($, anim, f => (f + 1) % 10_000)
    })
    let lastSecond = 0
    $.clock.every(TICK_POLL_MS, async () => {
      const second = secondOf(await $.clock.now())
      if (second === lastSecond) return
      lastSecond = second
      const [l, ags, jobs] = await Promise.all([read($, live), read($, agents), read($, bg)])
      const isActive = l.mood === 'working' || l.mood === 'thinking' || (l.mood === 'error' && l.turnEndedAt === null)
        || ags.some(a => !a.isDone) || jobs.some(j => j.status === 'running')
      if (isActive || second % IDLE_TICK_S === 0) await update($, tick, () => second)
    })
    return next(e)
  })

  on('command.run', { command: 'cockpit-reset' }, async $ => {
    await resetState($)
    await refreshUsage($)
    await openPane($)
    return { text: 'Cockpit reiniciado.' }
  })

  // /clear não dispara session.start: zera aqui.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') await resetState($).catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: 'cockpit' }, async $ => {
    await openPane($)
    return { text: 'Cockpit aberto.' }
  })

  on('turn.start', async ($, e, next) => {
    const now = await $.clock.now()
    const notes = e.text ? notificationsOf(e.text) : []
    for (const n of notes) {
      const status: BgJob['status'] = n.status === 'failed' ? 'failed' : n.status === 'killed' || n.status === 'stopped' ? 'killed' : 'completed'
      await endById($, n.ids, status, now).catch(() => undefined)
    }
    const agentId = e.agentId
    if (agentId) {
      // Um subagente retomado volta a contar como ativo.
      earlyEnds.delete(agentId)
      const isResumed = (await read($, agents).catch(() => [])).some(a => a.id === agentId && a.isDone)
      if (isResumed) await setAgent($, agentId, a => ({ ...a, isDone: false, endedAt: null, last: 'retomado' })).catch(() => undefined)
      return next(e)
    }
    const typed = promptOf(e.text ?? '')
    const isNotice = INTERNAL_TURN.test(typed)
    const asked = isNotice ? '' : typed
    await setLive($, x => ({
      ...x, mood: 'thinking', icon: '💭', action: isNotice ? 'Vendo o resultado em segundo plano' : 'Lendo seu pedido', detail: clean(asked, 90),
      turnStartedAt: now, turnEndedAt: null, steps: 0, turns: x.turns + 1,
      prompt: asked ? clean(asked, 120) : x.prompt,
    }))
    if (asked) {
      await update($, tasks, () => [])
      // Pedido novo: os concluídos até aqui passam para a linha-resumo.
      await update($, team, t => ({ ...DEFAULT_TEAM, ...t, foldedBefore: now, isOpen: false }))
    }
    await say($, isNotice ? '🌙' : '💬', isNotice ? 'Uma tarefa em segundo plano deu notícia' : asked ? `Você pediu: ${clean(asked, 60)}` : 'Novo pedido')
    return next(e)
  })

  // Acompanha se o modelo está raciocinando ou escrevendo: só grava quando isso muda.
  on('turn.step', async function* ($, e, next) {
    const s = next(e)
    if (e.agentId) {
      const id = e.agentId
      const effort = effortName(e.effort)
      const row = (await read($, agents)).find(a => a.id === id)
      // Só grava quando muda, para não redesenhar a cada passo.
      if (row && (row.effort !== effort || row.model !== e.model)) await setAgent($, id, a => ({ ...a, effort, model: e.model })).catch(() => undefined)
      for await (const c of s) yield c
      const result = await s.result
      const use = result.usage
      if (use) {
        await setAgent($, id, a => ({
          ...a,
          ctxTokens: (use.input_tokens ?? 0) + (use.cache_read_input_tokens ?? 0) + (use.cache_creation_input_tokens ?? 0) + (use.output_tokens ?? 0),
          outTokens: (a.outTokens ?? 0) + (use.output_tokens ?? 0),
        })).catch(() => undefined)
      }
      return result
    }
    let kind: 'text' | 'thinking' | null = null
    for await (const c of s) {
      if ((c.kind === 'text' || c.kind === 'thinking') && c.kind !== kind) {
        kind = c.kind
        const icon = kind === 'text' ? '✍️' : '💭'
        const action = kind === 'text' ? 'Escrevendo a resposta' : 'Raciocinando'
        const cur = await read($, live).catch(() => null)
        if (cur && cur.mood !== 'working' && (cur.mood !== 'thinking' || cur.icon !== icon || cur.action !== action)) {
          await setLive($, x => (x.mood === 'working' ? x : { ...x, mood: 'thinking', icon, action })).catch(() => undefined)
        }
      }
      yield c
    }
    const result = await s.result
    await setLive($, x => ({
      ...x, model: e.model || x.model, effort: effortName(e.effort), steps: x.steps + 1, outTokens: x.outTokens + (result.usage?.output_tokens ?? 0),
    })).catch(() => undefined)
    return result
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const icon = iconOf(tool)
    const detail = detailOf(e)
    const what = plain(tool, e)
    const agentId = e.agentId
    const before = async () => {
      if (agentId) {
        await setAgent($, agentId, a => ({ ...a, last: what }))
      } else {
        await setLive($, x => ({ ...x, mood: 'working', icon, action: what, detail }))
      }
      if (!PLAN_TOOLS.has(tool)) await say($, icon, `${agentId ? '↳ ' : ''}${what}`)
    }
    await before().catch(() => undefined)
    const input = e as unknown as Record<string, unknown>
    const bgKind = bgKindOf(tool, input)
    const ran = await next(e)
    if (bgKind && ran.deny === undefined) {
      const job: BgJob = {
        id: e.tool_use_id, kind: bgKind, label: what, taskId: taskIdOf(ran),
        startedAt: await $.clock.now(), endedAt: null, status: ran.isError === true ? 'failed' : 'running',
      }
      await update($, bg, l => keepRunning([...l, job], j => j.status === 'running', 20)).catch(() => undefined)
    }
    const failed = ran.deny !== undefined || ran.isError === true
    const after = async () => {
      if (!failed) {
        await applyPlan($, tool, e, agentId)
        const stopped = tool === 'TaskStop' || tool === 'KillShell' ? input.task_id ?? input.shell_id : undefined
        if (typeof stopped === 'string') await endById($, [stopped], 'killed', await $.clock.now())
      }
      if (agentId) {
        await setAgent($, agentId, a => ({ ...a, tools: a.tools + 1, errors: a.errors + (failed ? 1 : 0) }))
      } else {
        await setLive($, x => ({
          ...x,
          tools: x.tools + 1,
          edits: x.edits + (!failed && EDIT_TOOLS.has(tool) ? 1 : 0),
          errors: x.errors + (failed ? 1 : 0),
          // O turno já acabou: o resultado atrasado não desfaz o "Concluído".
          ...(x.turnEndedAt !== null ? {} : {
            mood: (failed ? 'error' : 'thinking') as Mood,
            icon: failed ? '⚠️' : '💭',
            action: failed ? `Não deu certo: ${failedWhat(tool)}, ajustando` : 'Analisando o resultado',
          }),
        }))
      }
      if (failed) await say($, '⚠️', `${ran.deny !== undefined ? 'Bloqueado' : 'Não deu certo'}: ${failedWhat(tool)}`, true)
    }
    await after().catch(() => undefined)
    if (!failed) await noteServers($, tool, ran).catch(() => undefined)
    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.deny !== undefined || !started.agentId) return started
    const id = started.agentId
    const note = async () => {
      const startedAt = await $.clock.now()
      const row: AgentRow = {
        ...DEFAULT_AGENT,
        id,
        type: clean(e.name ?? e.subagentType ?? 'agente', 60),
        description: clean(e.description ?? '', 60),
        model: started.model ?? '',
        startedAt,
        isBackground: e.background === true,
      }
      if (e.resume) earlyEnds.delete(id)
      let gone: AgentRow[] = []
      await update($, agents, l => {
        gone = []
        const end = earlyEnds.get(id)
        const ended = end ? { isDone: true, endedAt: end.at, last: end.last } : {}
        const known = l.find(a => a.id === id)
        if (known) return l.map(a => (a.id === id ? { ...a, isDone: false, endedAt: null, ...ended } : a))
        const all = [...l, { ...row, ...ended }]
        // Acima do teto saem os que terminaram há mais tempo.
        gone = all.filter(a => a.isDone).sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0)).slice(0, Math.max(0, all.length - 40))
        return all.filter(a => !gone.includes(a))
      })
      if (gone.length > 0) {
        await update($, team, t => {
          const d = { ...DEFAULT_TEAM, ...t }.dropped
          return {
            ...DEFAULT_TEAM, ...t,
            dropped: {
              n: d.n + gone.length,
              failed: d.failed + gone.filter(a => a.last.startsWith('✖')).length,
              errors: d.errors + gone.reduce((sum, a) => sum + a.errors, 0),
            },
          }
        })
      }
      await say($, '🤖', `Ajudante começou: ${row.description || row.type}`)
    }
    await note().catch(() => undefined)
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const now = await $.clock.now()
    const agentId = e.agentId
    if (agentId) {
      const last = endOf(e.reason)
      earlyEnds.set(agentId, { at: now, last })
      const known = (await read($, agents)).find(a => a.id === agentId)
      if (known) {
        await setAgent($, agentId, a => ({ ...a, isDone: true, endedAt: now, last }))
        const how = last.endsWith('interrompido') ? 'foi interrompido' : last.slice(2)
        await say($, last.startsWith('✔') ? '✅' : '⚠️', `Ajudante ${how}: ${known.description || known.type}`)
      }
    } else {
      const end = e.reason === 'aborted' ? { mood: 'idle' as Mood, icon: '⏹️', action: 'Interrompido — sua vez', log: 'Você interrompeu' }
        : e.reason === 'error' ? { mood: 'error' as Mood, icon: '⚠️', action: 'Parou com erro da API', log: 'Parou por erro' }
          : e.reason === 'refusal' ? { mood: 'error' as Mood, icon: '⚠️', action: 'Resposta recusada', log: 'Resposta recusada' }
            : { mood: 'done' as Mood, icon: '🏁', action: 'Terminou — sua vez', log: 'Terminei, sua vez' }
      await setLive($, x => ({ ...x, mood: end.mood, icon: end.icon, action: end.action, detail: '', turnEndedAt: now }))
      await say($, end.icon, end.log)
    }
    await refreshUsage($)
    return done
  })

  on('session.compact', async ($, e, next) => {
    const done = await next(e)
    // Só conta a conversa principal; 'precompute' prepara, não compacta.
    if (!e.agentId && e.trigger !== 'precompute' && done.skip === undefined) {
      await setLive($, x => ({ ...x, compactions: (x.compactions ?? 0) + 1 })).catch(() => undefined)
      await say($, '🗜️', 'Conversa compactada').catch(() => undefined)
    }
    return done
  })

  on('session.measure', async ($, e, next) => {
    await update($, usage, () => ({
      pct: e.context.percent ?? null,
      tokens: e.context.tokens ?? null,
      window: e.context.window ?? null,
      costUsd: e.cost?.usd ?? null,
      limits: e.rateLimits.map(limitOf),
    }))
    await noteContext($, e.context.tokens ?? null, e.context.window ?? null, e.context.percent ?? null)
    return next(e)
  })

  registerBar(on)

  // ───────── desenho ─────────

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    const [l, u, lines, rawAgents, plan, now] = await Promise.all([
      read($, live), read($, usage), read($, log), read($, agents), read($, tasks), $.clock.now(), read($, tick),
    ])
    const x = scrub({ ...DEFAULT_LIVE, ...l })
    const ags = scrub(rawAgents).map(a => ({ ...DEFAULT_AGENT, ...a, plan: Array.isArray(a.plan) ? a.plan : [] }))
    const allJobs = scrub(await read($, bg))
    const done = { ...DEFAULT_TEAM, ...(await read($, team)) }
    const bgRunning = allJobs.filter(j => j.status === 'running').length
    // bodyColumns é a largura do painel; viewport.columns, no terminal, é a da conversa.
    const cols = e.props.bodyColumns ?? e.viewport?.columns ?? 48
    // Turno encerrado com algo ainda rodando não é "Concluído": é espera.
    const pending = ags.filter(a => !a.isDone).length + bgRunning
    const isWaiting = pending > 0 && (x.mood === 'done' || x.mood === 'idle')
    const mood = isWaiting ? { label: 'Aguardando', dot: '●', color: C.agent } : MOOD[x.mood]
    const tasksNow = scrub(plan)
    const doneCount = tasksNow.filter(t => t.status === 'completed').length
    const pct = tasksNow.length > 0 ? doneCount / tasksNow.length : x.mood === 'done' && !isWaiting ? 1 : null
    const isEndedError = x.mood === 'error' && x.turnEndedAt !== null
    const frame = await read($, anim)
    const isBusy = x.mood === 'working' || x.mood === 'thinking' || isWaiting
    // Só depende da largura do painel: a fonte não muda entre redesenhos e a animação não recomeça.
    const stageWidth = Math.max(112, cardWidth(cols) * 8)
    const { state, from, fromPos, isCommand } = showState(isWaiting ? 'waiting' : mascotOf(x.mood, x.icon), x.icon, stageWidth, now)
    const mascot = mascotSvg({ state, from, fromPos, width: stageWidth })
    const baseLabel = isEndedError ? 'Parou com erro'
      : x.mood === 'idle' && x.turnEndedAt !== null ? 'Interrompido, sua vez'
        : state === 'coding' && isCommand ? 'Rodando comando'
          : mascot.label
    const stageLabel = isWaiting ? `Aguardando ${pending} em segundo plano`
      : pending > 0 ? `${baseLabel} · ${pending} em segundo plano`
        : baseLabel
    lastSurface = e.surface
    const useSvg = e.surface === 'desktop' && 'Svg' in els
    // Esperando o segundo plano o timer de animação está parado: o relógio de 1s move o mascote.
    // Turno encerrado mostra um quadro fixo, já assentado.
    const step = isWaiting ? secondOf(now) : isBusy ? frame : x.mood === 'idle' ? 0 : 8
    // No desktop, o SMIL só roda no quadro isolado (isInteractive): só o que se move pede um.
    const mascotRow = useSvg && 'Svg' in els ? (
      <Box flexDirection="column">
        <els.Svg key="mascot" source={mascot.source} height={mascot.height} isInteractive alt={`Claude: ${stageLabel}`} />
        <els.Svg key="base" source={baseSvg(stageWidth, pct, isBusy)} height={24} isInteractive={pct === null && isBusy} alt={pct === null ? 'sem progresso medido' : `progresso ${Math.round(pct * 100)}%`} />
      </Box>
    ) : (
      <Box flexDirection="column">
        {mascotText(state, step).map(line => <Text wrap="truncate" color={C.main}>{line}</Text>)}
      </Box>
    )
    return drawPanel(els, useSvg && 'Svg' in els ? els.Svg : null, mascotRow, {
      x, u, entries: scrub(lines), agents: ags, plan: tasksNow, jobs: allJobs,
      done, onToggleDone: () => update($, team, t => ({ ...DEFAULT_TEAM, ...t, isOpen: !t.isOpen })),
      now, cols, version: await loadVersion($), isBusy, isWaiting, stageLabel, mood,
    })
  })
}
