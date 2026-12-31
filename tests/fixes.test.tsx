import { expect, test } from 'claude-code/testing'

import { mascotSvg } from '../hooks/mascot'

const PANE = {
  plugin: 'cockpit',
  component: 'Pane',
  requestId: 'cockpit',
  props: { title: 'Cockpit do Claude', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

const CODING = mascotSvg({ state: 'coding', width: 200 }).label
const CONTROL = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/

/** Liga o plugin com a engine de mentira; devolve o relógio e os contadores de escrita. */
async function boot($: any, on: any, opts: { onTool?: (e: any) => any; keepWorking?: boolean; usage?: unknown } = {}) {
  const env = { now: 1_000_000, writes: {} as Record<string, number> }
  let working: any = null
  on('state.set', (_: any, e: any, next: any) => {
    env.writes[e.key] = (env.writes[e.key] ?? 0) + 1
    if (!opts.keepWorking || e.key !== 'live') return next(e)
    if (e.value.mood === 'working') working = e.value
    return next(e.value.action === 'Analisando o resultado' ? { ...e, value: working } : e)
  })
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.end', (_: any, e: any) => ({ sessionId: e.sessionId }))
  on('clock.now', () => ({ value: env.now }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: (opts.usage ?? null) as never }))
  on('tool.call', async (_: any, e: any) => (await opts.onTool?.(e)) ?? { result: {} })
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', (_: any, e: any) => ({ text: e.answer ?? '' }))
  on('turn.step', async function* (_: any, e: any) {
    for (let i = 0; i < 30; i++) { env.now += 500; yield { kind: i < 15 ? 'thinking' : 'text', text: 'abc ', index: 0 } as never }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } as never
  })
  on('agent.spawn', (_: any, e: any) => ({ agentId: e.name, model: 'claude-sonnet-5-6' }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return env
}

const start = ($: any, text: string, agentId?: string) => $.turn.start({ text, turnId: 't', ...(agentId ? { agentId } : {}) })
const complete = ($: any, reason = 'answer', agentId?: string) =>
  $.turn.complete({ answer: 'fim', reason, turnId: 't', isAborted: reason === 'aborted', durationMs: 1, ...(agentId ? { agentId } : {}) } as never)
const spawn = ($: any, name: string, extra: Record<string, unknown> = {}) =>
  $.agent.spawn({ prompt: 'x', name, description: 'tarefa ' + name, subagentType: 'claude', background: false, ...extra } as never)
const todos = (...list: [string, string][]) =>
  ({ tool: 'TodoWrite', todos: list.map(([content, status]) => ({ content, status, activeForm: '' })) }) as never

async function draw($: any, surface: 'desktop' | 'terminal' = 'desktop', cols = 60) {
  const pane = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: cols }, viewport: { columns: 200, rows: 60 }, surface })
  const texts: string[] = (await pane.findAll({ type: 'Text' })).map((t: any) => t.text)
  const svgs: string[] = (await pane.findAll({ type: 'Svg' })).map((s: any) => String(s.props.source))
  await pane.unmount()
  return { texts, all: texts.join('\n'), svgs }
}

test('bug 1: caracteres de controle e ANSI não chegam ao painel', async ($, on) => {
  await boot($, on)
  await start($, 'pedido \x1b[31mvermelho\x1b[0m\x07\x00')
  await $.tool.call({ tool: 'Bash', command: 'printf \x1b[32mok\x1b[0m \x08\x7f' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/a/\x1b]0;t\x07b.ts' } as never)
  await $.tool.call({ tool: 'mcp__ser\x01ver__ver\x02bo' } as never)
  await spawn($, 'ag\x1bente', { description: 'd\x9b' })
  for (const surface of ['desktop', 'terminal'] as const) {
    const { texts, all } = await draw($, surface)
    expect(texts.filter(t => CONTROL.test(t))).toHaveLength(0)
    expect(all).toContain('pedido vermelho')
  }
})

test('bug 2 e 3: barras cabem na largura do painel (30, 40, 80)', async ($, on) => {
  await boot($, on)
  await $.tool.call(todos(['uma', 'completed'], ['duas', 'in_progress'], ['três', 'pending']))
  await spawn($, 'a1')
  await $.tool.call({ tool: 'TodoWrite', agentId: 'a1', todos: [{ content: 'x', status: 'completed', activeForm: '' }] } as never)
  for (const cols of [30, 40, 80]) {
    for (const surface of ['desktop', 'terminal'] as const) {
      const { texts } = await draw($, surface, cols)
      // O primeiro trecho de "━" (e seus 6 blocos) é o filete da marca, não uma barra.
      const widest = Math.max(...texts.slice(texts.findIndex(t => /^━+$/.test(t)) + 7).filter(t => /^━+$/.test(t)).map(t => t.length))
      expect(widest).toBeLessThanOrEqual(cols - 8)
    }
  }
})

test('bug 4: o raciocínio não grava estado a cada pedaço', async ($, on) => {
  const env = await boot($, on)
  await start($, 'faça')
  env.writes = {}
  for await (const c of $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-6' } as never)) void c
  expect(env.writes.live ?? 0).toBeLessThanOrEqual(3)
})

test('bug 5: quem está rodando nunca some da lista', async ($, on) => {
  await boot($, on)
  for (let i = 0; i < 11; i++) await spawn($, `agente-${i}.`)
  for (let i = 0; i < 12; i++) await $.tool.call({ tool: 'Monitor', description: `vigia-${i}.`, tool_use_id: `m${i}` } as never)
  const { all } = await draw($)
  expect(all).toContain('agente-0.')
  expect(all).toContain('11 ativos')
  expect(all).toContain('vigia-0.')
  expect(all).toContain('12 rodando')
})

test('bug 6: evento de Monitor não encerra o job; TaskStop marca como parada', async ($, on) => {
  await boot($, on, { onTool: e => (e.tool === 'Monitor' ? { result: { taskId: 'mon123' } } : undefined) })
  await $.tool.call({ tool: 'Monitor', description: 'vigia' } as never)
  await start($, '<task-notification><task-id>mon123</task-id><event>linha</event></task-notification>')
  expect((await draw($)).all).toContain('1 rodando')
  await $.tool.call({ tool: 'TaskStop', task_id: 'mon123' } as never)
  const { all } = await draw($)
  expect(all).toContain('0 rodando')
  expect(all).toContain('parada')
})

test('bug 6: notificação em turno de subagente encerra o job', async ($, on) => {
  await boot($, on, { onTool: e => (e.tool === 'Monitor' ? { result: { taskId: 'mon456' } } : undefined) })
  await $.tool.call({ tool: 'Monitor', description: 'vigia' } as never)
  await start($, '<task-notification><task-id>mon456</task-id><status>completed</status></task-notification>', 'a1')
  expect((await draw($)).all).toContain('0 rodando')
})

test('bug 6: subagente retomado volta a ativo e a marca de 2º plano vem do spawn', async ($, on) => {
  await boot($, on)
  await spawn($, 'a1', { background: true })
  expect((await draw($)).all).toContain('2º plano')
  await complete($, 'answer', 'a1')
  expect((await draw($)).all).toContain('0 ativos')
  await start($, 'continue', 'a1')
  expect((await draw($)).all).toContain('1 ativo')
})

test('bug 6: conclusão que chega antes da linha do agente não se perde', async ($, on) => {
  await boot($, on)
  await complete($, 'answer', 'rapido')
  await spawn($, 'rapido')
  expect((await draw($)).all).toContain('0 ativos · 1 pronto')
})

test('bug 7: plano sobrevive a turno sem texto, start inválido e ferramenta negada', async ($, on) => {
  await boot($, on, { onTool: e => (e.note === 'negar' || e.items?.[0]?.content === 'negada' ? { deny: 'não' } : undefined) })
  await $.tool.call(todos(['uma', 'in_progress'], ['duas', 'pending']))
  await start($, '')
  expect((await draw($)).all).toContain('Etapa 1 de 2')
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', start: 99 } as never)
  expect((await draw($)).all).toContain('Etapa 1 de 2')
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', note: 'negar' } as never)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'negada', status: 'pending' }] } as never)
  const { all } = await draw($)
  expect(all).toContain('Etapa 1 de 2')
  expect(all).toContain('uma')
})

test('bug 8: ferramenta que termina depois do turno não desfaz o Concluído', async ($, on) => {
  await boot($, on, { onTool: async () => { await complete($); return { result: {} } } })
  await start($, 'faça')
  await $.tool.call({ tool: 'Read', file_path: '/a' } as never)
  expect((await draw($)).all).toContain('CONCLUÍDO')
})

test('bug 8: turno abortado não é "Terminou"; /clear zera o painel', async ($, on) => {
  await boot($, on)
  await start($, 'pedido antigo')
  await complete($, 'aborted')
  const stopped = (await draw($)).all
  expect(stopped).toContain('Interrompido')
  expect(/Terminou|CONCLUÍDO|Tarefa concluída/.test(stopped)).toBeFalsy()
  await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } } as never)
  expect((await draw($)).all).not.toContain('pedido antigo')
})

test('com algo em segundo plano não há "Concluído": estado de espera até terminar', async ($, on) => {
  await boot($, on)
  await start($, 'faça')
  await spawn($, 'a1')
  await spawn($, 'a2')
  await complete($)
  const waiting = await draw($)
  expect(waiting.all).toContain('Aguardando 2 em segundo plano')
  expect(/CONCLUÍDO|Tarefa concluída/.test(waiting.all)).toBeFalsy()
  await complete($, 'answer', 'a1')
  await complete($, 'answer', 'a2')
  expect((await draw($)).all).toContain('Tarefa concluída')
})

test('turno de outro agente não vira pedido nem apaga o plano', async ($, on) => {
  await boot($, on)
  await start($, 'pedido real')
  await $.tool.call(todos(['uma', 'in_progress']))
  for (const text of [
    '<agent-message from="e5394ec2c">[Subagent hand-back] pronto</agent-message>',
    'Another Claude session sent a message: oi',
    '[Subagent hand-back] feito',
  ]) await start($, text)
  const { all } = await draw($)
  expect(all).toContain('pedido real')
  expect(all).toContain('Etapa 1 de 1')
  expect(all).not.toContain('agent-message')
})

test('visual: palco primeiro, mascote em rects, fonte estável e estado com tempo mínimo', async ($, on) => {
  // Mantém o "trabalhando" no estado: desenha o que o painel mostra enquanto a ferramenta roda.
  const env = await boot($, on, { keepWorking: true })
  const during = async (tool: string) => {
    await $.tool.call({ tool, file_path: '/a' } as never)
    // Os textos antes do palco são só os da marca: o rótulo vem logo depois do filete.
    const { texts } = await draw($)
    expect(texts[0]).toBe('✦ Cockpit')
    return texts[texts.findIndex((t: string, i: number) => i > 1 && !/^(v.*|━+)$/.test(t))]
  }
  await start($, 'faça')
  await $.tool.call(todos(['uma', 'in_progress'], ['duas', 'pending']))
  expect(await during('Edit')).toBe(CODING)
  env.now += 500
  const first = await draw($)
  // O "pensando" curto depois da ferramenta não troca o estado.
  expect(first.all).toContain(CODING)
  expect(first.svgs.filter(x => !x.includes("preserveAspectRatio='none'"))).toHaveLength(2) // mascote e base (as barras finas não contam)
  expect(first.svgs[0]).not.toContain('<image')
  expect(first.svgs[0]).toContain('fill="#d97757"')
  env.now += 500
  expect((await draw($)).svgs[0]).toBe(first.svgs[0])
  // Leitura logo em seguida: o estado não pula antes do tempo mínimo.
  env.now += 500
  expect(await during('Read')).toBe(CODING)
  env.now += 3000
  expect(await during('Read')).toBe('Procurando')
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const nodes: any[] = await pane.findAll({})
  const firstSvg = nodes.findIndex(n => n.type === 'Svg')
  expect(nodes.slice(0, firstSvg).filter(n => n.type === 'Text').every(n => /✦ Cockpit|^v|^━+$/.test(n.text))).toBe(true)
  await pane.unmount()
})

test('transição: dois desenhos no mesmo estado têm fonte idêntica; a troca muda a fonte', async ($, on) => {
  const env = await boot($, on)
  await start($, 'faça')
  const a = (await draw($)).svgs[0]
  env.now += 1000
  expect((await draw($)).svgs[0]).toBe(a)
  env.now += 5000
  await complete($)
  const b = (await draw($)).svgs[0]
  expect(b === a).toBeFalsy()
  env.now += 5000
  expect((await draw($)).svgs[0]).toBe(b)
})

test('troca saindo do passeio: caminha do ponto e da direção onde estava, sem teletransporte', async ($, on) => {
  const env = await boot($, on, { keepWorking: true })
  await start($, 'faça')
  await draw($)
  env.now += 3000
  await $.tool.call({ tool: 'mcp__a__b' } as never)
  await draw($)
  env.now += 2400 // 2,0 s de rota depois dos 0,4 s de transição: 68 px à direita do centro
  await $.tool.call({ tool: 'Read', file_path: '/a' } as never)
  const source = (await draw($)).svgs[0]!
  expect(source).toContain('values="68 0;0 0" dur="0.4s"')
  env.now += 1000
  expect((await draw($)).svgs[0]).toBe(source)
})

test('rótulos: comando, edição e o que ainda roda em segundo plano', async ($, on) => {
  const env = await boot($, on, { keepWorking: true })
  await start($, 'faça')
  await $.tool.call({ tool: 'Bash', command: 'ls' } as never)
  expect((await draw($)).texts).toContain('Rodando comando')
  env.now += 3000
  await $.tool.call({ tool: 'Edit', file_path: '/a' } as never)
  expect((await draw($)).texts).toContain(CODING)
  await spawn($, 'a1')
  expect((await draw($)).texts).toContain(`${CODING} · 1 em segundo plano`)
})

test('em repouso (idle e done) nenhuma animação é infinita', async ($, on) => {
  const env = await boot($, on)
  expect((await draw($)).svgs.join('')).not.toContain('indefinite')
  await start($, 'faça')
  await draw($)
  env.now += 3000
  await complete($)
  const done = (await draw($)).svgs.join('')
  expect(done).toContain('<animate')
  expect(done).not.toContain('indefinite')
})

test('transição presente, mascote interativo e o % nunca encolhe', async ($, on) => {
  const env = await boot($, on, { usage: { context: { percent: 45, tokens: 9, window: 100 }, rateLimits: [{ kind: 'five_hour', percentUsed: 30 }] } })
  await start($, 'faça')
  await draw($)
  env.now += 3000
  await complete($)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const mascot = (await pane.findAll({ type: 'Svg' }))[0]!
  expect(mascot.props.isInteractive).toBe(true)
  expect(String(mascot.props.source)).toContain('<set attributeName="opacity" to="1" begin="0s" dur="0.4s"/>')
  expect(String((await pane.findAll({ type: 'Svg' })).at(-1)!.props.source)).toContain('>30%</text>')
  await pane.unmount()
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const boxes = (await term.findAll({ type: 'Box' })).filter((b: any) => b.text === '  30%')
  expect(boxes).toHaveLength(1)
  expect(boxes[0]!.props.flexShrink).toBe(0)
  await term.unmount()
})

test('esforço do ajudante e compactações aparecem', async ($, on) => {
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))
  on('agent.spawn', () => ({ agentId: 'e1', model: 'claude-sonnet-5-6' }) as never)
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'oi', toolUses: [] }] }) as never)
  on('turn.step', async function* (_: any, e: any) { return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: null } as never })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'x', description: 'revisar', subagentType: 'claude' } as never)
  for await (const c of $.turn.step({ turnId: 't', index: 0, agentId: 'e1', model: 'claude-sonnet-5-6', effort: 'low' } as never)) void c
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'oi', toolUses: [] }] } as never)
  const pane = await $.ui.mount({ plugin: 'cockpit', component: 'Pane', requestId: 'cockpit', surface: 'desktop', props: { title: 'c', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } })
  expect(await pane.find({ type: 'Text', text: /baixo/ })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: /1 compactação/ })).toBeTruthy()
  await pane.unmount()
})
