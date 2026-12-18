import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { middleware } from './middleware'
import { __limparUsados, emitirSessaoHub } from '@/server/auth/hubSso'
import { NOME_COOKIE } from '@/server/auth/sessao'
import { POST as trocarTokenHub } from '@/app/api/auth/hub/route'
import { POST as loginGoogle } from '@/app/api/auth/sessao/route'

/**
 * O portão com a entrada pelo HUBBI (17/12/2026). Os casos que importam:
 * sem as variáveis HUB_* nada muda; com HUB_ONLY só a sessão do HUBBI passa,
 * e uma aba solta (navegação de topo) volta ao bloqueio mesmo com o cookie.
 */

const SEGREDO = 'segredo-de-teste-com-mais-de-32-caracteres!'
const APP = 'aLZAFjOxJRaeksDv4071'
const BASE = 'https://reparos-dashboard.sebratel.net.br'

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url')

function tokenHub(extra: Record<string, unknown> = {}): string {
  const t = Math.floor(Date.now() / 1000)
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const p = b64(
    JSON.stringify({
      email: 'pessoa@sebratel.com.br',
      name: 'Pessoa Ação',
      appId: APP,
      iss: 'hubbi',
      jti: Math.random().toString(36),
      iat: t,
      exp: t + 300,
      ...extra,
    })
  )
  return `${h}.${p}.${b64(createHmac('sha256', SEGREDO).update(`${h}.${p}`).digest())}`
}

function pedido(
  caminho: string,
  { cookie, cabecalhos = {} }: { cookie?: string; cabecalhos?: Record<string, string> } = {}
): NextRequest {
  const h = new Headers(cabecalhos)
  if (cookie) h.set('cookie', `${NOME_COOKIE}=${cookie}`)
  return new NextRequest(new URL(caminho, BASE), { headers: h })
}

const sessaoHub = async () =>
  (await emitirSessaoHub({ email: 'pessoa@sebratel.com.br', nome: 'Pessoa Ação' }, SEGREDO)).token

/** Para onde o middleware mandou (caminho + query) — ou null se deixou passar. */
function redirecionou(r: Response): URL | null {
  const loc = r.headers.get('location')
  return loc ? new URL(loc) : null
}

const passou = (r: Response) => r.headers.get('x-middleware-next') === '1'
const identidade = (r: Response, nome: string) => r.headers.get(`x-middleware-request-${nome}`)

let dir = ''
beforeEach(() => {
  __limparUsados()
  dir = mkdtempSync(join(tmpdir(), 'hub-'))
  vi.stubEnv('DADOS_DIR', dir)
  vi.stubEnv('FIREBASE_PROJECT_ID', 'maintenance-dashboard-teste')
  vi.stubEnv('ALLOWED_DOMAIN', 'sebratel.com.br')
  vi.stubEnv('HUB_SSO_SECRET', '')
  vi.stubEnv('HUB_APP_ID', '')
  vi.stubEnv('HUB_ONLY', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

function ligarHub(hubOnly: boolean, appIds = APP) {
  vi.stubEnv('HUB_SSO_SECRET', SEGREDO)
  vi.stubEnv('HUB_APP_ID', appIds)
  vi.stubEnv('HUB_ONLY', hubOnly ? 'true' : 'false')
}

describe('sem as variáveis HUB_* (como produção hoje)', () => {
  it('tela sem sessão vai ao login, sem CSP nova', async () => {
    const r = await middleware(pedido('/ofensores'))
    expect(redirecionou(r)?.pathname).toBe('/login')
    expect(redirecionou(r)?.searchParams.get('motivo')).toBe('sem-sessao')
    expect(r.headers.get('content-security-policy')).toBeNull()
  })

  it('o sso_token na URL é ignorado (não vira troca)', async () => {
    const r = await middleware(pedido('/ofensores?sso_token=abc'))
    expect(redirecionou(r)?.searchParams.get('motivo')).toBe('sem-sessao')
    expect(redirecionou(r)?.searchParams.get('sso_token')).toBeNull()
  })

  it('cookie com cara de sessão do HUBBI não vale sem o segredo', async () => {
    const r = await middleware(pedido('/', { cookie: 'mnh1.abc.def' }))
    expect(redirecionou(r)?.searchParams.get('motivo')).toBe('expirada')
  })

  it('HUB_ONLY sem segredo é ignorado: o Google continua sendo o caminho', async () => {
    vi.stubEnv('HUB_ONLY', 'true')
    const r = await middleware(pedido('/', { cookie: 'nao-e-jwt' }))
    expect(redirecionou(r)?.searchParams.get('motivo')).toBe('token-malformado')
    const login = await loginGoogle(
      new NextRequest(new URL('/api/auth/sessao', BASE), {
        method: 'POST',
        body: JSON.stringify({ idToken: 'x.y.z' }),
      })
    )
    expect(login.status).not.toBe(403)
  })

  it('a troca do token do HUBBI responde 404', async () => {
    const r = await trocarTokenHub(
      new NextRequest(new URL('/api/auth/hub', BASE), {
        method: 'POST',
        body: JSON.stringify({ token: tokenHub() }),
      })
    )
    expect(r.status).toBe(404)
  })
})

describe('entrada pelo HUBBI', () => {
  it('sso_token numa tela vai ao /login com o destino, sem perder a query', async () => {
    ligarHub(true)
    const r = await middleware(pedido('/ofensores?periodo=30d&sso_token=TOK'))
    const u = redirecionou(r)!
    expect(u.pathname).toBe('/login')
    expect(u.searchParams.get('sso_token')).toBe('TOK')
    expect(u.searchParams.get('destino')).toBe('/ofensores?periodo=30d')
    expect(r.headers.get('content-security-policy')).toContain('frame-ancestors')
    expect(r.headers.get('content-security-policy')).toContain('https://bi.sebratel.net.br')
  })

  it('troca: token válido vira cookie de sessão; o reuso é recusado', async () => {
    ligarHub(true)
    const t = tokenHub()
    const corpo = JSON.stringify({ token: t })
    const r1 = await trocarTokenHub(
      new NextRequest(new URL('/api/auth/hub', BASE), { method: 'POST', body: corpo })
    )
    expect(r1.status).toBe(200)
    const cookie = r1.headers.get('set-cookie') ?? ''
    expect(cookie).toContain(`${NOME_COOKIE}=mnh1.`)
    expect(cookie.toLowerCase()).toContain('samesite=none')
    expect(cookie.toLowerCase()).toContain('secure')
    expect(cookie.toLowerCase()).toContain('httponly')

    const r2 = await trocarTokenHub(
      new NextRequest(new URL('/api/auth/hub', BASE), { method: 'POST', body: corpo })
    )
    expect(r2.status).toBe(401)
    expect(((await r2.json()) as { motivo: string }).motivo).toBe('hub-reuso')
  })

  it('troca: cartão de outro painel é recusado; lista com dois ids aceita os dois', async () => {
    ligarHub(true, `outro-cartao, ${APP}`)
    const ok = await trocarTokenHub(
      new NextRequest(new URL('/api/auth/hub', BASE), {
        method: 'POST',
        body: JSON.stringify({ token: tokenHub({ appId: 'outro-cartao' }) }),
      })
    )
    expect(ok.status).toBe(200)
    const nao = await trocarTokenHub(
      new NextRequest(new URL('/api/auth/hub', BASE), {
        method: 'POST',
        body: JSON.stringify({ token: tokenHub({ appId: 'terceiro' }) }),
      })
    )
    expect(nao.status).toBe(401)
  })

  it('sessão do HUBBI passa (dentro do iframe) com a identidade conferida', async () => {
    ligarHub(true)
    const r = await middleware(
      pedido('/ofensores', {
        cookie: await sessaoHub(),
        cabecalhos: { 'sec-fetch-dest': 'iframe', 'x-usuario-email': 'chefe@sebratel.com.br' },
      })
    )
    expect(passou(r)).toBe(true)
    // o cabeçalho forjado foi apagado e trocado pelo da sessão
    expect(identidade(r, 'x-usuario-email')).toBe('pessoa@sebratel.com.br')
    expect(identidade(r, 'x-usuario-via')).toBe('hub')
    expect(decodeURIComponent(identidade(r, 'x-usuario-nome') ?? '')).toBe('Pessoa Ação')
    expect(r.headers.get('content-security-policy')).toContain('frame-ancestors')
  })

  it('navegação interna do Next e chamada de dados (empty) passam', async () => {
    ligarHub(true)
    const cookie = await sessaoHub()
    for (const caminho of ['/produtividade?_rsc=1', '/api/indicadores/kpis']) {
      const r = await middleware(pedido(caminho, { cookie, cabecalhos: { 'sec-fetch-dest': 'empty' } }))
      expect(passou(r)).toBe(true)
    }
  })

  it('HUB_ONLY: aba solta (document) volta ao bloqueio SEM apagar o cookie', async () => {
    ligarHub(true)
    const r = await middleware(
      pedido('/ofensores', { cookie: await sessaoHub(), cabecalhos: { 'sec-fetch-dest': 'document' } })
    )
    expect(redirecionou(r)?.pathname).toBe('/login')
    expect(redirecionou(r)?.searchParams.get('motivo')).toBe('hub-only')
    expect(r.headers.get('set-cookie')).toBeNull()
  })

  it('sem HUB_ONLY a aba solta com sessão continua abrindo', async () => {
    ligarHub(false)
    const r = await middleware(
      pedido('/ofensores', { cookie: await sessaoHub(), cabecalhos: { 'sec-fetch-dest': 'document' } })
    )
    expect(passou(r)).toBe(true)
  })

  it('HUB_ONLY: cookie do Google (sessão antiga) é recusado sem nem ser verificado', async () => {
    ligarHub(true)
    const r = await middleware(
      pedido('/ofensores', { cookie: 'eyJhbGciOiJSUzI1NiJ9.e30.x', cabecalhos: { 'sec-fetch-dest': 'iframe' } })
    )
    expect(redirecionou(r)?.searchParams.get('motivo')).toBe('hub-only')
  })

  it('HUB_ONLY: o POST do login com Google é recusado no servidor (403)', async () => {
    ligarHub(true)
    vi.stubEnv('ADMIN_EMAILS', 'pessoa@sebratel.com.br')
    const r = await loginGoogle(
      new NextRequest(new URL('/api/auth/sessao', BASE), {
        method: 'POST',
        body: JSON.stringify({ idToken: 'qualquer' }),
      })
    )
    expect(r.status).toBe(403)
    expect(((await r.json()) as { motivo: string }).motivo).toBe('hub-only')
  })

  it('rota de dados sem sessão = 401 em JSON', async () => {
    ligarHub(true)
    const r = await middleware(pedido('/api/indicadores/kpis', { cabecalhos: { 'sec-fetch-dest': 'empty' } }))
    expect(r.status).toBe(401)
  })

  it('sessão do HUBBI adulterada ou de outro segredo cai', async () => {
    ligarHub(true)
    const s = await sessaoHub()
    vi.stubEnv('HUB_SSO_SECRET', 'outro-segredo-de-32-caracteres-ou-mais')
    const r = await middleware(pedido('/', { cookie: s, cabecalhos: { 'sec-fetch-dest': 'iframe' } }))
    expect(redirecionou(r)?.pathname).toBe('/login')
  })

  it('HUB_ONLY sem Firebase configurado não dá 503 (o Google não é usado)', async () => {
    ligarHub(true)
    vi.stubEnv('FIREBASE_PROJECT_ID', '')
    const r = await middleware(pedido('/login'))
    expect(r.status).not.toBe(503)
  })
})
