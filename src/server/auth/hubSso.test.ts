import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __limparUsados,
  conferirSessaoHub,
  conferirTokenHub,
  emitirSessaoHub,
  ErroHub,
  lerConfigHub,
  politicaQuadros,
} from './hubSso'

/**
 * Entrada pelo HUBBI. Como no teste do Firebase: um erro aqui não aparece na
 * tela — só deixa alguém entrar. Cada caso TENTA entrar com algo errado.
 *
 * Os tokens são assinados com `node:crypto` (o mesmo do HUBBI), e conferidos
 * com Web Crypto — o que também prova que as duas implementações batem.
 */

const SEGREDO = 'segredo-de-teste-com-mais-de-32-caracteres!'
const APP = 'aLZAFjOxJRaeksDv4071'
const CFG = { segredo: SEGREDO, appIds: [APP], dominio: 'sebratel.com.br' }

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url')
const agora = () => Math.floor(Date.now() / 1000)

function assinar(
  payload: Record<string, unknown>,
  { segredo = SEGREDO, cab = { alg: 'HS256', typ: 'JWT' } as Record<string, unknown> } = {}
): string {
  const h = b64(JSON.stringify(cab))
  const p = b64(JSON.stringify(payload))
  const s = b64(createHmac('sha256', segredo).update(`${h}.${p}`).digest())
  return `${h}.${p}.${s}`
}

let seq = 0
function tokenValido(extra: Record<string, unknown> = {}): string {
  const t = agora()
  return assinar({
    sub: 'pessoa@sebratel.com.br',
    email: 'Pessoa@Sebratel.com.br',
    name: 'Pessoa de Teste',
    appId: APP,
    aud: 'https://reparos-dashboard.sebratel.net.br',
    iss: 'hubbi',
    jti: `jti-${++seq}`,
    iat: t,
    exp: t + 300,
    ...extra,
  })
}

async function motivo(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return 'ACEITO'
  } catch (e) {
    expect(e).toBeInstanceOf(ErroHub)
    return (e as ErroHub).motivo
  }
}

beforeEach(() => __limparUsados())

describe('conferirTokenHub', () => {
  it('aceita o token legítimo e normaliza o e-mail', async () => {
    const id = await conferirTokenHub(tokenValido(), CFG)
    expect(id).toEqual({ email: 'pessoa@sebratel.com.br', nome: 'Pessoa de Teste' })
  })

  it('recusa o REUSO do mesmo token', async () => {
    const t = tokenValido()
    await conferirTokenHub(t, CFG)
    expect(await motivo(conferirTokenHub(t, CFG))).toBe('reuso')
  })

  it('reuso trocando a grafia da assinatura (bits de sobra do base64url) também cai', async () => {
    const t = tokenValido()
    await conferirTokenHub(t, CFG)
    const [h, p, s] = t.split('.') as [string, string, string]
    // o último caractere de 43 carrega 2 bits de sobra; trocar por um vizinho
    // decodifica para os mesmos bytes
    const ult = s.at(-1)!
    const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const vizinho = alfabeto[alfabeto.indexOf(ult) ^ 1]!
    expect(await motivo(conferirTokenHub(`${h}.${p}.${s.slice(0, -1)}${vizinho}`, CFG))).toBe(
      'assinatura'
    )
  })

  it('token recusado por outro motivo não queima o uso', async () => {
    const t = tokenValido()
    expect(await motivo(conferirTokenHub(t, { ...CFG, appIds: ['outro'] }))).toBe('app errado')
    expect(await motivo(conferirTokenHub(t, CFG))).toBe('ACEITO')
  })

  it('recusa token vencido', async () => {
    const t = agora()
    expect(await motivo(conferirTokenHub(tokenValido({ iat: t - 400, exp: t - 10 }), CFG))).toBe(
      'vencido'
    )
  })

  it('recusa validade longa demais e emissão no futuro', async () => {
    const t = agora()
    expect(await motivo(conferirTokenHub(tokenValido({ iat: t, exp: t + 3600 }), CFG))).toBe(
      'validade longa demais'
    )
    expect(
      await motivo(conferirTokenHub(tokenValido({ iat: t + 600, exp: t + 700 }), CFG))
    ).toBe('emitido no futuro')
  })

  it('recusa assinatura com outro segredo', async () => {
    const t = agora()
    const forjado = assinar(
      { email: 'pessoa@sebratel.com.br', appId: APP, iat: t, exp: t + 300 },
      { segredo: 'outro-segredo-qualquer-com-32-caracteres!!' }
    )
    expect(await motivo(conferirTokenHub(forjado, CFG))).toBe('assinatura')
  })

  it('recusa payload adulterado depois de assinado', async () => {
    const [h, , s] = tokenValido().split('.') as [string, string, string]
    const t = agora()
    const outro = b64(JSON.stringify({ email: 'chefe@sebratel.com.br', appId: APP, iat: t, exp: t + 300 }))
    expect(await motivo(conferirTokenHub(`${h}.${outro}.${s}`, CFG))).toBe('assinatura')
  })

  it('recusa alg none e RS256 antes de olhar a assinatura', async () => {
    const t = agora()
    const p = b64(JSON.stringify({ email: 'pessoa@sebratel.com.br', appId: APP, iat: t, exp: t + 300 }))
    expect(await motivo(conferirTokenHub(`${b64(JSON.stringify({ alg: 'none' }))}.${p}.`, CFG))).toBe(
      'algoritmo'
    )
    expect(
      await motivo(conferirTokenHub(`${b64(JSON.stringify({ alg: 'RS256' }))}.${p}.xxx`, CFG))
    ).toBe('algoritmo')
    // HS256 escrito de outro jeito também não passa
    expect(
      await motivo(
        conferirTokenHub(assinar({ appId: APP }, { cab: { alg: 'hs256' } }), CFG)
      )
    ).toBe('algoritmo')
  })

  it('recusa cartão (appId) fora da lista', async () => {
    expect(await motivo(conferirTokenHub(tokenValido({ appId: 'outro-cartao' }), CFG))).toBe(
      'app errado'
    )
    expect(await motivo(conferirTokenHub(tokenValido({ appId: undefined }), CFG))).toBe(
      'app errado'
    )
  })

  it('aceita qualquer id de uma lista com dois cartões', async () => {
    const cfg = { ...CFG, appIds: ['cartao-a', 'cartao-b'] }
    expect(await motivo(conferirTokenHub(tokenValido({ appId: 'cartao-a' }), cfg))).toBe('ACEITO')
    expect(await motivo(conferirTokenHub(tokenValido({ appId: 'cartao-b' }), cfg))).toBe('ACEITO')
    expect(await motivo(conferirTokenHub(tokenValido({ appId: 'cartao-c' }), cfg))).toBe(
      'app errado'
    )
  })

  it('recusa e-mail de fora do domínio (inclusive o truque do sufixo)', async () => {
    for (const email of ['alguem@gmail.com', 'x@sebratel.com.br.evil.com', 'x@evilsebratel.com.br', '']) {
      expect(await motivo(conferirTokenHub(tokenValido({ email }), CFG))).toBe('domínio')
    }
  })

  it('recusa emissor diferente do HUBBI', async () => {
    expect(await motivo(conferirTokenHub(tokenValido({ iss: 'hub-apps' }), CFG))).toBe('emissor')
  })

  it('com a entrada desligada (sem segredo ou sem id) nada entra', async () => {
    expect(await motivo(conferirTokenHub(tokenValido(), { ...CFG, segredo: '' }))).toBe(
      'entrada pelo HUBBI desligada'
    )
    expect(await motivo(conferirTokenHub(tokenValido(), { ...CFG, appIds: [] }))).toBe(
      'entrada pelo HUBBI desligada'
    )
  })

  it('recusa lixo', async () => {
    for (const t of [null, 42, 'a.b', 'a.b.c.d', 'x'.repeat(5000), '..']) {
      expect(await motivo(conferirTokenHub(t, CFG))).not.toBe('ACEITO')
    }
  })
})

describe('sessão do HUBBI', () => {
  const id = { email: 'pessoa@sebratel.com.br', nome: 'Pessoa' }

  it('a sessão emitida é aceita e vem marcada via hub', async () => {
    const s = await emitirSessaoHub(id, SEGREDO)
    expect(s.exp - s.iat).toBe(8 * 3600)
    const c = await conferirSessaoHub(s.token, CFG)
    expect(c).toMatchObject({ email: id.email, nome: 'Pessoa', via: 'hub', iat: s.iat })
  })

  it('recusa sessão adulterada, de outro segredo, vencida ou de outro domínio', async () => {
    const s = await emitirSessaoHub(id, SEGREDO)
    const [pre, , sig] = s.token.split('.') as [string, string, string]
    const corpo = b64(JSON.stringify({ email: 'chefe@sebratel.com.br', nome: 'x', via: 'hub', iat: 1, exp: agora() + 999 }))
    expect(await conferirSessaoHub(`${pre}.${corpo}.${sig}`, CFG)).toBeNull()
    expect(await conferirSessaoHub(s.token, { ...CFG, segredo: 'outro-segredo-de-32-caracteres-ou-mais' })).toBeNull()
    expect(await conferirSessaoHub(s.token, CFG, s.exp + 1)).toBeNull()
    expect(await conferirSessaoHub(s.token, { ...CFG, dominio: 'outra.com.br' })).toBeNull()
  })

  it('o token do HUBBI não serve de sessão, nem a sessão de token do HUBBI', async () => {
    expect(await conferirSessaoHub(tokenValido(), CFG)).toBeNull()
    const s = await emitirSessaoHub(id, SEGREDO)
    expect(await motivo(conferirTokenHub(s.token, CFG))).not.toBe('ACEITO')
  })

  it('sessão sem a marca via:hub não vale, mesmo bem assinada', async () => {
    // assina à mão com a chave derivada, sem o `via`
    const chave = createHmac('sha256', SEGREDO).update('manutencao-dashboard:sessao-hub:v1').digest()
    const base = `mnh1.${b64(JSON.stringify({ email: id.email, iat: agora(), exp: agora() + 60 }))}`
    const sig = b64(createHmac('sha256', chave).update(base).digest())
    expect(await conferirSessaoHub(`${base}.${sig}`, CFG)).toBeNull()
  })
})

describe('lerConfigHub', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('sem as variáveis: desligado, e HUB_ONLY sozinho é ignorado', () => {
    vi.stubEnv('HUB_SSO_SECRET', '')
    vi.stubEnv('HUB_APP_ID', '')
    vi.stubEnv('HUB_ONLY', 'true')
    const c = lerConfigHub()
    expect(c.ligado).toBe(false)
    expect(c.hubOnly).toBe(false)
    expect(c.hubOnlyIgnorado).toBe(true)
  })

  it('HUB_ONLY com segredo mas sem cartão também é ignorado', () => {
    vi.stubEnv('HUB_SSO_SECRET', SEGREDO)
    vi.stubEnv('HUB_APP_ID', ' , ')
    vi.stubEnv('HUB_ONLY', 'true')
    expect(lerConfigHub().hubOnly).toBe(false)
  })

  it('lista de cartões com espaços; HUB_ONLY e HUB_URL padrão', () => {
    vi.stubEnv('HUB_SSO_SECRET', SEGREDO)
    vi.stubEnv('HUB_APP_ID', ' a , b,c ')
    vi.stubEnv('HUB_ONLY', 'TRUE')
    vi.stubEnv('HUB_URL', 'javascript:alert(1)')
    const c = lerConfigHub()
    expect(c.appIds).toEqual(['a', 'b', 'c'])
    expect(c.hubOnly).toBe(true)
    expect(c.hubUrl).toBe('https://bi.sebratel.net.br')
  })

  it('frame-ancestors libera o próprio site, o HUBBI e a staging', () => {
    vi.stubEnv('HUB_SSO_SECRET', SEGREDO)
    vi.stubEnv('HUB_APP_ID', APP)
    expect(politicaQuadros(lerConfigHub())).toBe(
      "frame-ancestors 'self' https://bi.sebratel.net.br http://186.219.134.246:3011"
    )
  })
})
