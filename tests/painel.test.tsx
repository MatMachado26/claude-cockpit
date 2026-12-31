import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'cockpit',
  component: 'Pane',
  requestId: 'cockpit',
  props: { title: 'Cockpit do Claude', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

/** Engine de mentira com ajudantes numerados e uma resposta com uso de tokens. */
async function boot($: any, on: any, opts: { manifest?: string; usage?: unknown; isError?: boolean } = {}) {
  const env = { reads: [] as string[], spawned: 0 }
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: (opts.usage ?? null) as never }))
  on('fs.read', (_: any, e: any) => { env.reads.push(String(e.path)); return { value: opts.manifest ?? '{}' } })
  on('tool.call', () => ({ result: {}, isError: opts.isError === true }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer ?? '' }))
  on('agent.spawn', () => ({ agentId: `a${env.spawned++}`, model: 'claude-sonnet-5-6' }) as never)
  on('turn.step', async function* (_: any, e: any) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 2000, cache_read_input_tokens: 35000, cache_creation_input_tokens: 0, output_tokens: 1000 } } as never
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return env
}

const spawn = ($: any, i: number) => $.agent.spawn({ prompt: 'x', description: `tarefa-${i}. ${'descrição longa '.repeat(5)}`, subagentType: 'claude' } as never)
const step = async ($: any, id: string) => {
  for await (const c of $.turn.step({ turnId: 't', index: 0, agentId: id, model: 'claude-sonnet-5-6', effort: 'high' } as never)) void c
}
/** As barras do app são Svg esticados; mascote, base e limites não. */
const isBar = (n: any) => String(n.props.source).includes("preserveAspectRatio='none'")
const complete = ($: any, id: string, reason = 'answer') =>
  $.turn.complete({ answer: 'fim', reason, turnId: 't', isAborted: reason === 'aborted', durationMs: 1, agentId: id } as never)

async function draw($: any, surface: 'desktop' | 'terminal', cols = 60) {
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: cols }, viewport: { columns: 200, rows: 60 }, surface })
  const nodes: any[] = await pane.findAll({})
  const texts: string[] = nodes.filter(n => n.type === 'Text').map(n => n.text)
  const svgs: any[] = nodes.filter(n => n.type === 'Svg')
  await pane.unmount()
  return { nodes, texts, all: texts.join('\n'), svgs }
}

test('o topo mostra o título e a versão lida do plugin.json', async ($, on) => {
  const env = await boot($, on, { manifest: '{"version":"9.9.9"}' })
  const { texts } = await draw($, 'desktop')
  expect(texts[0]).toBe('✦ Cockpit')
  expect(texts).toContain('v9.9.9')
  expect(env.reads[0]).toContain('.claude-plugin/plugin.json'.split('/')[1]!)
})

test('barra por ajudante: com plano é real; sem plano nunca tem porcentagem', async ($, on) => {
  await boot($, on)
  for (let i = 0; i < 4; i++) await spawn($, i)
  await $.tool.call({ tool: 'TodoWrite', agentId: 'a0', todos: [{ content: 'x', status: 'completed', activeForm: '' }, { content: 'y', status: 'pending', activeForm: '' }] } as never)
  await complete($, 'a2')
  await complete($, 'a3', 'error')
  for (const surface of ['desktop', 'terminal'] as const) {
    const { texts, all } = await draw($, surface)
    expect(texts).toContain('1/2')
    expect(texts).toContain('em andamento')
    expect(texts).toContain('feito')
    expect(texts).toContain('falhou')
    if (surface === 'terminal') expect(texts.some(t => /^[╍┅]+$/.test(t))).toBe(true)
    else {
      const { svgs } = await draw($, surface)
      expect(svgs.filter(isBar).map(n => n.props.alt)).toEqual(expect.arrayContaining(['1/2', 'em andamento', 'feito', 'falhou']))
      expect(texts.filter(t => /[━╍┅▌]/.test(t)).filter(t => !/^━+$/.test(t))).toHaveLength(0)
    }
    expect(all).not.toContain('%\n')
    expect(texts.filter(t => /\d%/.test(t))).toHaveLength(0)
  }
})

test('contexto e ajudantes em tokens, sem porcentagem de contexto; compactações mesmo em zero', async ($, on) => {
  await boot($, on, { usage: { context: { percent: 66, tokens: 132_000, window: 200_000 }, rateLimits: [] } })
  await spawn($, 0)
  await step($, 'a0')
  for (const surface of ['desktop', 'terminal'] as const) {
    const { all } = await draw($, surface)
    expect(all).toContain('132k de 200k tokens · livres 68k')
    expect(all).toContain('tokens: 38k no contexto · 1k escritos')
    expect(all).toContain('gerados 1k tokens')
    expect(all).toContain('0 compactações do contexto')
    expect(all).not.toContain('66%')
  }
})

test('12 e 40 ajudantes: todos os rodando aparecem, 4 concluídos em cartão, no máximo 3 Svg e árvore abaixo do limite', async ($, on) => {
  await boot($, on, { usage: { context: { percent: 1, tokens: 9, window: 100 }, rateLimits: [{ kind: 'five_hour', percentUsed: 83 }] } })
  for (let i = 0; i < 20; i++) await $.tool.call({ tool: 'Monitor', description: `vigia ${i} ${'com um nome comprido '.repeat(4)}`, tool_use_id: `m${i}` } as never)
  for (let i = 0; i < 40; i++) {
    await spawn($, i)
    await step($, `a${i}`)
    if (i % 2) await complete($, `a${i}`)
    if (i !== 11 && i !== 39) continue
    for (const surface of ['desktop', 'terminal'] as const) {
      for (const cols of [32, 80]) {
        const { nodes, texts, all, svgs } = await draw($, surface, cols)
        for (let j = 0; j <= i; j += 2) expect(all).toContain(`tarefa-${j}.`)
        const running = Math.floor(i / 2) + 1
        const finished = i + 1 - running
        expect(all).toContain(`${finished - 4} concluídos antes`)
        expect(texts.filter(t => /^(em andamento|feito)( ·|$)/.test(t) || /^.+\n.+\n  (em andamento|feito)/.test(t))).toHaveLength(running + 4)
        expect(svgs.filter(n => !isBar(n)).length).toBeLessThanOrEqual(3)
        // A raiz sem os campos só de teste (`text` repete o conteúdo em todo nível).
        const size = JSON.stringify(nodes[0], (k, v) => (k === 'text' || k === 'key' ? undefined : v)).length
        expect(size).toBeLessThan(95_000)
      }
    }
  }
})

test('em 30, 52 e 80 colunas nenhuma barra, número ou tempo quebra a linha', async ($, on) => {
  await boot($, on, { usage: { context: { percent: 90, tokens: 180_000, window: 200_000 }, costUsd: 1, rateLimits: [{ kind: 'five_hour', percentUsed: 83, resetsAt: '2030-01-01T00:00:00Z' }, { kind: 'seven_day_sonnet', percentUsed: 12 }] } })
  await $.tool.call({ tool: 'TodoWrite', todos: [{ content: 'uma', status: 'in_progress', activeForm: '' }] } as never)
  await spawn($, 0)
  await step($, 'a0')
  await spawn($, 1)
  await complete($, 'a1', 'aborted')
  for (const cols of [30, 52, 80]) {
    for (const surface of ['desktop', 'terminal'] as const) {
      const { nodes, texts, svgs } = await draw($, surface, cols)
      const bars = texts.slice(texts.findIndex(x => /^━+$/.test(x)) + 7).filter(t => /^[━╍┅]+$/.test(t))
      if (surface === 'terminal') expect(bars.length).toBeGreaterThan(1)
      expect(Math.max(...bars.map(t => t.length))).toBeLessThanOrEqual(cols - 8)
      expect(texts.find(t => /^━+$/.test(t))!.length).toBe(cols - 4)
      // Número e tempo ficam numa caixa que não encolhe.
      for (const label of ['em andamento', 'interrompido', '0:00']) {
        expect(nodes.some(n => n.type === 'Box' && n.props.flexShrink === 0 && n.text.startsWith(label))).toBe(true)
      }
      if (surface === 'desktop') {
        const meters = String(svgs.at(-1)!.props.source)
        expect(meters).toContain(`viewBox="0 0 ${(cols - 6) * 8} 44"`)
      }
    }
  }
})

test('estado vazio explica cada seção e nada aparece em inglês ou como comando', async ($, on) => {
  await boot($, on)
  const empty = (await draw($, 'desktop')).all
  for (const text of ['Sem pedido no momento', 'vazia', 'Nenhum ajudante nem tarefa', 'aparece após a primeira resposta', '5 horas', 'Nada ainda']) expect(empty).toContain(text)
  await $.tool.call({ tool: 'Bash', command: 'git status' } as never)
  await spawn($, 0)
  await complete($, 'a0')
  const used = (await draw($, 'desktop')).all
  expect(used).toContain('Ajudante começou: tarefa-0.')
  expect(used).toContain('Ajudante terminou: tarefa-0.')
  expect(used).not.toContain('git status')
  expect(used).not.toContain('subagente')
})

const nasty = 'diz "oi" em C:\\\\pasta\\\\arquivo '.repeat(4)
const sizeOf = (root: unknown) => JSON.stringify(root, (k, v) => (k === 'text' || k === 'key' ? undefined : v)).length

/** Ajudantes no pior caso: plano, tokens, ações, erros e último passo cheio de aspas e barras. */
async function crowd($: any, on: any, total: number) {
  await boot($, on, { usage: { context: { percent: 90, tokens: 180_000, window: 200_000 }, costUsd: 1, rateLimits: [{ kind: 'five_hour', percentUsed: 83 }] }, isError: true })
  for (let i = 0; i < 20; i++) await $.tool.call({ tool: 'Monitor', description: nasty, tool_use_id: `m${i}` } as never)
  for (let i = 0; i < total; i++) {
    await $.agent.spawn({ prompt: 'x', description: `t${i}. ${nasty}`, subagentType: 'claude' } as never)
    await step($, `a${i}`)
    await $.tool.call({ tool: 'Bash', agentId: `a${i}`, description: nasty, command: 'x' } as never)
  }
}

test('o 13º ajudante mostra esforço legível, erros e último passo, em 32 e 80 colunas', async ($, on) => {
  await crowd($, on, 13)
  for (const cols of [32, 80]) {
    for (const surface of ['desktop', 'terminal'] as const) {
      const { nodes, texts, all } = await draw($, surface, cols)
      // O esforço do 13º fica numa linha só dele, curta o bastante para o painel estreito.
      expect(texts).toContain('Sonnet 5.6 · alto')
      expect(all).toContain('1 erro ↳ diz "oi"')
      expect(sizeOf(nodes[0])).toBeLessThan(95_000)
    }
  }
})

test('70 ajudantes rodando no pior caso: todos aparecem em cartão e a árvore cabe', async ($, on) => {
  await crowd($, on, 70)
  for (const cols of [32, 80]) {
    for (const surface of ['desktop', 'terminal'] as const) {
      const { nodes, all } = await draw($, surface, cols)
      for (let i = 0; i < 70; i++) expect(all).toContain(`t${i}. `)
      // Um Text cortado com reticências só mostra a primeira linha: nunca pode ter várias.
      expect(nodes.filter(n => n.type === 'Text' && n.text.includes('\n') && n.props.wrap === 'truncate')).toHaveLength(0)
      expect(all).not.toContain('rodando…')
      expect(all).not.toContain('… +70')
      expect(sizeOf(nodes[0])).toBeLessThan(95_000)
    }
  }
})

test('no app: fonte monoespaçada, um cartão por ajudante e nada de esforço desconhecido; o terminal não muda', async ($, on) => {
  await boot($, on)
  await spawn($, 0)
  await spawn($, 1)
  await step($, 'a0')
  const app = await draw($, 'desktop', 80)
  expect(app.nodes[0].props.mono).toBe(true)
  expect(app.nodes.filter(n => n.type === 'Box' && n.props.width === 0.5 && ['#22d3ee', '#86efac'].includes(n.props.backgroundColor))).toHaveLength(3)
  // Barras finas e do mesmo tamanho, com fonte estável entre redesenhos.
  const bars = app.svgs.filter(isBar).filter(n => n.props.alt === 'em andamento' || n.props.alt === 'feito')
  expect(bars).toHaveLength(2)
  expect((await draw($, 'desktop', 80)).svgs.filter(isBar).map(n => n.props.source)).toEqual(app.svgs.filter(isBar).map(n => n.props.source))
  expect(app.all).not.toContain('▌')
  expect(app.all).not.toContain('esforço —')
  expect(app.nodes.filter(n => n.type === 'Text' && n.props.size)).toHaveLength(0)
  const term = await draw($, 'terminal', 80)
  expect(term.nodes[0].props.mono).toBeFalsy()
  expect(term.all).toContain('▌')
  expect(term.all).toContain('esforço —')
})

test('o turno conta enquanto houver ajudante ou tarefa rodando e congela no fim do último; a sessão anda em segundos', async ($, on) => {
  let now = 1_000_000
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer ?? '' }))
  on('agent.spawn', () => ({ agentId: 'a1', model: 'claude-sonnet-5-6' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'faça', turnId: 't' })
  await spawn($, 0)
  now += 10_000
  await $.turn.complete({ answer: 'fim', reason: 'answer', turnId: 't', isAborted: false, durationMs: 1 } as never)
  const turnAndSession = async () => {
    const { texts } = await draw($, 'desktop', 80)
    return [texts[texts.indexOf('turno') - 1], texts[texts.indexOf('sessão') - 1]]
  }
  now += 30_000
  expect(await turnAndSession()).toEqual(['0:40', '0:40'])
  now += 1_000
  expect(await turnAndSession()).toEqual(['0:41', '0:41'])
  await complete($, 'a1')
  now += 3_600_000
  expect(await turnAndSession()).toEqual(['0:41', '1:00:41'])
})

test('32 e 64 colunas: esforço e tokens não saem cortados', async ($, on) => {
  await boot($, on)
  await spawn($, 0)
  await step($, 'a0')
  await spawn($, 1)
  await complete($, 'a1')
  for (const cols of [32, 64]) {
    const { texts, all } = await draw($, 'desktop', cols)
    expect(all).toContain('Sonnet 5.6 · alto')
    if (cols === 64) expect(all).toContain('1 pronto')
    const room = (cols >= 64 ? Math.floor((cols - 6) / 2) - 1 : cols - 6) - 4
    const tokens = texts.filter(t => /^(tokens: )?\d+k /.test(t))
    expect(tokens.length).toBeGreaterThan(0)
    for (const line of tokens) expect(line.length).toBeLessThanOrEqual(room)
  }
})

test('servidor em segundo plano não mantém o turno contando; acima de 1h os tempos ficam em 3 caixas', async ($, on) => {
  let now = 1_000_000
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer ?? '' }))
  on('tool.call', () => ({ result: {} }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.turn.start({ text: 'faça', turnId: 't' })
  await $.tool.call({ tool: 'Bash', command: 'npm run dev', run_in_background: true, tool_use_id: 's1' } as never)
  now += 10_000
  await $.turn.complete({ answer: 'fim', reason: 'answer', turnId: 't', isAborted: false, durationMs: 1 } as never)
  now += 3_700_000
  const { texts, all, nodes } = await draw($, 'desktop', 32)
  expect(all).toContain('1 rodando')
  expect(texts[texts.indexOf('turno') - 1]).toBe('0:10')
  expect(texts[texts.indexOf('sessão') - 1]).toBe('1:01:50')
  // Três caixas por linha: "passos" é a última da primeira fileira.
  const rows = nodes.filter(n => n.type === 'Box' && n.props.columnGap === 1 && n.text.includes('turno'))
  expect(rows.some(n => n.text.includes('passos') && !n.text.includes('turnos'))).toBe(true)
})

test('concluídos: 4 cartões e uma linha; [Ver] abre a lista; pedido novo recolhe todos; descartados continuam na conta', async ($, on) => {
  let now = 1_000_000
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer ?? '' }))
  let spawned = 0
  on('agent.spawn', () => ({ agentId: `a${spawned++}`, model: 'claude-sonnet-5-6' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 33; i++) {
    await spawn($, i)
    now += 1_000
    if (i >= 6) await complete($, `a${i}`, i === 6 ? 'error' : 'answer')
  }
  // Faixas laterais dos cartões de ajudante (a linha-resumo é contada junto).
  const stripes = (nodes: any[]) => nodes.filter(n => n.type === 'Box' && n.props.width === 0.5 && ['#22d3ee', '#86efac', '#e5534b'].includes(n.props.backgroundColor)).length
  const before = await draw($, 'desktop')
  expect(before.all).toContain('6 ativos · 27 prontos')
  expect(before.all).toContain('✔ 23 concluídos antes · 1 falhou')
  for (const i of [29, 30, 31, 32]) expect(before.all).toContain(`tarefa-${i}.`)
  expect(before.all).not.toContain('tarefa-28.')
  const count = stripes(before.nodes)

  const pane = await $.ui.mount({ ...PANE, viewport: { columns: 200, rows: 60 }, surface: 'desktop' })
  await pane.press({ key: 'team:done' })
  await pane.unmount()
  const open = await draw($, 'desktop')
  expect(open.all).toContain('Ocultar')
  expect(open.all).toContain('✖ tarefa-6.')
  expect(open.all).toContain('… +3')

  now += 1_000
  await $.turn.start({ text: 'outro pedido', turnId: 'u' })
  const after = await draw($, 'desktop')
  expect(after.all).toContain('27 concluídos antes')
  expect(after.all).not.toContain('Ocultar')
  expect(stripes(after.nodes)).toBe(count - 4)

  // Acima de 40 linhas saem os concluídos mais antigos, mas a conta não muda.
  for (let i = 33; i < 45; i++) await spawn($, i)
  const full = await draw($, 'desktop')
  expect(full.all).toContain('18 ativos · 27 prontos')
  expect(full.all).toContain('27 concluídos antes · 1 falhou')
})
