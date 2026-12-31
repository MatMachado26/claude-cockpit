// Desenho do painel: marca, palco e os cartões AGORA, EQUIPE, RECURSOS, SESSÃO e LINHA DO TEMPO.
import type { Elements } from 'claude-code'

import { fmtDur, fmtResetIn, fmtTokens, fmtUsd, prettyModel, safe, secondOf } from './format'
import type { AgentRow, BgJob, Limit, Live, LogLine, Task, TeamDone, Usage } from '../types'

const C = {
  pink: '#f472b6', purple: '#8b5cf6', cyan: '#22d3ee', title: '#e879f9', card: '#232220', tile: '#2d2b28',
  edge: '#3a3836', track: '#3b3a4a', ok: '#86efac', okDeep: '#16a34a', now: '#fdba74', warn: '#d4a72c', bad: '#e5534b', main: '#d97757',
}
const PLAN_ROWS = 8
const LOG_ROWS = 6
// A engine recusa a árvore acima de 100 mil caracteres: acima deste teto o painel se reduz sozinho.
const MAX_TREE = 90_000
const FULL_AGENTS = 12
const DESC_MAX = 60
const DONE_CARDS = 4
const DONE_ROWS = 20
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/** Largura útil do cartão: painel menos margem, borda e respiro (1+1+1 de cada lado). */
export const cardWidth = (cols: number) => Math.max(24, Math.min(74, cols - 6))

/** Cor entre duas cores hex. */
const mix = (a: string, b: string, t: number) => {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16)
  const c = [1, 3, 5].map(i => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t))
  return `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`
}

const LIMIT_NAMES: Record<string, [string, string]> = {
  five_hour: ['5 horas', '5 h'], seven_day: ['Semana', 'Sem.'],
  seven_day_opus: ['Semana Opus', 'Opus'], seven_day_sonnet: ['Semana Sonnet', 'Sonnet'],
}
const limitName = (kind: string, isSmall: boolean) => LIMIT_NAMES[kind]?.[isSmall ? 1 : 0] ?? safe(kind.replace(/_/g, ' '))
const heat = (p: number) => (p >= 80 ? C.bad : p >= 60 ? C.warn : C.ok)
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Um único desenho estático com todos os limites (app desktop). */
const metersSvg = (W: number, rows: { name: string; pct: number; reset: string }[]) => {
  const vw = W * 8
  const isNarrow = vw < 300
  const lw = isNarrow ? 48 : 84
  const tail = isNarrow ? 44 : vw < 400 ? 48 : 132
  const bw = vw - lw - tail
  const gradient = (id: string, a: string, b: string) =>
    `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="${vw}"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
  const body = rows.map((r, i) => {
    const y = i * 22
    const p = Math.max(0, Math.min(100, r.pct))
    return `<text x="0" y="${y + 15}" fill="#e8e6e3">${xml(r.name)}</text>`
      + `<rect x="${lw}" y="${y + 7}" width="${bw}" height="8" rx="4" fill="${C.track}"/>`
      + (p > 0 ? `<rect x="${lw}" y="${y + 7}" width="${Math.max(8, Math.round(bw * p / 100))}" height="8" rx="4" fill="url(#${p >= 80 ? 'h' : 'a'})"/>` : '')
      + `<text x="${lw + bw + 40}" y="${y + 15}" fill="${heat(r.pct)}" font-weight="700" text-anchor="end">${Math.round(r.pct)}%</text>`
      + (vw >= 400 && r.reset ? `<text x="${vw}" y="${y + 15}" fill="#9a958f" font-size="11" text-anchor="end">renova em ${r.reset}</text>` : '')
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${rows.length * 22}" viewBox="0 0 ${vw} ${rows.length * 22}" font-family="Segoe UI,sans-serif" font-size="12">`
    + `<defs>${gradient('a', C.pink, C.purple)}${gradient('h', C.now, C.bad)}</defs>${body}</svg>`
}

/**
 * Barra fina do app: um Svg estático que ocupa a largura da caixa. `pct` null é a listrada (sem medida).
 * A fonte só depende dos argumentos, para o desenho não piscar entre redesenhos.
 */
const barSvg = (cells: number, pct: number | null, from: string, to: string) => {
  const vw = Math.max(8, cells) * 8
  const filled = pct === null ? vw : Math.round(vw * Math.max(0, Math.min(100, pct)) / 100)
  // Aspas simples e cor chapada quando dá: a fonte pesa no limite da árvore.
  const defs = pct === null
    ? `<pattern id='p' width='12' height='6' patternUnits='userSpaceOnUse' patternTransform='skewX(-25)'><rect width='7' height='6' fill='${from}'/></pattern>`
    : from === to ? '' : `<linearGradient id='p'><stop stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient>`
  const rect = (w: number, fill: string) => `<rect width='${w}' height='6' rx='3' fill='${fill}'/>`
  return `<svg xmlns='http://www.w3.org/2000/svg' width='2000' height='6' viewBox='0 0 ${vw} 6' preserveAspectRatio='none'>`
    + (defs ? `<defs>${defs}</defs>` : '') + rect(vw, C.track) + (filled > 0 ? rect(filled, defs ? 'url(#p)' : from) : '') + '</svg>'
}
// Rótulo de largura fixa: assim as barras de todos os cartões têm o mesmo comprimento.
const LABEL_W = 12
// Faixa lateral contínua (um Box colorido, sem caracteres).
const STRIPE_W = 0.5

export type PanelData = {
  x: Live; u: Usage; entries: LogLine[]; agents: AgentRow[]; plan: Task[]; jobs: BgJob[]
  now: number; cols: number; version: string; isBusy: boolean; isWaiting: boolean
  stageLabel: string; mood: { label: string; dot: string; color: string }
  done: TeamDone; onToggleDone: () => unknown
}

export const drawPanel = (
  els: Pick<Elements['terminal'], 'Box' | 'Text'> & Partial<Pick<Elements['terminal'], 'Button'>>,
  Svg: Elements['desktop']['Svg'] | null,
  mascot: unknown,
  d: PanelData,
) => {
  const { Box, Text, Button } = els
  const { x, u, now } = d
  const W = cardWidth(d.cols)
  // No app a fonte é proporcional: lá o painel usa a célula monoespaçada e cartões com borda.
  const isDesktop = Svg !== null
  const isSmall = W < 38
  const isLarge = W >= 58
  const spin = ['◐', '◓', '◑', '◒'][secondOf(now) % 4] ?? '◐'
  const effort = x.effort ? `esforço ${x.effort}` : ''

  /** O nome encolhe com reticências; o lado direito nunca quebra. */
  const row = (left: unknown, right?: unknown) => (
    <Box flexDirection="row" justifyContent="space-between" columnGap={1}>
      <Box flexShrink={1} minWidth={0}>{left as never}</Box>
      {right ? <Box flexShrink={0}>{right as never}</Box> : null}
    </Box>
  )
  const dim = (s: string) => <Text dimColor wrap="truncate">{s}</Text>
  /** Trecho em degradê agrupado em poucos blocos, para não gastar um nó por célula. */
  const blocks = (to: number, width: number, stops: string[], char = '━') => {
    const n = Math.min(6, to)
    return Array.from({ length: Math.max(0, n) }, (_, s) => {
      const start = Math.floor((s * to) / n)
      const end = Math.floor(((s + 1) * to) / n)
      const at = ((start + end - 1) / 2 / Math.max(1, width - 1)) * (stops.length - 1)
      const i = Math.min(stops.length - 2, Math.max(0, Math.floor(at)))
      return <Text color={mix(stops[i]!, stops[i + 1]!, at - i)}>{char.repeat(end - start)}</Text>
    })
  }
  /** Barra em degradê, 0–100. */
  const gbar = (p: number, width: number, a = C.pink, b = C.purple) => {
    const filled = Math.round((Math.max(0, Math.min(100, p)) / 100) * width)
    return (
      <Text wrap="truncate">
        {blocks(filled, width, [a, b])}
        {width > filled ? <Text color={C.track}>{'━'.repeat(width - filled)}</Text> : null}
      </Text>
    )
  }
  const thin = (cells: number, pct: number | null, from: string, to: string, alt: string) => {
    const Draw = Svg!
    return <Draw source={barSvg(cells, pct, from, to)} height={6} alt={alt} />
  }
  /** Barra de largura cheia: Svg no app, caracteres no terminal. */
  const wideBar = (p: number, from: string, to: string, alt: string) =>
    isDesktop ? thin(W - 2, p, from, to, alt) : gbar(p, W - 2, from, to)
  const card = (title: string, right: string, border: string, accent: string, children: unknown) => (
    <Box flexDirection="column" borderStyle="round" borderColor={border} backgroundColor={C.card} paddingX={1} marginBottom={1}>
      <Box flexDirection="row" justifyContent="space-between" columnGap={1} backgroundColor={C.tile}>
        <Box flexDirection="row" columnGap={1} flexShrink={1} minWidth={0}>
          {isDesktop ? <Box width={STRIPE_W} flexShrink={0} backgroundColor={accent} /> : null}
          <Box flexShrink={1} minWidth={0}>
            <Text wrap="truncate">{isDesktop ? null : <Text color={accent}>▌</Text>}<Text bold color={C.title}>{title}</Text></Text>
          </Box>
        </Box>
        {right ? <Box flexShrink={0}><Text dimColor>{right}</Text></Box> : null}
      </Box>
      {children as never}
    </Box>
  )

  // ── marca, palco e estado ──
  const brand = (
    <Box flexDirection="column">
      {row(<Text bold color={C.title}>✦ Cockpit</Text>, d.version ? <Text dimColor>{`v${d.version}`}</Text> : null)}
      <Text wrap="truncate">{blocks(d.cols - 4, d.cols - 4, [C.pink, C.purple, C.cyan], '━')}</Text>
    </Box>
  )
  const isEndedError = x.mood === 'error' && x.turnEndedAt !== null
  // O turno só para quando o trabalho dele termina: ajudantes e fluxos contam; servidor e monitor ficam ligados e não contam.
  const flows = d.jobs.filter(j => j.kind === 'workflow')
  const others = [...d.agents, ...flows]
  const isStillRunning = d.agents.some(a => !a.isDone) || flows.some(j => j.status === 'running')
  const turnEnd = x.turnEndedAt === null || isStillRunning ? now : Math.max(x.turnEndedAt, ...others.map(o => o.endedAt ?? 0))
  const turnTime = x.turnStartedAt === 0 ? '—' : fmtDur(x.turnStartedAt, turnEnd)
  // Antes do primeiro pedido não há o que mostrar ao lado do estado.
  const shownTime = x.turnStartedAt === 0 ? '' : turnTime
  const stateText = (
    <Text bold wrap="truncate" color={d.mood.color}>{`${d.isBusy ? spin : d.mood.dot} ${(isEndedError ? 'Falhou' : d.mood.label).toUpperCase()}`}</Text>
  )
  const model = x.model ? safe(prettyModel(x.model)) : ''
  const stage = (
    <Box flexDirection="column" marginBottom={1}>
      {mascot as never}
      <Text bold color={d.mood.color} wrap="truncate">{d.stageLabel}</Text>
      <Box flexDirection="column" backgroundColor={C.tile}>
        {isSmall || !(model || effort || shownTime) ? row(stateText, model ? <Text bold>{model}</Text> : null) : row(stateText,
          <Text>
            <Text bold>{model}</Text>
            {effort ? <Text dimColor> · esforço </Text> : null}
            {x.effort ? <Text color={C.now}>{x.effort}</Text> : null}
            {shownTime ? <Text color={C.cyan}>{` · ${shownTime}`}</Text> : null}
          </Text>)}
        {isSmall && (effort || shownTime) ? row(
          <Text wrap="truncate">{effort ? <Text dimColor>esforço </Text> : null}<Text color={C.now}>{x.effort}</Text></Text>,
          shownTime ? <Text color={C.cyan}>{shownTime}</Text> : null,
        ) : null}
      </Box>
    </Box>
  )

  // ── AGORA ──
  const plan = d.plan
  const done = plan.filter(t => t.status === 'completed').length
  const step = Math.min(plan.length, (plan.findIndex(t => t.status === 'in_progress') + 1) || done + 1)
  const focus = plan.findIndex(t => t.status !== 'completed')
  const from = Math.max(0, Math.min(focus < 0 ? plan.length : focus - 2, plan.length - PLAN_ROWS))
  const pct = plan.length > 0 ? Math.round((done / plan.length) * 100) : null
  const isActing = d.isBusy && !d.isWaiting
  const nowCard = card(plan.length > 0 ? `🚩 AGORA · Etapa ${step} de ${plan.length}` : '🚩 AGORA', '', C.cyan, C.pink, [
    x.prompt ? <Text wrap="truncate"><Text dimColor>Pedido: </Text>{x.prompt}</Text> : null,
    isActing || pct !== null ? row(
      <Text color={C.now} wrap="truncate">{isActing ? `▸ ${x.action}` : '▸ Andamento do plano'}</Text>,
      pct === null ? null : <Text bold>{`${pct}%`}</Text>,
    ) : null,
    pct === null ? null : wideBar(pct, C.pink, C.purple, `plano: ${done} de ${plan.length}`),
    from > 0 ? dim(`✅ ${from} etapas anteriores`) : null,
    ...plan.slice(from, from + PLAN_ROWS).map(t => (
      <Text wrap="truncate" bold={t.status === 'in_progress'} dimColor={t.status !== 'in_progress'}>
        {`${t.status === 'completed' ? '✅' : t.status === 'in_progress' ? '🟠' : '⚪'} ${t.text}`}
      </Text>
    )),
    plan.length > from + PLAN_ROWS ? dim(`… +${plan.length - from - PLAN_ROWS} etapas`) : null,
    !x.prompt && !isActing && plan.length === 0 ? dim('Sem pedido no momento. O plano aparece aqui.') : null,
  ])

  // ── EQUIPE ──
  const running = d.agents.filter(a => !a.isDone)
  const finished = d.agents.filter(a => a.isDone).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
  const recent = finished.filter(a => (a.endedAt ?? 0) >= d.done.foldedBefore).slice(0, DONE_CARDS)
  const { dropped } = d.done
  const Wa = isLarge ? Math.floor(W / 2) - 1 : W
  /** 'line': cartão de uma linha, o menor desenho de quem está rodando. */
  type Mode = 'full' | 'short' | 'line'
  const agentBlock = (a: AgentRow, index: number, mode: Mode) => {
    const isShort = mode === 'short'
    const name = clip(a.description || a.type, DESC_MAX)
    const model = a.model ? safe(prettyModel(a.model)) : '—'
    // Na grade de duas colunas, o bloco da esquerda não encosta no da direita.
    const gutter = isLarge && index % 2 === 0 ? 1 : 0
    const isFail = a.isDone && a.last.startsWith('✖')
    const color = !a.isDone ? C.cyan : isFail ? C.bad : C.ok
    // Largura que sobra para o conteúdo: o cartão (borda e respiro) gasta 2 a mais que a coluna de marca.
    const room = isDesktop ? Wa - 1 : Wa
    const isWide = room >= 46
    // No app, esforço que não se conhece não aparece.
    const effortName = a.effort || (isDesktop ? '' : '—')
    const count = `${a.tools} ${a.tools === 1 ? 'ação' : 'ações'}`
    const errors = a.errors > 0 ? ` · ${a.errors} ${a.errors === 1 ? 'erro' : 'erros'}` : ''
    const counts = <Text dimColor>{count}{errors ? <Text color={C.bad}>{errors}</Text> : null}</Text>
    const total = a.plan.length
    const made = a.plan.filter(t => t.status === 'completed').length
    // Sem plano não há medida: nunca se inventa porcentagem.
    const label = total > 0 ? `${made}/${total}` : !a.isDone ? 'em andamento' : isFail ? a.last.slice(2) : 'feito'
    // No bloco estreito a contagem de ações sai antes de a barra ficar sem espaço; os erros ficam.
    const both = ` · ${count}${errors}`
    const tail = !a.isDone || isWide || isDesktop ? '' : room - 3 - label.length - both.length >= 4 ? both : errors
    const cells = isShort ? 4 : Math.max(4, room - 3 - label.length - tail.length)
    const filled = total > 0 ? Math.round((made / total) * cells) : a.isDone ? cells : 0
    const bar = isDesktop
      ? thin(room - 2 - LABEL_W, total === 0 && !a.isDone ? null : total > 0 ? (made / total) * 100 : 100,
        total === 0 && !a.isDone ? C.cyan : isFail ? C.bad : C.ok, isFail ? C.bad : isShort ? C.ok : C.okDeep, label)
      : total === 0 && !a.isDone
      ? <Text color={C.cyan} wrap="truncate">{(secondOf(now) % 2 ? '┅' : '╍').repeat(cells)}</Text>
      : (
        <Text wrap="truncate">
          {filled > 0 ? <Text color={isFail ? C.bad : C.ok}>{'━'.repeat(filled)}</Text> : null}
          {cells > filled ? <Text color={C.track}>{'━'.repeat(cells - filled)}</Text> : null}
        </Text>
      )
    // Largura de texto dentro do cartão: nada pode sair cortado, então o que não cabe encurta ou desce de linha.
    const inner = isDesktop ? Wa - 4 : Wa - 2
    const longTokens = a.ctxTokens === undefined ? null
      : `${isWide ? 'tokens: ' : ''}${fmtTokens(a.ctxTokens)} ${isWide ? 'no contexto' : 'contexto'} · ${fmtTokens(a.outTokens ?? 0)} ${room < 34 ? 'escr.' : 'escritos'}`
    const shortTokens = a.ctxTokens === undefined ? null : `${fmtTokens(a.ctxTokens)} · ${fmtTokens(a.outTokens ?? 0)} escr.`
    // No app, o encerrado estreito leva a contagem na linha dos tokens.
    const hasCounts = isDesktop && a.isDone && !isWide
    const beside = hasCounts ? count.length + errors.length + 1 : 0
    const fitting = [longTokens, shortTokens].find(t => t !== null && t.length + beside <= inner)
    const tokens = fitting ?? (longTokens !== null && longTokens.length <= inner ? longTokens : shortTokens)
    const tokenLines = !hasCounts ? [tokens ? dim(tokens) : null]
      : fitting || !tokens ? [row(tokens ? dim(tokens) : null, counts)]
      : [dim(tokens), counts]
    const isLongMeta = `${model} · esforço ${effortName}`.length > inner
    const meta = (
      <Text wrap="truncate">
        <Text color={C.title}>{model}</Text>
        {effortName ? <Text dimColor>{isLongMeta ? ' · ' : ' · esforço '}</Text> : null}
        {effortName ? <Text color={C.now}>{effortName}</Text> : null}
      </Text>
    )
    const title = row(
      <Text bold color={a.isDone ? undefined : C.cyan} wrap="truncate">{`${!a.isDone ? spin : isFail ? '✖' : '✔'} ${name}${a.isBackground ? ' (2º plano)' : ''}`}</Text>,
      <Text color={color}>{a.startedAt === 0 ? '—' : fmtDur(a.startedAt, a.endedAt ?? now)}</Text>,
    )
    const progress = <Text color={total > 0 ? undefined : color}>{label}{!isShort && tail ? <Text dimColor>{tail}</Text> : null}</Text>
    const glyph = !a.isDone ? spin : isFail ? '✖' : '✔'
    if (mode === 'line') {
      const time = a.startedAt === 0 ? '—' : fmtDur(a.startedAt, a.endedAt ?? now)
      const line = `${glyph} ${clip(name, Math.max(4, inner - time.length - 5))} · ${time}`
      return (
        <Box flexDirection="column" width={isLarge ? '50%' : '100%'} paddingRight={gutter} marginBottom={isDesktop ? 0.25 : 0}>
          <Box flexDirection="row" backgroundColor={C.tile}>
            {isDesktop ? <Box width={STRIPE_W} flexShrink={0} backgroundColor={color} /> : null}
            <Box flexShrink={1} minWidth={0} paddingX={isDesktop ? 1 : 0}>
              <Text color={color} wrap="truncate">{isDesktop ? line : `▌${line}`}</Text>
            </Box>
          </Box>
        </Box>
      )
    }
    // Cartão: faixa lateral na cor do estado e fundo próprio. Na grade, o par fica com a mesma altura.
    const framed = (children: unknown) => (
      <Box flexDirection="column" width={isLarge ? '50%' : '100%'} paddingRight={gutter} marginBottom={0.25}>
        <Box flexDirection="row" flexGrow={1} backgroundColor={C.tile}>
          <Box width={STRIPE_W} flexShrink={0} backgroundColor={color} />
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} paddingX={1}>
            {children as never}
          </Box>
        </Box>
      </Box>
    )
    const barLine = (end: unknown) => (
      <Box flexDirection="row" columnGap={1} alignItems="center">
        <Box flexGrow={isDesktop ? 1 : 0} flexShrink={1} minWidth={0}>{bar}</Box>
        <Box flexShrink={0} {...(isDesktop ? { width: LABEL_W } : {})}>{end as never}</Box>
      </Box>
    )
    const shortMeta = <Text wrap="truncate"><Text color={C.title}>{model}</Text>{effortName ? <Text dimColor> · </Text> : null}{effortName ? <Text color={C.now}>{effortName}</Text> : null}</Text>
    if (isShort) {
      const content = [
        title,
        isDesktop && a.isDone && a.errors > 0 ? row(shortMeta, <Text color={C.bad}>{errors.slice(3)}</Text>) : shortMeta,
        barLine(<Text color={total > 0 ? undefined : color}>{label}{!isDesktop && a.isDone && errors ? <Text color={C.bad}>{errors}</Text> : null}</Text>),
        a.isDone ? null : (
          <Text wrap="truncate">
            {a.errors > 0 ? <Text color={C.bad}>{`${errors.slice(3)} `}</Text> : null}
            <Text dimColor>{`↳ ${a.last}`}</Text>
          </Text>
        ),
      ]
      return isDesktop ? framed(content) : (
        <Box flexDirection="column" width={isLarge ? '50%' : '100%'} paddingRight={gutter} backgroundColor={C.tile}>
          {content}
        </Box>
      )
    }
    const content = [
      title,
      isWide ? row(meta, counts) : meta,
      barLine(progress),
      ...tokenLines,
      a.isDone ? null : row(dim(`↳ ${a.last}`), isWide ? null : counts),
    ]
    if (isDesktop) return framed(content)
    const height = 3 + (tokens ? 1 : 0) + (a.isDone ? 0 : 1)
    return (
      <Box flexDirection="row" columnGap={1} width={isLarge ? '50%' : '100%'} paddingRight={gutter} backgroundColor={C.tile}>
        <Box flexShrink={0}><Text color={color}>{Array(height).fill('▌').join('\n')}</Text></Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {content}
        </Box>
      </Box>
    )
  }
  const bgRunning = d.jobs.filter(j => j.status === 'running').length
  const isTeamEmpty = d.agents.length === 0 && d.jobs.length === 0 && dropped.n === 0
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
  const activeCount = plural(running.length, 'ativo')
  const readyCount = `${activeCount} · ${plural(finished.length + dropped.n, 'pronto')}`
  /** Linha-resumo dos concluídos sem cartão e, aberta, uma linha por ajudante. */
  const summary = (cards: AgentRow[], isOpen: boolean) => {
    const rest = finished.filter(a => !cards.includes(a))
    const total = rest.length + dropped.n
    if (total === 0) return null
    const isFail = (a: AgentRow) => a.last.startsWith('✖')
    const failed = dropped.failed + rest.filter(isFail).length
    const errors = dropped.errors + rest.reduce((sum, a) => sum + a.errors, 0)
    const listed = [...rest].sort((a, b) => Number(isFail(b)) - Number(isFail(a))).slice(0, DONE_ROWS)
    return (
      <Box flexDirection="column" marginBottom={0.25}>
        <Box flexDirection="row" backgroundColor={C.tile}>
          {isDesktop ? <Box width={STRIPE_W} flexShrink={0} backgroundColor={C.ok} /> : null}
          <Box flexDirection="row" flexGrow={1} flexShrink={1} minWidth={0} columnGap={1} justifyContent="space-between" paddingX={1}>
            <Box flexShrink={1} minWidth={0}>
              <Text>
                <Text color={C.ok}>{`✔ ${plural(total, 'concluído')} antes`}</Text>
                {failed > 0 ? <Text color={C.bad}>{` · ${failed} ${failed === 1 ? 'falhou' : 'falharam'}`}</Text> : null}
                {errors > 0 ? <Text dimColor>{` · ${plural(errors, 'erro')}`}</Text> : null}
              </Text>
            </Box>
            <Box flexShrink={0}>{Button
              ? <Button key="team:done" plain={isDesktop ? undefined : true} onPress={d.onToggleDone}><Text>{d.done.isOpen ? 'Ocultar' : 'Ver'}</Text></Button>
              : <Text dimColor>sem botão para abrir</Text>}</Box>
          </Box>
        </Box>
        {isOpen ? listed.map(a => {
          const time = a.startedAt === 0 ? '—' : fmtDur(a.startedAt, a.endedAt ?? now)
          const tail = ` · ${time}${a.errors > 0 ? ` · ${plural(a.errors, 'erro')}` : ''}`
          return <Text wrap="truncate" color={isFail(a) ? C.bad : undefined} dimColor={!isFail(a)}>{`${isFail(a) ? '✖' : '✔'} ${clip(a.description || a.type, Math.max(8, W - tail.length - 2))}${tail}`}</Text>
        }) : null}
        {isOpen && total > listed.length ? dim(`… +${total - listed.length}`) : null}
      </Box>
    )
  }
  type Level = { full: number; short: number; shown: number; cards: number; isOpen: boolean }
  const teamCard = ({ full, short, shown, cards, isOpen }: Level) => {
    const done = recent.slice(0, cards)
    const drawn = [
      ...running.slice(0, shown).map((a, i) => agentBlock(a, i, i < full ? 'full' : i < short ? 'short' : 'line')),
      ...done.map((a, i) => agentBlock(a, Math.min(shown, running.length) + i, 'short')),
    ]
    return card('🤖 EQUIPE', isTeamEmpty ? 'vazia' : W < 34 ? activeCount : readyCount,
    running.length + bgRunning > 0 ? C.cyan : C.edge, C.cyan, [
      isTeamEmpty ? dim('Nenhum ajudante nem tarefa em segundo plano.') : null,
      drawn.length > 0 ? <Box flexDirection="row" flexWrap="wrap">{drawn}</Box> : null,
      running.length > shown ? dim(`… +${running.length - shown} rodando`) : null,
      summary(done, isOpen),
      d.jobs.length > 0 ? row(<Text bold color={C.cyan} wrap="truncate">🌙 Segundo plano</Text>, <Text dimColor>{`${bgRunning} rodando`}</Text>) : null,
      ...d.jobs.map(j => {
        const color = j.status === 'running' ? C.cyan : j.status === 'completed' ? C.ok : C.bad
        const glyph = j.status === 'running' ? spin : j.status === 'completed' ? '✔' : j.status === 'failed' ? '✖' : '■'
        return row(
          <Text color={color} wrap="truncate">{`${glyph} ${j.label}${j.status === 'killed' ? ' (parada)' : ''}`}</Text>,
          <Text color={color}>{j.startedAt === 0 ? '—' : fmtDur(j.startedAt, j.endedAt ?? now)}</Text>,
        )
      }),
    ])
  }

  // ── RECURSOS ──
  const used = u.tokens !== null && u.window ? (u.tokens / u.window) * 100 : 0
  const made = x.outTokens + d.agents.reduce((sum, a) => sum + (a.outTokens ?? 0), 0)
  const compactions = x.compactions ?? 0
  const limits = (Array.isArray(u.limits) ? u.limits : []).slice(0, 4)
  const isInline = W * 8 >= 400
  const resets = limits.map((l: Limit) => fmtResetIn(l.resetsAt, now))
  const later = isInline ? [] : limits.flatMap((l, i) => {
    if (!resets[i] || (l.kind !== 'five_hour' && (isSmall || l.kind !== 'seven_day'))) return []
    return [`${l.kind === 'five_hour' ? limitName(l.kind, isSmall) : 'semana'} em ${resets[i]}`]
  })
  const nameWidth = isSmall ? 7 : 14
  const barCells = Math.max(4, Math.min(30, W - nameWidth - 6 - (isInline ? 17 : 0)))
  const meterRow = (name: string, p: number | null, reset: string) => (
    <Box flexDirection="row">
      <Box flexShrink={0} width={nameWidth}><Text wrap="truncate">{name}</Text></Box>
      <Box flexGrow={isDesktop ? 1 : 0} flexShrink={1} minWidth={0}>{isDesktop
        ? thin(barCells, p ?? 0, C.pink, C.purple, p === null ? 'sem leitura' : `${Math.round(p)}% usado`)
        : gbar(p ?? 0, barCells, (p ?? 0) >= 80 ? C.now : C.pink, (p ?? 0) >= 80 ? C.bad : C.purple)}</Box>
      <Box flexShrink={0}>
        <Text>
          <Text bold color={heat(p ?? 0)}>{p === null ? '  —' : `  ${Math.round(p)}%`}</Text>
          {reset ? <Text dimColor>{` renova em ${reset}`}</Text> : null}
        </Text>
      </Box>
    </Box>
  )
  const limitRows = limits.length === 0
    ? [meterRow(limitName('five_hour', isSmall), null, ''), meterRow(limitName('seven_day', isSmall), null, '')]
    : Svg
      ? [<Svg
          key="limits"
          source={metersSvg(W, limits.map((l, i) => ({ name: limitName(l.kind, W * 8 < 300), pct: l.pct, reset: resets[i]! })))}
          height={limits.length * 22}
          alt={limits.map((l, i) => `${limitName(l.kind, false)}: ${Math.round(l.pct)}% usado${resets[i] ? `, renova em ${resets[i]}` : ''}`).join('; ')}
        />]
      : limits.map((l, i) => meterRow(limitName(l.kind, isSmall), l.pct, isInline ? resets[i]! : ''))
  const resources = card('📊 RECURSOS', '', C.purple, C.purple, [
    row(<Text bold wrap="truncate">Contexto da conversa</Text>, isLarge ? <Text dimColor>o que o Claude está lembrando</Text> : null),
    u.tokens === null
      ? dim(isSmall ? '— (após a 1ª resposta)' : '— tokens (aparece após a primeira resposta)')
      : (
        <Text wrap="truncate">
          <Text bold color={C.title}>{`${fmtTokens(u.tokens)}${u.window ? ` de ${fmtTokens(u.window)}` : ''}${isSmall ? '' : ' tokens'}`}</Text>
          {u.window ? <Text dimColor> · livres </Text> : null}
          {u.window ? <Text bold color={C.ok}>{fmtTokens(Math.max(0, u.window - u.tokens))}</Text> : null}
        </Text>
      ),
    wideBar(used, used >= 80 ? C.now : C.pink, used >= 80 ? C.bad : C.purple, `contexto: ${fmtTokens(u.tokens)} de ${fmtTokens(u.window)} tokens`),
    row(
      <Text wrap="truncate"><Text dimColor>gerados </Text><Text bold color={C.cyan}>{`${fmtTokens(made)}${isSmall ? '' : ' tokens'}`}</Text></Text>,
      <Text><Text dimColor>custo </Text><Text bold color={C.ok}>{fmtUsd(u.costUsd)}</Text></Text>,
    ),
    <Text wrap="truncate" backgroundColor={C.tile}>
      {'🗜️ '}<Text bold color={C.title}>{String(compactions)}</Text>{` ${compactions === 1 ? 'compactação' : 'compactações'}${isSmall ? '' : ' do contexto'}`}
    </Text>,
    <Box marginTop={1}><Text wrap="truncate"><Text bold>Limites de uso do plano</Text>{isSmall ? null : <Text dimColor> · % já usado</Text>}</Text></Box>,
    ...limitRows,
    later.length > 0 ? dim(`Renova: ${later.join(' · ')}`) : null,
  ])

  // ── SESSÃO ──
  const tiles: [string, string, string][] = [
    [turnTime, 'turno', C.cyan],
    [x.sessionStartedAt === 0 ? '—' : fmtDur(x.sessionStartedAt, now), 'sessão', C.cyan],
    [String(x.steps), 'passos', C.title],
    [String(x.turns), 'turnos', C.title],
    [String(x.tools), 'ações', C.pink],
    [String(x.edits), 'edições', C.pink],
    [String(x.errors), 'erros', x.errors > 0 ? C.bad : C.ok],
  ]
  // Abaixo de 26 colunas, 4 rótulos não cabem lado a lado.
  // Acima de uma hora o tempo ganha um campo e não cabe em 4 caixas estreitas.
  const perRow = isLarge ? 7 : W < 26 || (W < 34 && tiles.some(t => t[0].length > 5 && t[0].includes(':'))) ? 3 : 4
  const session = card('⏱️ SESSÃO', '', C.edge, C.pink,
    Array.from({ length: Math.ceil(tiles.length / perRow) }, (_, r) => (
      <Box flexDirection="row" columnGap={1} marginTop={r > 0 ? 1 : 0}>
        {Array.from({ length: perRow }, (_, i) => {
          const t = tiles[r * perRow + i]
          return (
            <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} alignItems="center" backgroundColor={t ? C.tile : undefined}>
              {t ? <Text bold tabular color={t[2]} wrap="truncate">{t[0]}</Text> : null}
              {t ? <Text dimColor wrap="truncate">{t[1]}</Text> : null}
            </Box>
          )
        })}
      </Box>
    )))

  // ── LINHA DO TEMPO ──
  const last = d.entries.slice(-LOG_ROWS)
  const clockOf = (at: number) => {
    const t = new Date(at)
    return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
  }
  const timeline = card('🧭 LINHA DO TEMPO', '', C.edge, C.purple,
    last.length === 0 ? dim('Nada ainda. Mande um pedido.') : last.map((ln, i) => {
      const isLast = i === last.length - 1
      return (
        <Text wrap="truncate">
          {isSmall ? null : <Text dimColor>{`${clockOf(ln.at)} `}</Text>}
          <Text color={C.purple}>{isLast ? '● ' : '│ '}</Text>
          <Text color={ln.isError ? C.bad : isLast ? C.main : undefined} dimColor={!ln.isError && !isLast}>{`${ln.icon} ${ln.text}`}</Text>
        </Text>
      )
    }))

  const tree = (level: Level) => (
    <Box {...(isDesktop ? { mono: true } : {})} flexDirection="column" paddingX={1}>
      {brand}
      {stage}
      {nowCard}
      {teamCard(level)}
      {resources}
      {session}
      {timeline}
    </Box>
  )
  // Encolhe nesta ordem: lista aberta, cartões de concluídos, cartão completo, curto e, por fim, quem está rodando.
  const all = running.length
  const best: Level = { full: FULL_AGENTS, short: all, shown: all, cards: DONE_CARDS, isOpen: d.done.isOpen }
  const small: Level = { ...best, cards: 0, isOpen: false }
  const levels: Level[] = [
    best,
    { ...best, isOpen: false },
    small,
    ...[8, 4, 0].map(full => ({ ...small, full })),
    ...[40, 30, 20, 10, 0].map(short => ({ ...small, full: 0, short })),
  ]
  // Centenas de ajudantes: os últimos viram uma contagem, para o painel nunca sumir.
  for (let shown = Math.min(all, 200); shown > 0; shown -= 20) levels.push({ ...small, full: 0, short: 0, shown: shown - 1 })
  for (const level of levels) {
    const drawn = tree(level)
    if (JSON.stringify(drawn).length <= MAX_TREE) return drawn
  }
  return tree({ ...small, full: 0, short: 0, shown: 0 })
}
