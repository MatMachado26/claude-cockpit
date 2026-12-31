// Mascote do Cockpit: a figura em blocos da CLI ( ▐▛███▜▌ / ▝▜█████▛▘ / ▘▘ ▝▝ ).
// Funções puras: a mesma entrada devolve a mesma string, então o SMIL não reinicia a cada redesenho.
// Corpo e tamanho são iguais em todos os estados; mudam a animação e um adereço pequeno.

export type MascotState = 'idle' | 'thinking' | 'working' | 'searching' | 'coding' | 'error' | 'done' | 'waiting'

const LABEL: Record<MascotState, string> = {
  idle: 'Livre, esperando seu pedido',
  thinking: 'Pensando',
  working: 'Trabalhando',
  searching: 'Procurando',
  coding: 'Escrevendo código',
  error: 'Algo deu errado',
  done: 'Tarefa concluída',
  waiting: 'Aguardando subagentes e segundo plano',
}

const SKIN = '#d97757'
const SHADE = '#b35c43'
const DARK = '#2b2a33'
const LIGHT = '#e8e6e3'
const GRAY = '#8b8794'
const HEIGHT = 68
const TOP = 24 // topo da cabeça
const BODY_W = 64
const SIDE = 24 // folga para o adereço de cada lado
const MAX_ROAM = 72
const STEP_S = 0.2
const LOOP = ' repeatCount="indefinite"'

const rect = (x: number, y: number, w: number, h: number, fill: string, inner = '', attrs = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${attrs}${inner ? `>${inner}</rect>` : '/>'}`
const g = (inner: string, attrs = '') => `<g${attrs}>${inner}</g>`
const anim = (attr: string, values: string, dur: number, extra = LOOP) =>
  `<animate attributeName="${attr}" values="${values}" dur="${dur}s"${extra}/>`
const steps = (attr: string, values: string, dur: number, extra = LOOP) =>
  anim(attr, values, dur, ` calcMode="discrete"${extra}`)
const move = (values: string, dur: number, extra = LOOP) =>
  `<animateTransform attributeName="transform" type="translate" values="${values}" dur="${dur}s"${extra}/>`
const fadeIn = anim('opacity', '0;1', 0.3, '')
const checkIn = anim('opacity', '0;0;1', 1.2, '')
const mirror = (inner: string) => g(inner, ` transform="matrix(-1 0 0 1 ${BODY_W} 0)"`)

// Partes do corpo. y = 0 no topo da cabeça; o chão fica em y = 40.
/** Pernas em dois pares: o par levantado sobe por trás do corpo. */
const legs = (a = '', b = '') => [[8, 36], [16, 44]].map((xs, i) => g(xs.map(x => rect(x, 28, 4, 12, SKIN)).join('') + (i ? b : a))).join('')
const arms = (left = '', right = '') => rect(0, 16, 8, 8, SKIN, left) + rect(56, 16, 8, 8, SKIN, right)
const trunk = rect(8, 0, 48, 32, SKIN)
const openEyes = rect(16, 8, 4, 8, DARK) + rect(36, 8, 4, 8, DARK)
/** Pálpebras: piscada simples e, de vez em quando, dupla. */
const blink = g(rect(16, 8, 4, 6, SKIN) + rect(36, 8, 4, 6, SKIN)
  + steps('opacity', '0;1;0;1;0;1;0', 7, ` keyTimes="0;0.4;0.42;0.86;0.88;0.9;0.92"${LOOP}`), ' opacity="0"')
const eyes = (look = '') => g(openEyes + blink + look)
const happyEyes = [14, 34].map(x => rect(x, 12, 2, 4, DARK) + rect(x + 2, 10, 4, 2, DARK) + rect(x + 6, 12, 2, 4, DARK)).join('')
const crossEyes = [14, 34].map(x => [[0, 8], [6, 8], [2, 10], [4, 10], [2, 12], [4, 12], [0, 14], [6, 14]]
  .map(([dx, y]) => rect(x + dx!, y!, 2, 2, DARK)).join('')).join('')
const shadow = (x: number, inner = '') => rect(x + 6, TOP + 39, BODY_W - 12, 3, '#000', inner, ' opacity="0.3"')
const breathe = (dur: number, extra = LOOP) => move('0 0;0 2;0 0', dur, ` calcMode="discrete"${extra}`)

/** Parado no lugar: o corpo já montado dentro do palco. */
const place = (x: number, inner: string) => g(inner, ` transform="translate(${x} ${TOP})"`)

// ---- Passeio (working e searching) ----

type Face = -1 | 0 | 1
type Segment = { dur: number; from: number; to: number; face: Face; isActing?: boolean }

/** Centro → direita → (age) → vira → esquerda → (age) → vira → centro. */
const route = (roam: number, speed: number, act: number): Segment[] => {
  const walk = (from: number, to: number, face: Face): Segment => ({ dur: Math.max(0.8, Math.abs(to - from) / speed), from, to, face })
  const stop = (at: number, face: Face, dur: number, isActing = false): Segment => ({ dur, from: at, to: at, face, isActing })
  return [
    walk(0, roam, 1), stop(roam, 1, act, true), stop(roam, 0, 0.4),
    walk(roam, -roam, -1), stop(-roam, -1, act, true), stop(-roam, 0, 0.4),
    walk(-roam, 0, 1), stop(0, 0, 1.2),
  ]
}

const timeline = (segments: Segment[]) => {
  const total = segments.reduce((sum, s) => sum + s.dur, 0)
  const starts = segments.map((_, i) => segments.slice(0, i).reduce((sum, s) => sum + s.dur, 0))
  const at = (t: number) => String(Number((t / total).toFixed(3)))
  /** Canal em degraus: só grava um quadro quando o valor muda. */
  const channel = (attr: string, frames: [number, string][], isTransform = false) => {
    const changes = frames.filter((f, i) => i === 0 || f[1] !== frames[i - 1]![1])
    const tag = isTransform ? 'animateTransform' : 'animate'
    return `<${tag} attributeName="${attr}"${isTransform ? ' type="translate"' : ''} calcMode="discrete" values="${changes.map(f => f[1]).join(';')}" keyTimes="${changes.map(f => at(f[0])).join(';')}" dur="${Number(total.toFixed(2))}s"${LOOP}/>`
  }
  const per = (value: (s: Segment) => string): [number, string][] => segments.map((s, i) => [starts[i]!, value(s)])
  const path = move(
    [...segments.map(s => `${s.from} 0`), `${segments.at(-1)!.to} 0`].join(';'), Number(total.toFixed(2)),
    ` keyTimes="${[...starts.map(at), '1'].join(';')}"${LOOP}`)
  return { per, channel, path }
}

const WALK = { working: { speed: 34, act: 1.8 }, searching: { speed: 24, act: 2.4 } }
const layout = (rawWidth: number) => {
  const width = Math.max(BODY_W + SIDE * 2, Math.round(rawWidth) || 0)
  const home = Math.round((width - BODY_W) / 2)
  return { width, home, roam: Math.min(MAX_ROAM, Math.max(0, home - SIDE)) }
}

export type WalkPos = { dx: number; face: -1 | 0 | 1 }

/** Onde o passeio está (desvio do centro e direção) depois de `seconds` de cena; null fora dos estados que andam. */
export const walkAt = (state: MascotState, width: number, seconds: number): WalkPos | null => {
  if (state !== 'working' && state !== 'searching') return null
  const segments = route(layout(width).roam, WALK[state].speed, WALK[state].act)
  const total = segments.reduce((sum, s) => sum + s.dur, 0)
  let t = Math.max(0, seconds) % total
  for (const s of segments) {
    if (t < s.dur) return { dx: Math.round(s.from + (s.to - s.from) * (t / s.dur)), face: s.face }
    t -= s.dur
  }
  return { dx: 0, face: 0 }
}

/** Em repouso nada é infinito: toca duas vezes e fica parado. */
const settle = (scene: string) => scene.split('repeatCount="indefinite"').join('repeatCount="2"')

/** Adereço na mão da frente: uma cópia para cada lado, a da esquerda espelhada. */
const walker = (roam: number, home: number, speed: number, act: number, tool: (isActing: string) => string) => {
  const t = timeline(route(roam, speed, act))
  const when = (test: (s: Segment) => boolean) => t.channel('opacity', t.per(s => (test(s) ? '1' : '0')))
  // Dois jogos de pernas: as que andam (ciclo curto) e as paradas; o roteiro escolhe qual aparece.
  const isWalking = (s: Segment) => s.from !== s.to
  const stride = (values: string) => move(values, STEP_S * 2, ` calcMode="discrete"${LOOP}`)
  // Vista de três quartos: a lateral de trás escurece e os olhos vão para a frente.
  const side = (x: number, face: Face) => g(rect(x, 0, 6, 32, SHADE) + when(s => s.face === face), ' opacity="0"')
  const look = t.channel('transform', t.per(s => `${s.face * 4} 0`), true)
  // Um só adereço, espelhado quando ele vira.
  const flip = t.channel('transform', t.per(s => (s.face < 0 ? '-1 1' : '1 1')), true).replace('type="translate"', 'type="scale"')
  const held = g(g(flip + g(tool(when(s => !!s.isActing)), ` transform="translate(${-BODY_W / 2} 0)"`)), ` transform="translate(${BODY_W / 2} 0)"`)
  const body = g(legs(stride('0 -4;0 0'), stride('0 0;0 -4')) + when(isWalking), ' opacity="0"') + g(legs() + when(s => !isWalking(s)))
    + trunk + arms() + side(8, 1) + side(50, -1) + eyes(look) + held
  return place(home, g(rect(6, 39, BODY_W - 12, 3, '#000', '', ' opacity="0.3"') + body + t.path))
}

/** Martelinho; ao parar, bate e solta faíscas. */
const hammer = (acting: string) => {
  const shaft = rect(64, 10, 3, 14, '#a9784f') + rect(60, 6, 12, 7, GRAY) + rect(60, 6, 12, 2, LIGHT)
  const hit = `<animateTransform attributeName="transform" type="rotate" values="0 64 22;-20 64 22;45 64 22;0 64 22" dur="0.6s"${LOOP}/>`
  const sparks = [[76, 20], [80, 26], [75, 31]].map(([x, y], i) => rect(x!, y!, 3, 3, '#fdba74', steps('opacity', '0;0;1;0', 0.6, ` begin="${i * 0.04}s"${LOOP}`))).join('')
  return g(shaft + hit) + g(g(sparks) + acting, ' opacity="0"')
}

/** Lupa; ao parar, o reflexo percorre a lente. */
const lens = (acting: string) =>
  g(rect(66, 6, 10, 2, '#22d3ee') + rect(64, 8, 2, 10, '#22d3ee') + rect(76, 8, 2, 10, '#22d3ee') + rect(66, 18, 10, 2, '#22d3ee')
    + rect(66, 8, 10, 10, '#1b3a44') + rect(67, 9, 3, 3, LIGHT) + rect(63, 19, 4, 4, GRAY) + move('0 0;0 -2;0 0', 1.2))
  + g(rect(72, 13, 3, 3, LIGHT, steps('x', '68;72;68;72', 1.2)) + acting, ' opacity="0"')

// ---- Cenas paradas ----

const SCENE: Record<Exclude<MascotState, 'working' | 'searching'>, (x: number) => string> = {
  idle: x => {
    const look = `<animateTransform attributeName="transform" type="translate" calcMode="discrete" values="0 0;-4 0;0 0;4 0;0 0" keyTimes="0;0.5;0.62;0.68;0.8" dur="11s"${LOOP}/>`
    const wave = steps('y', '16;12;16;12;16', 11, ` keyTimes="0;0.9;0.92;0.94;0.96"${LOOP}`)
    return settle(shadow(x) + place(x, legs() + g(trunk + arms('', wave) + eyes(look) + breathe(3.2))))
  },
  thinking: x => {
    const chin = steps('y', '16;12', 2.4)
    const look = move('4 -2;4 -2;-4 -2;-4 -2;4 -2', 4.8, ` calcMode="discrete"${LOOP}`)
    const dots = [[60, -8, 4], [66, -15, 6], [74, -23, 8]].map(([dx, dy, s], i) =>
      rect(dx!, dy!, s!, s!, LIGHT, steps('opacity', ['1;0;1;1;1', '1;0;0;1;1', '1;0;0;0;1'][i]!, 2))).join('')
    return shadow(x) + place(x, legs() + g(trunk + arms('', chin) + eyes(look) + breathe(2.4)) + g(dots + fadeIn))
  },
  coding: x => {
    // Sentado: o corpo desce sobre as pernas dobradas e o notebook fica na frente, abaixo dos olhos.
    const type = (values: string) => move(values, 0.4, ` calcMode="discrete"${LOOP}`)
    const hands = g(rect(2, 26, 10, 6, SKIN) + type('0 0;0 2')) + g(rect(52, 26, 10, 6, SKIN) + type('0 2;0 0'))
    const code = [['#86efac', 14, '0;4;10;14;14;14;14;14'], ['#f472b6', 18, '0;0;0;0;6;12;18;18'], ['#22d3ee', 10, '0;0;0;0;0;0;4;10']]
      .map(([c, w, values], i) => rect(20 + (i % 2) * 4, 26 + i * 3, Number(w), 2, String(c), steps('width', String(values), 3.2))).join('')
    const laptop = rect(14, 22, 36, 16, GRAY) + rect(16, 24, 32, 12, '#14131a', anim('fill', '#14131a;#1d2b3a;#14131a', 1.6))
      + code + rect(8, 37, 48, 3, LIGHT) + rect(26, 37, 12, 1, GRAY)
    const feet = [4, 54].map(dx => rect(dx, 36, 6, 4, SKIN)).join('')
    return shadow(x) + place(x, feet + g(trunk + eyes(move('0 2;-2 2;0 2;2 2;0 2', 3.2, ` calcMode="discrete"${LOOP}`)), ' transform="translate(0 4)"') + g(laptop + hands + fadeIn))
  },
  waiting: x => {
    // Três ajudantes pulando em fila: são os subagentes trabalhando.
    const helpers = [0, 1, 2].map(i => g(g(rect(0, 0, 10, 7, SKIN) + rect(2, 2, 2, 2, DARK) + rect(6, 2, 2, 2, DARK) + rect(1, 7, 2, 2, SKIN) + rect(7, 7, 2, 2, SKIN)
      + move('0 0;0 -7;0 0;0 0', 1.2, ` begin="${i * 0.2}s"${LOOP}`)), ` transform="translate(${70 + i * 13} 31)"`)).join('')
    const tap = move('0 0;0 -3;0 0;0 -3;0 0;0 0', 2.4, ` calcMode="discrete"${LOOP}`)
    const look = move('4 0;4 0;0 0;4 0', 3.6, ` calcMode="discrete"${LOOP}`)
    // Com pouca largura os ajudantes encolhem junto do mascote.
    const at = Math.max(0, x - 18)
    return shadow(at) + place(at, legs('', tap) + g(trunk + arms() + eyes(look) + breathe(2.4)) + g(helpers + fadeIn))
  },
  error: x => {
    const shake = move('0 0;-4 0;4 0;-3 0;3 0;0 0', 0.45, ' repeatCount="3"')
    const slump = move('0 0;0 4', 0.6, ' begin="1.35s" fill="freeze"')
    const bang = g(rect(66, -18, 6, 12, '#e5534b') + rect(66, -3, 6, 5, '#e5534b') + anim('opacity', '1;0.2;1', 0.5, ' repeatCount="5"'))
    const drop = g(rect(4, 2, 4, 6, '#60c8f0') + rect(5, 0, 2, 2, '#60c8f0') + move('0 0;0 10;0 10', 1.8)
      + anim('opacity', '1;0;0', 1.8), '')
    return shadow(x) + place(x, g(legs() + g(g(trunk + arms(anim('y', '16;20', 0.6, ' begin="1.35s" fill="freeze"'), anim('y', '16;20', 0.6, ' begin="1.35s" fill="freeze"')) + crossEyes + slump)) + bang + drop + shake))
  },
  done: x => {
    const jump = move('0 0;0 2;0 -12;0 -15;0 -12;0 0;0 2;0 0', 0.9, ' repeatCount="3"')
    const up = anim('y', '16;6;6;16', 2.7, ' keyTimes="0;0.08;0.9;1"')
    const tuck = move('0 0;0 0;0 -3;0 -4;0 -3;0 0;0 0;0 0', 0.9, ' repeatCount="3"')
    const confetti = [[-14, '#fdba74'], [-4, '#86efac'], [10, '#f472b6'], [50, '#22d3ee'], [64, '#8b5cf6'], [74, '#fdba74']].map(([dx, c], i) =>
      g(rect(Number(dx), -22, 4, 4, String(c)) + move(`0 0;${i < 3 ? -4 : 4} ${40 + (i % 3) * 8}`, 1.6, ` begin="${0.3 + (i % 3) * 0.35}s"`)
        + anim('opacity', '1;1;0', 1.6, ` begin="${0.3 + (i % 3) * 0.35}s"`), ' opacity="0"')).join('')
    const check = g([[66, -8], [69, -5], [72, -8], [75, -11], [78, -14]].map(([dx, dy]) => rect(dx!, dy!, 4, 4, '#4ade80')).join('') + checkIn)
    const squeeze = anim('width', '52;40;52', 0.9, ' repeatCount="3"') + anim('x', `${x + 6};${x + 12};${x + 6}`, 0.9, ' repeatCount="3"')
    return settle(shadow(x, squeeze)
      + place(x, g(g(legs() + tuck) + g(trunk + arms(up, up) + happyEyes + breathe(3.2, ` begin="2.7s"${LOOP}`)) + jump) + confetti + check))
  },
}

// ---- Transição entre estados ----

const T = 0.4
const isWalker = (s: MascotState) => s === 'working' || s === 'searching'
/** Onde o mascote fica ao começar cada estado. */
const startX = (s: MascotState, home: number) => (s === 'waiting' ? Math.max(0, home - 18) : home)

/** Adereço parado de cada estado, com o centro em torno do qual ele encolhe ou cresce. */
const PROP: Record<MascotState, [number, number, string]> = {
  idle: [0, 0, ''],
  thinking: [70, -12, rect(60, -8, 4, 4, LIGHT) + rect(66, -15, 6, 6, LIGHT) + rect(74, -23, 8, 8, LIGHT)],
  working: [65, 16, rect(64, 10, 3, 14, '#a9784f') + rect(60, 6, 12, 7, GRAY) + rect(60, 6, 12, 2, LIGHT)],
  searching: [71, 13, rect(64, 6, 14, 14, '#22d3ee') + rect(66, 8, 10, 10, '#1b3a44') + rect(63, 19, 4, 4, GRAY)],
  coding: [32, 38, rect(14, 22, 36, 16, GRAY) + rect(16, 24, 32, 12, '#14131a') + rect(8, 37, 48, 3, LIGHT)],
  error: [69, -8, rect(66, -18, 6, 12, '#e5534b') + rect(66, -3, 6, 5, '#e5534b')],
  done: [74, -10, [[66, -8], [69, -5], [72, -8], [75, -11], [78, -14]].map(([x, y]) => rect(x!, y!, 4, 4, '#4ade80')).join('')],
  waiting: [88, 36, [70, 83, 96].map(x => rect(x, 31, 10, 7, SKIN) + rect(x + 2, 33, 2, 2, DARK) + rect(x + 6, 33, 2, 2, DARK)).join('')],
}

const once = (attr: string, values: string) => steps(attr, values, T, ' fill="freeze"')
const slide = (values: string) => move(values, T, ' calcMode="discrete" fill="freeze"')
const scaled = (s: MascotState, values: string, keyTimes: string) => {
  const [x, y, shape] = PROP[s]
  if (!shape) return ''
  const grow = `<animateTransform attributeName="transform" type="scale" values="${values}" keyTimes="${keyTimes}" dur="${T}s" fill="freeze"/>`
  return g(g(grow + g(shape, ` transform="translate(${-x} ${-y})"`)), ` transform="translate(${x} ${y})"`)
}
const face = (s: MascotState) => (s === 'error' ? crossEyes : s === 'done' ? happyEyes : openEyes)

/** 0,4 s: o adereço antigo encolhe, o corpo se abaixa e volta (ou senta/levanta), o novo cresce. */
const transition = (from: MascotState, to: MascotState, home: number, pos: WalkPos | null) => {
  const end = startX(to, home)
  // Quem vinha passeando sai do ponto e da direção em que estava e caminha até o destino.
  const begin = isWalker(from) ? home + (pos?.dx ?? 0) : startX(from, home)
  const turn = isWalker(from) ? (pos?.face ?? 0) : 0
  const body = from === 'coding' ? '0 4;0 3;0 -2;0 0' : to === 'coding' ? '0 0;0 -2;0 2;0 4' : '0 0;0 4;0 -2;0 0'
  const legSet = begin === end ? legs() : legs(move('0 -4;0 0', 0.2, ' calcMode="discrete" repeatCount="2"'), move('0 0;0 -4', 0.2, ' calcMode="discrete" repeatCount="2"'))
  const feet = from === 'coding' || to === 'coding'
    ? g([4, 54].map(x => rect(x, 36, 6, 4, SKIN)).join('') + once('opacity', from === 'coding' ? '1;0;0;0' : '0;0;1;1'), ' opacity="0"') : ''
  const gaze = turn ? move(`${turn * 4} 0;0 0`, T, ' fill="freeze"') : ''
  const look = g(g(face(from) + once('opacity', '1;0'), ' opacity="0"') + g(face(to) + once('opacity', '0;1')) + gaze)
  const oldProp = scaled(from, '1;0;0', '0;0.5;1')
  const figure = g(legSet + feet + g(trunk + arms() + look + slide(body)))
    + (turn < 0 ? mirror(oldProp) : oldProp) + scaled(to, '0;0;1.15;1', '0;0.5;0.8;1')
  const path = begin === end ? '' : move(`${begin - end} 0;0 0`, T, ' fill="freeze"')
  return place(end, g(rect(6, 39, BODY_W - 12, 3, '#000', '', ' opacity="0.3"') + figure + path))
}

/** Adia todas as animações da cena para depois da transição. */
const delay = (scene: string) => scene.replace(/<(animate|animateTransform)\b([^>]*?)\/>/g, (_, tag: string, attrs: string) => {
  const found = / begin="([\d.]+)s"/.exec(attrs)
  const begin = Number(((found ? Number(found[1]) : 0) + T).toFixed(2))
  return `<${tag}${attrs.replace(/ begin="[\d.]+s"/, '')} begin="${begin}s"/>`
})
const during = (value: number) => `<set attributeName="opacity" to="${value}" begin="0s" dur="${T}s"/>`

export const mascotSvg = (o: { state: MascotState; width: number; from?: MascotState; fromPos?: WalkPos | null }): { source: string; height: number; label: string } => {
  const { width, home, roam } = layout(o.width)
  const scene = o.state === 'working' ? walker(roam, home, WALK.working.speed, WALK.working.act, hammer)
    : o.state === 'searching' ? walker(roam, home, WALK.searching.speed, WALK.searching.act, lens)
      : SCENE[o.state](home)
  // O adereço novo já entra na transição; a cena não repete o esmaecer.
  const body = !o.from || o.from === o.state ? scene
    : g(transition(o.from, o.state, home, o.fromPos ?? null) + during(1), ' opacity="0"') + g(during(0) + delay(scene.split(fadeIn).join('').replace(checkIn, '')))
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" shape-rendering="crispEdges">${body}</svg>`
  return { source, height: HEIGHT, label: LABEL[o.state] }
}

// ---- Terminal ----

const HEAD = ' ▐▛███▜▌ '
const HEAD_RIGHT = ' ▐▛███▛▌ '
const HEAD_LEFT = ' ▐▜███▜▌ '
const HEAD_SHUT = ' ▐█████▌ '
const HEAD_HAPPY = ' ▐▀███▀▌ '
const HEAD_HURT = ' ▐▄███▄▌ '
const BODY = '▝▜█████▛▘'
const FEET = '  ▘▘ ▝▝  '
const STRIDE = ['  ▘▝ ▘▝  ', '  ▝▘ ▝▘  ']
const ROOM = 4 // colunas livres para o passeio
const TEXT_W = 10 + ROOM + 4

const wrap = (n: number, size: number) => ((Math.trunc(n) % size) + size) % size

/** Sempre 4 linhas de 18 colunas; `frame` avança a animação. */
export const mascotText = (state: MascotState, frame: number): string[] => {
  const f = wrap(frame, 240)
  const isBlink = f % 14 === 13
  let x = ROOM / 2
  let head = isBlink ? HEAD_SHUT : HEAD
  let feet = FEET
  let prop = ''
  let above = ''
  let isUp = false
  if (state === 'working' || state === 'searching') {
    // Vai e volta: 2 → 4 → 0 → 2, parando nas pontas para agir.
    const PATH = [2, 3, 4, 4, 4, 4, 4, 3, 2, 1, 0, 0, 0, 0, 0, 1]
    const i = wrap(f, PATH.length)
    const isWalking = PATH[i] !== PATH[wrap(i + 1, PATH.length)]
    x = PATH[i]!
    const isLeft = i >= 6 && i < 14
    head = isBlink ? HEAD_SHUT : isLeft ? HEAD_LEFT : HEAD_RIGHT
    feet = isWalking ? STRIDE[f % 2]! : FEET
    prop = state === 'searching' ? (f % 2 ? 'o-' : 'O-') : isWalking || f % 2 ? '-╗' : '-╝'
  } else if (state === 'coding') {
    // Notebook ao lado, com o código surgindo; as mãos alternam no teclado.
    feet = f % 2 ? '  ▘▘ ▝▝  ▝▀▀▘' : '  ▘▘ ▝▝  ▘▀▀▝'
    prop = ['▐▘ ▌', '▐▀ ▌', '▐▀▘▌', '▐▀▀▌'][Math.floor(f / 2) % 4]!
  } else if (state === 'thinking') {
    above = '.'.repeat(1 + (Math.floor(f / 2) % 3))
  } else if (state === 'waiting') {
    head = isBlink ? HEAD_SHUT : HEAD_RIGHT
    feet = f % 4 === 0 ? '  ▘▘ ▝   ' : FEET
    prop = ['▖▗▗', '▘▗▗', '▗▘▗', '▗▗▘'][f % 4]!
  } else if (state === 'error') {
    head = HEAD_HURT
    x += f < 6 ? (f % 2 ? 1 : -1) : 0
    above = f < 6 && f % 2 ? '' : '!'
  } else if (state === 'done') {
    head = HEAD_HAPPY
    isUp = f < 8 && f % 2 === 1
    above = f < 8 ? (f % 2 ? '*  +' : '+  *') : '✓'
  }
  const pad = ' '.repeat(x)
  const figure = [head, BODY, feet].map((row, i) => pad + row + (i === 1 ? prop : ''))
  const top = ' '.repeat(x + 9) + above
  const lines = isUp ? [...figure, ''] : [top, ...figure]
  // No pulo a faísca vai para o lado da cabeça.
  if (isUp) lines[0] = lines[0]! + above
  return lines.map(line => line.padEnd(TEXT_W).slice(0, TEXT_W))
}
