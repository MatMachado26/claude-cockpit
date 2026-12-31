import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'cockpit',
  component: 'Pane',
  requestId: 'cockpit',
  props: { title: 'Cockpit do Claude', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

test('o painel mostra o mascote e o plano no estilo Plan View', async ($, on) => {
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({
    tool: 'TodoWrite',
    todos: [
      { content: 'Escrever receitas', status: 'completed', activeForm: '' },
      { content: 'Comparar ingredientes', status: 'in_progress', activeForm: '' },
      { content: 'Rodar testes', status: 'pending', activeForm: '' },
    ],
  } as never)


  for (const surface of ['terminal', 'desktop'] as const) {
  const pane = await $.ui.mount({ ...PANE, surface })
  const img = surface === 'terminal' ? await pane.find({ type: 'Text', text: /▜█████▛/ }) : await pane.find({ type: 'Svg' })
  expect(img).toBeTruthy()
  expect((await pane.find({ type: 'Text', text: /Etapa 2 de 3/ }))?.text).toContain('Etapa 2 de 3')
  expect((await pane.find({ type: 'Text', text: /Rodar testes/ }))?.text).toContain('Rodar testes')
  expect(await pane.find({ type: 'Text', text: /Escrever receitas/ })).toBeTruthy()
  await pane.unmount()
  }
})

test('o contador anda de 1 em 1 segundo e o subagente aparece sem Client', async ($, on) => {
  let now = 1_000_900
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))
  on('agent.spawn', () => ({ agentId: 'a1', model: 'claude-sonnet-5-5' }) as never)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'x', name: 'auditar:segredos', description: 'auditar:segredos', subagentType: 'claude' } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    for (const [at, shown] of [[1_001_000, '0:01'], [1_002_050, '0:02'], [1_003_010, '0:03']] as const) {
      now = at
      const pane = await $.ui.mount({ ...PANE, surface })
      expect(await pane.find({ type: 'Text', text: new RegExp('^' + shown + '$') })).toBeTruthy()
      expect(await pane.find({ type: 'Text', text: /auditar:segredos/ })).toBeTruthy()
      expect(await pane.find({ type: 'Client' })).toBeFalsy()
      await pane.unmount()
    }
  }
})
