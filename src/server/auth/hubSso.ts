/**
 * Entrada pelo HUBBI (bi.sebratel.net.br) — 17/12/2026.
 *
 * O HUBBI abre este dashboard (num iframe, ou numa aba nova) com
 * `?sso_token=<jwt>`. O JWT é HS256, assinado com o segredo que aqui se chama
 * `HUB_SSO_SECRET` (`HUBBI_SSO_SECRET` lá), e traz
 * `{ sub, email, name, appId, aud, iss: 'hubbi', jti, iat, exp }`, com 5 min de
 * validade. Mesmo formato do Hub Apps, que já roda em 13 sistemas.
 *
 * O token é conferido UMA vez, na rota `POST /api/auth/hub` (runtime Node, onde
 * o uso único em memória tem um processo só), e trocado por uma SESSÃO PRÓPRIA
 * de 8 h, assinada com uma chave DERIVADA do segredo e marcada `via: 'hub'`.
 * Chave derivada e formato diferente impedem a troca nos dois sentidos: o token
 * do HUBBI não serve de sessão, e a sessão não serve de token do HUBBI.
 *
 * Papel e telas NÃO vêm do token: continuam saindo de `data/acesso.json` pelo
 * e-mail (`resolverAcesso`), exatamente como no login com Google.
 *
 * ⚠️ ESTE MÓDULO RODA NOS DOIS RUNTIMES. O middleware (Edge) confere a sessão a
 * cada request; a rota de troca (Node) confere o token. Por isso só Web Crypto,
 * `btoa`/`atob` e `TextEncoder` — nada de `node:crypto` nem `Buffer`, que não
 * existem no Edge. Mesmo motivo do `firebaseToken.ts`.
 *
 * ⚠️ NADA AQUI LÊ O AMBIENTE NA IMPORTAÇÃO. `lerConfigHub()` é chamada a cada
 * request: variável lida no corpo do módulo congela no `next build`, quando as
 * variáveis da stack não existem.
 */

/** Prefixo da sessão do HUBBI no cookie — o ID token do Firebase nunca começa assim. */
export const PREFIXO_SESSAO_HUB = 'mnh1'
export const SESSAO_HUB_TTL_S = 8 * 60 * 60

const HUB_URL_PADRAO = 'https://bi.sebratel.net.br'

/**
 * Quem pode enquadrar o dashboard: o próprio site, o HUBBI de produção e o de
 * staging (3011). Qualquer outro site que tente pôr o dashboard num iframe
 * recebe a recusa do navegador.
 */
const QUADROS_FIXOS = ["'self'", 'https://bi.sebratel.net.br', 'http://186.219.134.246:3011']

export type ConfigHub = {
  segredo: string
  /** Ids de cartão do HUBBI aceitos. Um painel pode ter vários cartões. */
  appIds: string[]
  /** Segredo E pelo menos um id: a entrada pelo HUBBI existe. */
  ligado: boolean
  /** `HUB_ONLY=true` com a entrada ligada: SÓ se entra pelo HUBBI. */
  hubOnly: boolean
  /** `HUB_ONLY=true` pedido sem segredo/id — ignorado (vale avisar no log). */
  hubOnlyIgnorado: boolean
  hubUrl: string
  dominio: string
}

function urlSegura(bruto: string | undefined): string {
  const v = (bruto ?? '').trim()
  if (!v) return HUB_URL_PADRAO
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : HUB_URL_PADRAO
  } catch {
    return HUB_URL_PADRAO
  }
}

/**
 * Lida a cada chamada, nunca guardada: ver o aviso do cabeçalho.
 *
 * `HUB_APP_ID` aceita LISTA separada por vírgula (com ou sem espaço) — o HUBBI
 * pode ter um cartão por tela do dashboard.
 */
export function lerConfigHub(): ConfigHub {
  const segredo = (process.env.HUB_SSO_SECRET ?? '').trim()
  const appIds = (process.env.HUB_APP_ID ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const ligado = segredo.length > 0 && appIds.length > 0
  const pediuHubOnly = (process.env.HUB_ONLY ?? '').trim().toLowerCase() === 'true'
  return {
    segredo,
    appIds,
    ligado,
    hubOnly: ligado && pediuHubOnly,
    hubOnlyIgnorado: !ligado && pediuHubOnly,
    hubUrl: urlSegura(process.env.HUB_URL),
    dominio: (process.env.ALLOWED_DOMAIN || 'sebratel.com.br').trim().toLowerCase(),
  }
}

/** Valor do `Content-Security-Policy` com o `frame-ancestors` do HUBBI. */
export function politicaQuadros(cfg: ConfigHub): string {
  const fontes = [...QUADROS_FIXOS]
  try {
    const origem = new URL(cfg.hubUrl).origin
    if (!fontes.includes(origem)) fontes.push(origem)
  } catch {
    // hubUrl já vem saneada; nada a fazer
  }
  return `frame-ancestors ${fontes.join(' ')}`
}

// ---- base64url sem Buffer -------------------------------------------------

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let bin = ''
  for (const b of arr) bin += String.fromCharCode(b)
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

const b64urlTexto = (s: string) => b64url(new TextEncoder().encode(s))

function lerJson(parte: string): Record<string, unknown> | null {
  try {
    if (!/^[A-Za-z0-9_-]*$/.test(parte)) return null
    const b64 = parte.replaceAll('-', '+').replaceAll('_', '/')
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * Comparação em tempo constante de duas strings ASCII.
 *
 * A assinatura é comparada na forma CANÔNICA (a que nós mesmos geramos), e não
 * decodificada: base64url tem bits de sobra no último caractere, e duas grafias
 * diferentes decodificariam para os mesmos bytes — o que deixaria reusar um
 * token trocando só a última letra, porque o uso único olha o texto.
 */
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let dif = 0
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return dif === 0
}

async function hmac(chave: Uint8Array<ArrayBuffer>, texto: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey(
    'raw',
    chave,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(texto)))
}

const bytesDe = (s: string) => new TextEncoder().encode(s)

/** Chave da sessão: HMAC do segredo com um rótulo deste sistema. */
const chaveSessao = (segredo: string) =>
  hmac(bytesDe(segredo), 'manutencao-dashboard:sessao-hub:v1')

// ---- token do HUBBI --------------------------------------------------------

export class ErroHub extends Error {
  constructor(readonly motivo: string) {
    super(`token do HUBBI recusado: ${motivo}`)
    this.name = 'ErroHub'
  }
}

/**
 * Uso único: assinatura do token até o `exp`. Em memória basta — a stack tem um
 * contêiner só. Com réplicas, isto precisa ir para um armazenamento
 * compartilhado (Redis).
 */
const usados = new Map<string, number>()

function marcarUso(assinatura: string, exp: number, agora: number): boolean {
  for (const [k, e] of usados) if (e <= agora) usados.delete(k)
  if (usados.has(assinatura)) return false
  usados.set(assinatura, exp)
  return true
}

/** Só para os testes. */
export function __limparUsados(): void {
  usados.clear()
}

export type IdentidadeHub = { email: string; nome: string }

/**
 * Confere o token do HUBBI. Devolve `{ email, nome }` ou lança `ErroHub`.
 *
 * O algoritmo é FIXO: o `alg` do cabeçalho precisa ser exatamente HS256 e nunca
 * escolhe nada — `none`, RS256 ou qualquer outro valor é recusado antes de
 * olhar a assinatura.
 */
export async function conferirTokenHub(
  token: unknown,
  cfg: Pick<ConfigHub, 'segredo' | 'appIds' | 'dominio'>,
  agora = Math.floor(Date.now() / 1000)
): Promise<IdentidadeHub> {
  if (!cfg.segredo || !cfg.appIds.length) throw new ErroHub('entrada pelo HUBBI desligada')
  if (typeof token !== 'string' || token.length > 4096) throw new ErroHub('formato')
  const partes = token.split('.')
  if (partes.length !== 3) throw new ErroHub('formato')
  const [h, p, s] = partes as [string, string, string]

  const cab = lerJson(h)
  if (!cab || cab.alg !== 'HS256') throw new ErroHub('algoritmo')
  if (cab.typ !== undefined && cab.typ !== 'JWT') throw new ErroHub('tipo')

  const esperada = b64url(await hmac(bytesDe(cfg.segredo), `${h}.${p}`))
  if (!iguais(s, esperada)) throw new ErroHub('assinatura')

  // Só depois da assinatura conferida é que o conteúdo vale alguma coisa.
  const c = lerJson(p)
  if (!c) throw new ErroHub('payload')
  const exp = c.exp
  const iat = c.iat
  if (typeof exp !== 'number' || typeof iat !== 'number' || !Number.isFinite(exp) || !Number.isFinite(iat)) {
    throw new ErroHub('datas')
  }
  if (exp <= agora) throw new ErroHub('vencido')
  if (iat > agora + 60) throw new ErroHub('emitido no futuro')
  if (exp - iat > 600) throw new ErroHub('validade longa demais')
  if (c.iss !== undefined && c.iss !== 'hubbi') throw new ErroHub('emissor')
  if (!cfg.appIds.includes(String(c.appId ?? ''))) throw new ErroHub('app errado')

  const email = String(c.email ?? '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !email.endsWith(`@${cfg.dominio}`)) {
    throw new ErroHub('domínio')
  }

  // por último: um token recusado por outro motivo não queima o uso
  if (!marcarUso(s, exp, agora)) throw new ErroHub('reuso')

  const nome = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : email
  return { email, nome }
}

// ---- sessão própria --------------------------------------------------------

export type SessaoHub = {
  email: string
  nome: string
  via: 'hub'
  /** Início da sessão (s). Faz o papel do `auth_time` do Google em sessoesAbertas. */
  iat: number
  exp: number
}

export const ehSessaoHub = (token: unknown): token is string =>
  typeof token === 'string' && token.startsWith(`${PREFIXO_SESSAO_HUB}.`)

export async function emitirSessaoHub(
  id: IdentidadeHub,
  segredo: string,
  agora = Math.floor(Date.now() / 1000)
): Promise<{ token: string; iat: number; exp: number }> {
  const exp = agora + SESSAO_HUB_TTL_S
  const corpo = b64urlTexto(JSON.stringify({ email: id.email, nome: id.nome, via: 'hub', iat: agora, exp }))
  const base = `${PREFIXO_SESSAO_HUB}.${corpo}`
  const sig = b64url(await hmac(await chaveSessao(segredo), base))
  return { token: `${base}.${sig}`, iat: agora, exp }
}

/** Devolve a sessão ou `null` (assinatura, prazo, marca `via` ou domínio errados). */
export async function conferirSessaoHub(
  token: unknown,
  cfg: Pick<ConfigHub, 'segredo' | 'dominio'>,
  agora = Math.floor(Date.now() / 1000)
): Promise<SessaoHub | null> {
  if (!cfg.segredo || !ehSessaoHub(token) || token.length > 4096) return null
  const partes = token.split('.')
  if (partes.length !== 3) return null
  const base = `${partes[0]}.${partes[1]}`
  const esperada = b64url(await hmac(await chaveSessao(cfg.segredo), base))
  if (!iguais(partes[2] ?? '', esperada)) return null
  const c = lerJson(partes[1] ?? '')
  if (!c || c.via !== 'hub') return null
  if (typeof c.exp !== 'number' || typeof c.iat !== 'number' || c.exp <= agora) return null
  const email = String(c.email ?? '').toLowerCase()
  if (!email.endsWith(`@${cfg.dominio}`)) return null
  return {
    email,
    nome: typeof c.nome === 'string' && c.nome ? c.nome : email,
    via: 'hub',
    iat: c.iat,
    exp: c.exp,
  }
}
