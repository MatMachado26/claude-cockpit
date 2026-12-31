// Formatação pura, usada pelos hooks e pelo desenho do painel.

// Um caractere de controle num Text faz a engine recusar o painel inteiro.
export const safe = (s: string) =>
  s.replace(/\x1b(?:\[[0-?]*[ -\/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '')

export const prettyModel = (m: string): string => {
  const x = m.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '')
  const parts = x.split('-')
  const first = parts[0] ?? ''
  if (parts.length < 2) return x || '—'
  return `${first.charAt(0).toUpperCase()}${first.slice(1)} ${parts.slice(1).join('.')}`
}

export const fmtTokens = (n: number | null) =>
  n === null ? '—' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
export const fmtUsd = (n: number | null) => (n === null ? '—' : `$${n.toFixed(n < 1 ? 3 : 2)}`)
export const secondOf = (ms: number) => Math.floor(ms / 1000)
/** Duração entre dois instantes, em segundos inteiros do relógio. */
export const fmtDur = (since: number, until: number) => {
  const s = Math.max(0, secondOf(until) - secondOf(since))
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}
/** Duração em minutos, para o que não precisa de segundos. */
export const fmtMinutes = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}
/** Tempo até renovar: 25m, 3h10m, 4d2h; vazio quando desconhecido. */
export const fmtResetIn = (resetsAt: number | null, now: number) => {
  if (resetsAt === null || resetsAt <= now) return ''
  const m = Math.max(1, Math.floor((resetsAt - now) / 60_000))
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  if (d > 0) return `${d}d${h}h`
  return h > 0 ? `${h}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
}
