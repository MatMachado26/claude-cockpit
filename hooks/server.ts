// Endereços do servidor de teste. Saída de comando e arquivo não são confiáveis:
// só passa o que o parser de URL confirmar como local, e nada vai para um shell.
import { safe } from './format'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const FOUND = /\bhttps?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d{2,5})?(\/[^\s"'<>)\]\\]*)?(?![\w.@:-])/g

/** A forma canônica (sem query nem hash) de um endereço local, ou null. */
export const localUrl = (raw: unknown): string | null => {
  if (typeof raw !== 'string' || raw.length > 300 || /[\x00-\x20\x7f-\x9f]/.test(raw)) return null
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const host = u.hostname === '0.0.0.0' ? 'localhost' : u.hostname
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !LOCAL_HOSTS.has(host) || u.username || u.password) return null
  return `${u.protocol}//${host}${u.port ? `:${u.port}` : ''}${u.pathname === '/' ? '' : u.pathname}`
}

export const urlsIn = (text: string): string[] =>
  // safe() tira ANSI e OSC: o Vite colore o endereço no meio ("localhost:\x1b[1m5173").
  [...safe(text).matchAll(FOUND)].map(m => localUrl(m[0].replace(/[.,;:!?]+$/, ''))).filter((u): u is string => u !== null)

/** Endereços declarados em um .claude/launch.json; inválido vira lista vazia. */
export const launchUrls = (json: string): { url: string; from: string }[] => {
  try {
    const list = (JSON.parse(json) as { configurations?: unknown }).configurations
    if (!Array.isArray(list)) return []
    return list.flatMap(item => {
      const c = (item ?? {}) as Record<string, unknown>
      const port = typeof c.port === 'number' && Number.isInteger(c.port) && c.port > 0 && c.port < 65536 ? c.port : null
      const url = localUrl(c.url) ?? (port === null ? null : localUrl(`http://localhost:${port}`))
      return url ? [{ url, from: safe(String(c.name ?? 'launch.json')).slice(0, 40) }] : []
    })
  } catch {
    return []
  }
}

/** Abridores do navegador, por sistema. Vetor de argumentos: nada é interpretado. */
export const openers = (url: string): string[][] => [
  ['rundll32', 'url.dll,FileProtocolHandler', url],
  ['open', url],
  ['xdg-open', url],
]
