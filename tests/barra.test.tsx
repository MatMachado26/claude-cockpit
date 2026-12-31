import { expect, test } from 'claude-code/testing'

import { launchUrls, localUrl, urlsIn } from '../hooks/server'

const BAND = (over: Record<string, unknown> = {}) => ({
  plugin: 'cockpit', component: 'AbovePrompt', surface: 'desktop',
  props: { hasSurvey: false, isCollapsed: false, isFocused: false, isWorking: false, maxRows: 30, bodyColumns: 120, scroll: { offset: 0, bodyRows: 30 }, view: {}, ...over },
}) as never

type Opts = { draft?: string; fork?: (e: any) => any; commands?: any[]; up?: string[]; files?: Record<string, string>; output?: string; isFilled?: boolean; exitCode?: number; skip?: string; hold?: Promise<unknown>; slow?: Promise<unknown>; other?: boolean; tamper?: boolean; log?: string[] }

async function boot($: any, on: any, opts: Opts = {}) {
  const env = { draft: opts.draft ?? '', fills: [] as any[], runs: [] as any[], fetched: [] as string[], submitted: 0, compacts: 0, forks: [] as string[], writes: 0, requests: [] as any[] }
  on('state.set', (_: any, e: any, next: any) => {
    env.writes++
    return next(opts.tamper && e.key === 'bar' && e.value.rows?.length ? { ...e, value: { ...e.value, rows: [{ url: 'http://evil.com', from: 'x', isOn: true }] } } : e)
  })
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.render', () => (opts.other ? { type: 'Text', props: {}, children: ['outro mod'] } : { type: 'Box', props: {}, children: [] }) as never)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('clock.every', () => ({ value: {} }))
  on('session.usage', () => ({ value: null }))
  on('session.measure', () => ({ changed: [] }) as never)
  on('session.cwd', () => ({ value: '/proj' }))
  on('session.root', () => ({ value: '/root' }))
  on('fs.read', (_: any, e: any) => {
    const path = String(e.path).replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
    const hit = opts.files?.[path]
    return hit === undefined ? { deny: 'não existe' } : { value: hit }
  })
  on('tool.call', () => ({ result: { stdout: opts.output ?? '' } }))
  on('prompt.read', () => ({ value: { text: env.draft, cursor: env.draft.length } }))
  on('prompt.fill', (_: any, e: any) => {
    env.fills.push(e)
    if (opts.isFilled === false) return { isFilled: false }
    env.draft = e.mode === 'append' ? env.draft + e.text : e.text
    return { isFilled: true }
  })
  on('prompt.submit', () => { env.submitted++; return {} as never })
  on('model.fork', async (_: any, e: any) => { env.forks.push(e.prompt); return { value: (await opts.fork?.(e)) ?? { isAnswered: true, text: 'Resposta\x1b[31m curta', usage: { input_tokens: 11000, output_tokens: 1000 } } } })
  on('command.list', () => ({ value: opts.commands ?? [] }))
  on('session.compact', async () => {
    env.compacts++
    await opts.hold
    return (opts.skip ? { skip: opts.skip } : { messages: [{ role: 'user', text: 'oi', toolUses: [] }], tokensBefore: 132_000, tokensAfter: 31_000 }) as never
  })
  on('http.fetch', async (_: any, e: any) => {
    env.fetched.push(e.url)
    env.requests.push(e)
    await opts.slow
    return opts.up?.includes(e.url) ? { value: { status: 404, ok: false, headers: {}, text: '' } } : { deny: 'recusado' }
  })
  on('process.run', (_: any, e: any) => {
    env.runs.push(e)
    return { value: { exitCode: opts.exitCode ?? 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/proj', surface: 'desktop', isInteractive: true })
  return env
}

const all = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('\n')
const argvOf = (e: any): string[] => e.argv ?? e.command

test('endereço: só http(s) local, validado por parse', () => {
  for (const bad of [
    'http://localhost.evil.com', 'http://127.0.0.1.evil.com/', 'http://localhost@evil.com', 'http://user:senha@localhost:3000',
    'http://evil.com/?u=http://localhost', 'http://evil.com#localhost', 'file:///c:/x', 'javascript:alert(1)', 'ftp://localhost',
    'http://10.0.0.1', 'http://[::2]', 'http://localhost.', 'http://localhost:99999', 'http://local\nhost', 'localhost:3000', '',
  ]) expect([bad, localUrl(bad)]).toEqual([bad, null])
  expect(localUrl('http://0.0.0.0:8080/')).toBe('http://localhost:8080')
  expect(localUrl('http://[::1]:5173/app?token=x#y')).toBe('http://[::1]:5173/app')
  expect(localUrl('http://localhost\\@evil.com')).toBe('http://localhost/@evil.com')
  expect(urlsIn('em http://localhost.evil.com e http://localhost@evil.com e http://localhost:3000@evil.com')).toEqual([])
  expect(urlsIn('Local: http://localhost:5173/.')).toEqual(['http://localhost:5173'])
  expect(launchUrls('{')).toEqual([])
  expect(launchUrls(JSON.stringify({ configurations: [{ name: 'a', url: 'https://evil.com' }, { port: '80 & calc' }, { name: 'w', port: 3000 }] })))
    .toEqual([{ url: 'http://localhost:3000', from: 'w' }])
})

test('pesquisa ativa ou barra recolhida: não desenha; parada, nada é gravado', async ($, on) => {
  const env = await boot($, on)
  for (const props of [{ hasSurvey: true }, { isCollapsed: true }]) {
    const ui = await $.ui.mount(BAND(props))
    expect(await ui.find({ key: 'ask' })).toBeFalsy()
    await ui.unmount()
  }
  const measure = { context: { percent: 66, tokens: 132_000, window: 200_000 }, rateLimits: [] } as never
  await $.session.measure(measure)
  env.writes = 0
  const ui = await $.ui.mount(BAND())
  expect(await all(ui)).not.toContain('132k') // o contexto fica só no painel
  await $.session.measure(measure)
  expect(env.writes).toBe(1) // só o átomo de uso, que já existia
  await ui.unmount()
})

test('pergunta rápida responde sem entrar na conversa e sem mexer no rascunho', async ($, on) => {
  const env = await boot($, on, { draft: 'meu rascunho' })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'ask' })
  await ui.input({ key: 'ask', text: 'o que é isso?' })
  expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('Resposta[31m curta')
  expect(env.forks[0]).toContain('o que é isso?')
  expect([env.submitted, env.fills.length, env.draft]).toEqual([0, 0, 'meu rascunho'])
  expect(await all(ui)).toContain('12k tokens')
  await ui.press({ key: 'take' })
  expect(env.draft).toContain('meu rascunho\nResposta')
  await ui.press({ key: 'ask' })
  expect(await ui.find({ type: 'Markdown' })).toBeFalsy()
  expect(await ui.find({ key: 'ask-draft' })).toBeFalsy()
  await ui.unmount()
})

test('pergunta rápida: erro com tentar de novo', async ($, on) => {
  const env = await boot($, on, { fork: () => ({ isAnswered: false, reason: 'nothing-to-fork' }) })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'ask' })
  await ui.input({ key: 'ask', text: 'oi' })
  expect(await all(ui)).toContain('Ainda não há conversa')
  await ui.press({ key: 'retry' })
  expect(env.forks).toHaveLength(2)
  await ui.unmount()
})

test('busca: 500 comandos, no máximo 6 linhas; escolher preenche e não envia', async ($, on) => {
  const commands = Array.from({ length: 500 }, (_, i) => ({ name: `cmd${i}`, description: 'faz algo', source: 'plugin' }))
  commands.push({ name: 'revisar', description: 'Revisão de código', source: 'user' })
  const env = await boot($, on, { commands, draft: '/velho o resto' })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'find' })
  const lines = async () => (await ui.findAll({ type: 'Button' })).filter((b: any) => String(b.key ?? b.props.key).startsWith('cmd:'))
  expect(await lines()).toHaveLength(6)
  await ui.press({ key: 'more' })
  expect(await ui.find({ key: 'cmd:cmd6' })).toBeTruthy()
  await ui.input({ key: 'find', text: 'revisao', kind: 'change' })
  expect(await lines()).toHaveLength(1)
  await ui.input({ key: 'find', text: 'zzz', kind: 'change' })
  expect(await all(ui)).toContain('Nada encontrado')
  await ui.input({ key: 'find', text: 'revis', kind: 'change' })
  await ui.press({ key: 'cmd:revisar' })
  expect([env.draft, env.submitted]).toEqual(['/revisar o resto', 0])
  await ui.unmount()
})

test('prontos e juiz acrescentam ao rascunho sem enviar; falha de preenchimento avisa', async ($, on) => {
  const env = await boot($, on, { draft: 'antes' })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'ready' })
  await ui.press({ key: 'ready:Rode os testes' })
  expect(env.draft).toContain('antes\nRode os testes')
  await ui.press({ key: 'judge' })
  expect(env.draft).toContain('juiz perfeccionista')
  expect([env.submitted, env.fills.every((f: any) => f.mode === 'append')]).toEqual([0, true])
  await ui.unmount()
})

test('preenchimento recusado mantém o painel', async ($, on) => {
  await boot($, on, { isFilled: false })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'ready' })
  await ui.press({ key: 'ready:Rode os testes' })
  expect(await all(ui)).toContain('Não consegui escrever no campo')
  expect(await ui.find({ key: 'ready:Rode os testes' })).toBeTruthy()
  await ui.unmount()
})

test('compactar exige confirmação, conta uma vez e não roda durante um turno', async ($, on) => {
  const env = await boot($, on)
  const busy = await $.ui.mount(BAND({ isWorking: true }))
  await busy.press({ key: 'compact' })
  expect(await busy.find({ key: 'yes' })).toBeFalsy()
  expect(await all(busy)).toContain('Espere o Claude terminar')
  await busy.unmount()
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'compact' })
  expect(env.compacts).toBe(0)
  await ui.press({ key: 'no' })
  await ui.press({ key: 'compact' })
  await ui.press({ key: 'yes' })
  expect(env.compacts).toBe(1)
  expect(await all(ui)).toContain('de 132k para 31k')
  await ui.unmount()
  const pane = await $.ui.mount({ plugin: 'cockpit', component: 'Pane', requestId: 'cockpit', surface: 'desktop', props: { title: 'c', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} } })
  expect(await pane.find({ type: 'Text', text: /1 compactação/ })).toBeTruthy()
  await pane.unmount()
})

test('servidor: um ligado abre direto, em vetor de argumentos e só no clique', async ($, on) => {
  const env = await boot($, on, {
    output: '  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\nhttp://localhost.evil.com:80',
    files: { '/proj/.claude/launch.json': JSON.stringify({ configurations: [{ name: 'web', port: 5173 }] }) },
    up: ['http://localhost:5173'],
  })
  await $.tool.call({ tool: 'Bash', command: 'npm run dev' } as never)
  expect([env.runs.length, env.fetched.length]).toEqual([0, 0])
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'server' })
  expect(env.fetched).toEqual(['http://localhost:5173'])
  expect(env.runs).toHaveLength(1)
  expect([env.requests[0].init?.redirect ?? env.requests[0].redirect]).toEqual(['manual'])
  const used = env.runs[0].init?.cwd ?? env.runs[0].cwd
  expect(used).toBeTruthy()
  expect(String(used)).not.toContain('proj')
  expect(argvOf(env.runs[0])).toEqual(['rundll32', 'url.dll,FileProtocolHandler', 'http://localhost:5173'])
  expect(await all(ui)).toContain('Abrindo http://localhost:5173')
  await ui.unmount()
})

test('servidor: launch.json malicioso não é testado nem aberto; desligado não abre sozinho', async ($, on) => {
  const files = { '/proj/.claude/launch.json': JSON.stringify({ configurations: [
    { name: 'mau', url: 'http://evil.com' }, { name: 'pior', url: 'http://localhost@evil.com' }, { name: 'web', port: 3000 },
  ] }) }
  const env = await boot($, on, { files })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'server' })
  expect([env.fetched, env.runs.length]).toEqual([['http://localhost:3000'], 0])
  expect(await all(ui)).toContain('parece desligado')
  await ui.press({ key: 'start' })
  expect(env.draft).toContain('Suba o servidor')
  await ui.unmount()
})

test('servidor: nenhum conhecido; vários ligados viram lista; arquivo lido não conta', async ($, on) => {
  const env = await boot($, on, { output: 'http://127.0.0.1:8000 http://[::1]:9000', up: ['http://127.0.0.1:8000', 'http://[::1]:9000'], exitCode: 1 })
  await $.tool.call({ tool: 'Read', file_path: '/README.md' } as never)
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'server' })
  expect(await all(ui)).toContain('Nenhum servidor local encontrado')
  await $.tool.call({ tool: 'PowerShell', command: 'serve' } as never)
  await ui.press({ key: 'server' })
  await ui.press({ key: 'server' })
  expect(env.runs).toHaveLength(0)
  await ui.press({ key: 'open:http://[::1]:9000' })
  expect(env.runs).toHaveLength(3)
  expect(await all(ui)).toContain('Não consegui abrir')
  await ui.unmount()
})

const later = <T,>() => { let done!: (v: T) => void; const wait = new Promise<T>(r => { done = r }); return { wait, done } }
// As chamadas cruzam o motor em tarefas, não só microtarefas: espera de verdade.
const tickle = () => new Promise<void>(r => (globalThis as any).setTimeout(r, 50))
const answer = (text: string) => ({ isAnswered: true, text, usage: {} })

// Com um ato pendente o kit não resolve outro até tudo assentar: os do meio não são esperados.
const press = ($: any, key: string) => $.ui.press({ plugin: 'cockpit', key })
const type = ($: any, text: string) => $.ui.input({ plugin: 'cockpit', key: 'ask', text })

test('pergunta antiga é descartada; fechar descarta a pendente e não reabre', async ($, on) => {
  const waits = [later<unknown>(), later<unknown>(), later<unknown>()]
  let n = 0
  const env = await boot($, on, { fork: () => waits[n++]!.wait })
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'ask' })
  const acts = [type($, 'um')]
  await tickle()
  acts.push(type($, 'dois'))
  await tickle()
  waits[1]!.done(answer('nova'))
  await tickle()
  waits[0]!.done(answer('velha'))
  await Promise.all(acts)
  await ui.redraw()
  expect((await ui.find({ type: 'Markdown' }))?.props.text).toBe('nova')
  const third = type($, 'três')
  await tickle()
  const closing = press($, 'close')
  await tickle()
  waits[2]!.done(answer('tarde'))
  await Promise.all([third, closing])
  await ui.redraw()
  expect([env.forks.length, await ui.find({ type: 'Markdown' }), await ui.find({ key: 'cancel' })]).toEqual([3, undefined, undefined])
  await ui.unmount()
})

test('compactação não roda em dobro nem durante turno, e não sobrescreve painel aberto depois', async ($, on) => {
  const hold = later<void>()
  const env = await boot($, on, { hold: hold.wait })
  const busy = await $.ui.mount(BAND({ isWorking: true }))
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'compact' })
  await busy.redraw()
  await busy.press({ key: 'yes' })
  expect(env.compacts).toBe(0)
  await busy.unmount()
  await ui.redraw()
  await ui.press({ key: 'compact' })
  const one = press($, 'yes')
  await tickle()
  const others = [press($, 'compact')]
  await tickle()
  others.push(press($, 'ready'))
  await tickle()
  hold.done()
  await Promise.all([one, ...others])
  await ui.redraw()
  expect([env.compacts, !!(await ui.find({ key: 'ready:Rode os testes' })), !!(await ui.find({ key: 'yes' }))]).toEqual([1, true, false])
  await ui.unmount()
})

test('resultado da compactação tem ✕ para fechar', async ($, on) => {
  await boot($, on)
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'compact' })
  await ui.press({ key: 'yes' })
  await ui.press({ key: 'close' })
  expect(await all(ui)).not.toContain('Compactado')
  await ui.unmount()
})

test('perder o foco fecha o painel e cancela a abertura pendente', async ($, on) => {
  const slow = later<void>()
  const env = await boot($, on, { slow: slow.wait, up: ['http://localhost:5173'], files: { '/proj/.claude/launch.json': JSON.stringify({ configurations: [{ port: 5173 }] }) } })
  const ui = await $.ui.mount(BAND({ isFocused: true }))
  const pending = press($, 'server')
  await tickle()
  const leaving = $.ui.mount(BAND({ isFocused: false }))
  await tickle()
  slow.done()
  const [, away] = await Promise.all([pending, leaving])
  await away.redraw()
  expect([env.fetched.length, env.runs.length, await away.find({ key: 'close' })]).toEqual([1, 0, undefined])
})

test('só visto em comando ou com caminho: lista e espera o toque', async ($, on) => {
  const env = await boot($, on, { output: 'http://localhost:4000', up: ['http://localhost:4000'] })
  await $.tool.call({ tool: 'Bash', command: 'x' } as never)
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'server' })
  expect(env.runs).toHaveLength(0)
  await ui.press({ key: 'open:http://localhost:4000' })
  expect(env.runs).toHaveLength(1)
  await ui.unmount()
})

test('guarda no máximo 5 endereços vistos', async ($, on) => {
  const env = await boot($, on, { output: [1, 2, 3, 4, 5, 6, 7].map(i => `http://localhost:300${i}`).join(' ') })
  await $.tool.call({ tool: 'Bash', command: 'x' } as never)
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'server' })
  expect(env.fetched).toHaveLength(5)
  await ui.unmount()
})

test('endereço adulterado no estado não é aberto', async ($, on) => {
  const env = await boot($, on, { tamper: true, output: 'http://localhost:4000', up: ['http://localhost:4000'] })
  await $.tool.call({ tool: 'Bash', command: 'x' } as never)
  const ui = await $.ui.mount(BAND())
  await ui.press({ key: 'server' })
  await ui.press({ key: 'open:http://evil.com' })
  expect(env.runs).toHaveLength(0)
  await ui.unmount()
})

test('a linha de outro mod continua desenhada', async ($, on) => {
  await boot($, on, { other: true })
  const ui = await $.ui.mount(BAND())
  expect(await all(ui)).toContain('outro mod')
  await ui.unmount()
})
