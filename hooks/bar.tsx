// A barra do Cockpit acima do campo de escrever. Nada aqui é enviado sozinho e não há timers.
import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register, CommandInfo, RenderChildren } from 'claude-code'

import { fmtTokens, safe } from './format'
import { launchUrls, localUrl, openers, urlsIn } from './server'
import type { Bar, BarCtx, BarPanel, Live, LogLine, ServerRow } from '../types'

const DEFAULT_BAR: Bar = {
  panel: '', seq: 0, query: '', filter: '', page: 0, question: '', answer: '', isAsking: false,
  error: '', note: '', found: 0, rows: [], tokens: 0,
}
const bar = atom({ plugin: 'cockpit', key: 'bar' } as const, DEFAULT_BAR)
const barCtx = atom({ plugin: 'cockpit', key: 'barCtx' } as const, null as BarCtx | null)
const servers = atom({ plugin: 'cockpit', key: 'servers' } as const, [] as string[])

// Os mesmos átomos do painel: o session.start já os preencheu.
const live = atom({ plugin: 'cockpit', key: 'live' } as const, {} as Live)
const log = atom({ plugin: 'cockpit', key: 'log' } as const, [] as LogLine[])

const C = {
  card: '#232220', tile: '#2d2b28', edge: '#3a3836', on: '#3a3440', field: '#1b1a19', fieldEdge: '#22707c',
  title: '#e879f9', bad: '#e5534b', ok: '#86efac', ask: '#22d3ee', ready: '#fdba74', judge: '#f472b6', compact: '#8b5cf6',
}
/** Linha do topo: rosa → roxo → ciano, num Svg estático. */
const TOP_LINE = `<svg xmlns='http://www.w3.org/2000/svg' width='2000' height='2' viewBox='0 0 100 2' preserveAspectRatio='none'><defs><linearGradient id='g'><stop stop-color='${C.judge}'/><stop offset='.5' stop-color='${C.compact}'/><stop offset='1' stop-color='${C.ask}'/></linearGradient></defs><rect width='100' height='2' fill='url(#g)'/></svg>`
const ANSWER_MAX = 1500
const MAX_ROWS = 8

export const JUDGE = 'Faça isto com três papéis: um designer, um programador e um gerente de projeto que atua como juiz perfeccionista e criterioso. O designer propõe, o programador implementa e testa, e o juiz avalia com nota e lista o que melhorar. Se o juiz reprovar, façam uma nova rodada corrigindo tudo o que ele apontou, e repitam até ele aprovar. No fim, me diga em português simples o que foi feito, quantas rodadas houve e o que o juiz exigiu.'
const START_SERVER = 'Suba o servidor de teste deste projeto em segundo plano e me diga o endereço local.'
const READY: [string, string][] = [
  ['Revise o que fez', 'Revise o que você acabou de fazer, procure erros e me diga o que corrigiu.'],
  ['Rode os testes', 'Rode os testes e me diga em palavras simples se passou e o que falhou.'],
  ['Explique sem código', 'Me explique o que você fez sem código, como para alguém que não programa.'],
  ['Resuma o que mudou', 'Resuma em poucas linhas o que mudou e o que ainda falta.'],
  ['Continue de onde parou', 'Continue de onde parou.'],
  ['Me mostre um plano antes', 'Antes de mexer em qualquer coisa, me mostre um plano curto e espere eu aprovar.'],
]
const FILTERS: [CommandInfo['source'] | '', string][] = [['', 'Todos'], ['plugin', 'Plugins'], ['user', 'Meus'], ['builtin', 'Do Claude'], ['mcp', 'Conectores']]
const SOURCES: Record<CommandInfo['source'], string> = { plugin: 'plugin', user: 'meu', builtin: 'do Claude', mcp: 'conector' }
const ASK_ERRORS: Record<string, string> = {
  'nothing-to-fork': 'Ainda não há conversa para consultar. Mande a primeira mensagem.',
  'api-error': 'Não consegui responder (falha na conexão com o modelo).',
  'empty-reply': 'O modelo não devolveu resposta.',
}

// Estado que não precisa redesenhar.
let commands: CommandInfo[] = []
let asking: AbortController | null = null
let askTicket = 0
let isCompacting = false
// Painel dispensado porque a barra perdeu o foco: o desenho não pode gravar estado.
let dismissedSeq = -1
const wasFocused = new Map<string, boolean>()

const set = ($: EngineInterface, patch: Partial<Bar>) => update($, bar, b => ({ ...DEFAULT_BAR, ...b, ...patch }))
const get = async ($: EngineInterface): Promise<Bar> => ({ ...DEFAULT_BAR, ...(await read($, bar)) })

const stopAsking = () => {
  askTicket++
  asking?.abort()
  asking = null
}

/** Abre um painel (ou fecha, se já aberto), sempre limpo. */
async function open($: EngineInterface, panel: BarPanel, patch: Partial<Bar> = {}) {
  const b = await get($)
  stopAsking()
  await set($, { ...DEFAULT_BAR, seq: b.seq + 1, panel, ...patch })
}
const toggle = async ($: EngineInterface, panel: BarPanel, shownPanel: BarPanel) => {
  await open($, shownPanel === panel ? '' : panel)
  return shownPanel !== panel
}

export async function resetBar($: EngineInterface) {
  stopAsking()
  commands = []
  dismissedSeq = -1
  wasFocused.clear()
  await update($, bar, () => DEFAULT_BAR)
  await update($, barCtx, () => null)
  await update($, servers, () => [])
}

/** Grava o contexto só quando o texto mostrado mudaria. */
export async function noteContext($: EngineInterface, tokens: number | null, window: number | null, pct: number | null) {
  if (tokens === null || window === null) return
  const next: BarCtx = { used: fmtTokens(tokens), window: fmtTokens(window), isHigh: (pct ?? (tokens / window) * 100) >= 80 }
  const now = await read($, barCtx)
  if (now && now.used === next.used && now.window === next.window && now.isHigh === next.isHigh) return
  await update($, barCtx, () => next)
}

const OUTPUT_TOOLS = /^(Bash|PowerShell|Monitor|BashOutput|TaskOutput|mcp__.+__preview_start)$/
const stringsOf = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsOf) : []

/** Guarda os endereços locais que aparecem na saída de comandos (até 5, o mais novo primeiro). */
export async function noteServers($: EngineInterface, tool: string, ran: { text?: string; result?: unknown }) {
  if (!OUTPUT_TOOLS.test(tool)) return
  const found = [...new Set(urlsIn([ran.text ?? '', ...stringsOf(ran.result)].join('\n')))]
  if (found.length === 0) return
  const known = await read($, servers)
  const fresh = found.filter(u => !known.includes(u))
  if (fresh.length > 0) await update($, servers, l => [...fresh, ...l].slice(0, 5))
}

/** Põe texto no campo sem enviar; o rascunho fica. */
async function fill($: EngineInterface, make: (draft: string) => { text: string; mode: 'append' | 'replace' }) {
  const draft = (await $.prompt.read().catch(() => null))?.text ?? ''
  const done = await $.prompt.fill(make(draft)).catch(() => null)
  if (done?.isFilled) return true
  await set($, { note: 'Não consegui escrever no campo. Feche a janela aberta e tente de novo.' })
  return false
}
const append = ($: EngineInterface, text: string) =>
  fill($, draft => ({ text: draft ? `\n${text}` : text, mode: 'append' }))
const appendAndClose = async ($: EngineInterface, text: string) => {
  if (await append($, text)) await open($, '')
}

// ───────── pergunta rápida ─────────

async function ask($: EngineInterface, raw: string) {
  const question = raw.trim()
  if (!question) return
  stopAsking()
  const ticket = askTicket
  const control = new AbortController()
  asking = control
  await set($, { panel: 'ask', question, answer: '', error: '', note: '', isAsking: true, tokens: 0 })
  let answer = ''
  let error = ''
  let tokens = 0
  try {
    const reply = await $.model.fork(
      { prompt: `Responda em português comum, sem código, em no máximo 8 linhas, sem usar ferramentas. Pergunta: ${question}` },
      { signal: control.signal },
    )
    const use = (reply as { usage?: Record<string, number | undefined> }).usage
    tokens = (use?.input_tokens ?? 0) + (use?.output_tokens ?? 0) + (use?.cache_read_input_tokens ?? 0) + (use?.cache_creation_input_tokens ?? 0)
    if (reply.isAnswered) {
      const text = reply.text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim()
      answer = text.length > ANSWER_MAX ? `${text.slice(0, ANSWER_MAX)}…` : text
    } else error = ASK_ERRORS[reply.reason] ?? ''
  } catch {
    error = 'Não consegui responder.'
  }
  if (ticket !== askTicket) return
  asking = null
  await set($, { answer, error, tokens, isAsking: false })
}

// ───────── skills e plugins ─────────

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const matches = (query: string, filter: Bar['filter']) => {
  const q = fold(query.trim().replace(/^\//, ''))
  const rank = (c: CommandInfo) => {
    if (!q || fold(c.name).startsWith(q)) return 0
    if (fold(c.name).includes(q) || fold(c.plugin ?? '').includes(q)) return 1
    return fold(c.description).includes(q) ? 2 : 3
  }
  return commands.filter(c => !filter || c.source === filter)
    .map(c => ({ c, r: rank(c) })).filter(x => x.r < 3).sort((a, b) => a.r - b.r).map(x => x.c)
}

async function openFind($: EngineInterface) {
  const list = await $.command.list().catch(() => null)
  commands = (list ?? []).map(c => ({ ...c, name: safe(c.name), description: safe(c.description) }))
    .filter((c, i, all) => all.findIndex(o => o.name === c.name) === i)
  await set($, { found: list === null ? -1 : commands.length })
}

async function pick($: EngineInterface, name: string) {
  const isDone = await fill($, draft => ({
    text: draft.startsWith('/') ? `/${name}${draft.replace(/^\/\S*/, '') || ' '}` : `/${name} ${draft}`,
    mode: 'replace',
  }))
  if (isDone) await open($, '')
}

// ───────── compactar ─────────

async function compact($: EngineInterface) {
  if (isCompacting) return
  isCompacting = true
  await set($, { panel: 'compacting', note: '' })
  const seq = (await get($)).seq
  let note: string
  try {
    const before = (await read($, live)).compactions ?? 0
    const done = await $.session.compact()
    if (done.skip !== undefined) note = `Não compactou: ${safe(done.skip)}`
    else {
      // O hook deste mod não ouve a própria chamada: conta aqui, só se ninguém contou.
      if (((await read($, live)).compactions ?? 0) === before) {
        const at = await $.clock.now()
        await update($, live, x => ({ ...x, compactions: (x.compactions ?? 0) + 1 }))
        await update($, log, l => [...l, { at, icon: '🗜️', text: 'Conversa compactada', isError: false }].slice(-40))
      }
      const { tokensBefore: a, tokensAfter: z } = done
      note = typeof a === 'number' && typeof z === 'number' ? `✔ Compactado: de ${fmtTokens(a)} para ${fmtTokens(z)} tokens` : '✔ Compactado'
    }
  } catch {
    note = 'Não deu para compactar agora.'
  }
  isCompacting = false
  // Se a pessoa abriu outro painel nesse meio tempo, ele fica como está.
  const now = await get($)
  if (now.seq === seq || now.panel === '') await set($, { panel: 'done', note })
}

// ───────── servidor de teste ─────────

async function openUrl($: EngineInterface, raw: string) {
  const url = localUrl(raw)
  if (!url) return
  for (const argv of openers(url)) {
    // cwd do próprio mod: no Windows um "rundll32.exe" plantado no projeto seria achado antes.
    const ran = await $.process.run(argv, { cwd: $.plugin.root, timeoutMs: 5000 }).catch(() => null)
    if (ran?.exitCode === 0) return set($, { panel: 'done', note: `Abrindo ${url}`, rows: [] })
  }
  return set($, { panel: 'done', note: `Não consegui abrir. Endereço: ${url}`, rows: [] })
}

async function launchRows($: EngineInterface) {
  for (const dir of [() => $.session.cwd(), () => $.session.root()]) {
    const text = await dir().then(d => $.fs.read(`${d}/.claude/launch.json`)).catch(() => null)
    if (text !== null) return launchUrls(String(text))
  }
  return []
}

async function findServers($: EngineInterface) {
  const seq = (await get($)).seq
  const declared = await launchRows($)
  const all = [
    ...(await read($, servers)).map(url => ({ url, from: 'visto num comando' })),
    ...declared,
  ].filter((r, i, list) => localUrl(r.url) === r.url && list.findIndex(o => o.url === r.url) === i).slice(0, MAX_ROWS)
  const rows: ServerRow[] = await Promise.all(all.map(async r => ({
    ...r,
    isOn: await $.http.fetch(r.url, { method: 'HEAD', redirect: 'manual', timeoutMs: 1500 }).then(() => true, () => false),
  })))
  // A pessoa fechou, trocou de painel ou saiu da barra enquanto testava: não abre nada.
  if ((await get($)).seq !== seq || dismissedSeq === seq) return
  const on = rows.filter(r => r.isOn)
  // Abre sozinho só a raiz de um endereço declarado no projeto; o resto pede um toque.
  const only = on.length === 1 ? on[0]!.url : ''
  if (only && new URL(only).pathname === '/' && declared.some(d => d.url === only)) return openUrl($, only)
  await set($, { rows: on.length > 0 ? on : rows, found: rows.length, note: '' })
}

// ───────── desenho ─────────

export const registerBar = (on: Parameters<Register>[0]) => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || e.props.isCollapsed) return next(e)
    const els = $.ui.resolve(e) as Elements['desktop']
    const { Box, Text, Button } = els
    const [below, stored] = await Promise.all([next(e), read($, bar)])
    const b = { ...DEFAULT_BAR, ...stored }
    const isFocused = e.props.isFocused === true
    if (wasFocused.get(e.surface) && !isFocused && (b.panel === 'find' || b.panel === 'ready' || b.panel === 'server')) dismissedSeq = b.seq
    wasFocused.set(e.surface, isFocused)
    const panel: BarPanel = b.seq === dismissedSeq ? '' : b.panel
    const c = e.props.bodyColumns
    const isWorking = e.props.isWorking
    const size = c >= 110 ? 0 : c >= 52 ? 1 : 2
    const isDesktop = e.surface !== 'terminal'

    /** No app o botão nativo já tem moldura; no terminal, etiqueta com fundo. */
    const chip = (key: string, label: string, onPress: () => unknown, props: { color?: string; hotkey?: string; dim?: boolean; isOn?: boolean; autoFocus?: true } = {}) => (
      <Box flexShrink={0} {...(isDesktop ? {} : { backgroundColor: props.isOn ? C.on : C.tile })}>
        <Button key={key} plain={isDesktop ? undefined : true} hotkey={props.hotkey} autoFocus={props.autoFocus} onPress={onPress}>
          <Text bold={props.isOn} color={props.color} dimColor={props.dim}>{label}</Text>
        </Button>
      </Box>
    )
    const line = (...children: RenderChildren[]) => <Box flexDirection="row" flexWrap="wrap" columnGap={1}>{children}</Box>
    /** Texto que encolhe à esquerda; o lado direito nunca quebra. */
    const row = (left: RenderChildren, right?: RenderChildren, bg?: string) => (
      <Box flexDirection="row" justifyContent="space-between" columnGap={1} paddingX={bg ? 1 : 0} backgroundColor={bg}>
        <Box flexShrink={1} minWidth={0}>{left}</Box>
        {right ? <Box flexDirection="row" flexShrink={0} columnGap={1}>{right}</Box> : null}
      </Box>
    )
    const dim = (text: string) => <Text dimColor wrap="truncate">{text}</Text>
    const head = (title: string, color: string) => row(<Text bold color={color} wrap="truncate">{title}</Text>, chip('close', '✕ fechar', () => open($, ''), { dim: true }))
    const hint = () => dim('Preenche o campo, não envia.')
    const startServer = () => chip('start', 'pedir ao Claude para subir', () => appendAndClose($, START_SERVER), { color: C.ask })
    const boxed = (child: RenderChildren) => (
      <Box flexDirection="column" paddingX={1} backgroundColor={C.field} {...(isDesktop ? { borderStyle: 'round', borderColor: C.fieldEdge } : {})}>{child}</Box>
    )

    const askPanel = () => {
      const field = els.Input ? boxed(<els.Input key="ask" value={b.isAsking || b.error ? b.question : ''} placeholder="pergunte algo sem entrar na conversa…" submitLabel="perguntar" autoFocus onSubmit={v => ask($, v)} />) : null
      const top = [head('❓ Pergunta rápida', C.ask), field]
      if (b.isAsking) return [...top, row(
        <Text color={C.ready} wrap="truncate">◌ Pensando… a conversa não é alterada</Text>,
        chip('cancel', 'cancelar', async () => { stopAsking(); await set($, { isAsking: false, question: '' }) }, { color: C.bad }),
      )]
      if (b.error) return [...top, row(<Text color={C.bad} wrap="truncate">✖ {b.error}</Text>, chip('retry', 'tentar de novo', () => ask($, b.question), { color: C.ask }))]
      if (!b.answer) return top
      return [
        ...top,
        dim(`Você: ${safe(b.question)}`),
        <Box flexDirection="row" columnGap={1}>
          <Box width={0.5} flexShrink={0} backgroundColor={C.ask} />
          <Box flexDirection="column" flexShrink={1} minWidth={0}><els.Markdown text={b.answer} /></Box>
        </Box>,
        row(dim(`não entrou na conversa${b.tokens ? ` · ${fmtTokens(b.tokens)} tokens` : ''}`), [
          // Começando com ! ou / o campo trataria a resposta como comando.
          chip('take', 'levar para o campo', () => append($, /^\s*[!\/]/.test(b.answer) ? `Resposta: ${b.answer}` : b.answer), { color: C.ask }),
          chip('clear', 'limpar', () => open($, 'ask'), { dim: true }),
        ]),
      ]
    }

    const findPanel = () => {
      const rows = Math.max(3, Math.min(6, e.props.maxRows - 7))
      const hits = matches(b.query, b.filter)
      const at = b.page * rows < hits.length ? b.page : 0
      const shown = hits.slice(at * rows, at * rows + rows)
      return [
        head('🧩 Skills e plugins', C.title),
        els.Input ? boxed(<els.Input key="find" placeholder="digite para procurar…" submitLabel="escolher" autoFocus
          onInput={v => set($, { query: v, page: 0 })}
          onSubmit={async v => { const first = matches(v, b.filter)[0]; if (first) await pick($, first.name) }} />) : null,
        line(...FILTERS.map(([id, label]) => chip(`f:${id || 'all'}`, isDesktop && b.filter === id ? `● ${label}` : label, () => set($, { filter: id, page: 0 }), { color: b.filter === id ? C.title : undefined, dim: b.filter !== id, isOn: b.filter === id }))),
        b.found < 0 ? <Text color={C.bad}>Não consegui ler a lista de comandos.</Text>
          : hits.length === 0 && b.found > 0 ? dim(`Nada encontrado para "${safe(b.query).slice(0, 40)}".`) : null,
        ...shown.map(cmd => row(
          <Button key={`cmd:${cmd.name}`} plain onPress={() => pick($, cmd.name)}>
            <Text wrap="truncate"><Text bold color={C.title}>/{cmd.name}</Text> <Text dimColor>{cmd.description.slice(0, Math.max(10, c - cmd.name.length - (c >= 70 ? 18 : 6)))}</Text></Text>
          </Button>,
          c >= 70 ? <Text dimColor>{SOURCES[cmd.source]}</Text> : null,
          C.tile,
        )),
        hits.length > 0 ? row(
          dim(`${shown.length} de ${hits.length} · escolha preenche o campo, não envia`),
          hits.length > rows ? chip('more', 'mais ▾', () => set($, { page: at + 1 }), { dim: true }) : null,
        ) : null,
      ]
    }

    const serverPanel = () => {
      const top = head('🌐 Servidor de teste', C.ok)
      if (b.rows.length === 0) return b.note === 'procurando'
        ? [top, <Text color={C.ready}>◌ Procurando o servidor…</Text>]
        : [top, <Text>Nenhum servidor local encontrado.</Text>, line(startServer()), hint()]
      if (b.rows.every(r => !r.isOn)) return [
        top,
        ...b.rows.map(r => <Text color={C.ready} wrap="truncate">○ {r.url.replace(/^https?:\/\//, '')} parece desligado</Text>),
        line(startServer(), ...b.rows.map(r => chip(`open:${r.url}`, b.rows.length > 1 ? `abrir ${r.url.replace(/^https?:\/\//, '')} mesmo assim` : 'abrir mesmo assim', () => openUrl($, r.url), { dim: true }))),
      ]
      return [top, ...b.rows.map(r => row(
        <Text wrap="truncate"><Text bold color={C.ok}>{r.url}</Text> <Text dimColor>ligado · {r.from}</Text></Text>,
        chip(`open:${r.url}`, 'abrir ↗', () => openUrl($, r.url), { color: C.ask }),
        C.tile,
      ))]
    }

    /** Resultado de uma ação: verde ou vermelho, com ✕ para fechar. */
    const donePanel = () => [row(
      <Text color={b.note.startsWith('Não') ? C.bad : b.note.startsWith('Espere') ? C.ready : C.ok}>{b.note}</Text>,
      chip('close', '✕', () => open($, ''), { dim: true }),
    )]

    const body = panel === 'ask' ? askPanel()
      : panel === 'find' ? findPanel()
        : panel === 'ready' ? [
          head('⚡ Prontos', C.ready),
          line(...READY.map(([label, text]) => chip(`ready:${label}`, label, () => appendAndClose($, text), { color: C.ready }))),
          hint(),
        ]
          : panel === 'confirm' ? [
            <Text bold color={C.compact}>🗜️ Compactar a conversa?</Text>,
            dim('Vira um resumo para liberar espaço. Não dá para desfazer.'),
            line(
              chip('yes', 'Sim, compactar', () => isWorking
                ? set($, { panel: 'done', note: 'Espere o Claude terminar para compactar.' })
                : compact($), { color: C.bad }),
              chip('no', 'Cancelar', () => open($, ''), { autoFocus: true, dim: true, isOn: true }),
            ),
          ]
            : panel === 'compacting' ? [<Text color={C.ready}>◌ Compactando…</Text>]
              : panel === 'server' ? serverPanel()
                : panel === 'done' ? donePanel()
                  : []
    // Avisos soltos (falha ao preencher, por exemplo) ficam numa linha própria.
    const note = panel !== 'done' && b.note && b.note !== 'procurando' && b.seq !== dismissedSeq
      ? <Text color={C.ready}>{b.note}</Text> : null

    const ours = (
      <Box {...(isDesktop ? { mono: true } : {})} flexDirection="column" backgroundColor={C.card}>
        {isDesktop && els.Svg ? <els.Svg source={TOP_LINE} height={2} alt="" />
          : <Text wrap="truncate">{[C.judge, C.compact, C.ask].map(color => <Text color={color}>{'▔'.repeat(Math.max(1, Math.floor(c / 3)))}</Text>)}</Text>}
        <Box flexDirection="column" paddingX={1}>
          {body}
          {note}
          <Box flexDirection="row" flexWrap="wrap" columnGap={isDesktop ? 0.5 : 1} alignItems="center">
            {chip('ask', size === 2 ? 'Perg.' : 'Pergunta', () => toggle($, 'ask', panel), { color: C.ask, hotkey: 'p', isOn: panel === 'ask' })}
            {chip('find', 'Skills', async () => { if (await toggle($, 'find', panel)) await openFind($) }, { color: C.title, hotkey: 's', isOn: panel === 'find' })}
            {chip('ready', 'Prontos', () => toggle($, 'ready', panel), { color: C.ready, hotkey: 'r', isOn: panel === 'ready' })}
            {chip('judge', 'Juiz', async () => { await open($, ''); await append($, JUDGE) }, { color: C.judge, hotkey: 'j' })}
            {chip('compact', size === 2 ? 'Compac.' : 'Compactar', () => isCompacting ? undefined
              : isWorking ? open($, 'done', { note: 'Espere o Claude terminar para compactar.' })
                : toggle($, 'confirm', panel), { color: C.compact, dim: isWorking, hotkey: 'c', isOn: panel === 'confirm' })}
            {chip('server', size === 2 ? 'Serv.' : 'Servidor', async () => {
              if (!(await toggle($, 'server', panel))) return
              await set($, { note: 'procurando' })
              await findServers($)
            }, { color: C.ok, hotkey: 'o', isOn: panel === 'server' })}
          </Box>
        </Box>
      </Box>
    )
    // Outros mods podem ter linha própria: a deles fica em cima da nossa.
    return below ? <Box flexDirection="column">{below}{ours}</Box> : ours
  })
}
