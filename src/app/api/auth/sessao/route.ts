import { NextResponse, type NextRequest } from 'next/server'
import { verificarIdToken } from '@/server/auth/firebaseToken'
import { NOME_COOKIE, opcoesCookie, opcoesCookieHub, segundosAteVencer } from '@/server/auth/sessao'
import { lerConfigHub } from '@/server/auth/hubSso'
import { ipDe, registrarSessao, sessaoDerrubada } from '@/server/auth/sessoesAbertas'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Troca um ID token do Firebase pelo cookie de sessão — e o desfaz no logout.
 *
 * ⚠️ ESTA ROTA É PÚBLICA no matcher do middleware, e tem de ser: é por ela que
 * quem ainda não tem sessão consegue uma. Não é buraco na proteção porque ela
 * não devolve dado nenhum — só aceita um token e responde se ele presta. Quem
 * não tiver um ID token válido, assinado pelo Google, para este projeto e com
 * e-mail do domínio autorizado, sai daqui com 401 e sem cookie.
 *
 * O cliente chama este POST em três momentos (ver `SessaoFirebase`):
 *   1. logo depois do popup de login;
 *   2. quando o SDK renova o token sozinho, perto de 1 h de vida;
 *   3. ao reabrir o dashboard com sessão do Firebase ainda guardada no
 *      navegador, caso em que o cookie tinha vencido mas o login não.
 */

const MOTIVOS_HUMANOS: Record<string, string> = {
  'sem-configuracao': 'autenticação não configurada no servidor',
  'token-malformado': 'token de login ilegível',
  'assinatura-invalida': 'token de login não confere',
  'token-vencido': 'token de login vencido',
  'projeto-errado': 'token de login é de outro sistema',
  'email-nao-verificado': 'conta Google sem e-mail verificado',
  'dominio-nao-autorizado': 'use sua conta corporativa para entrar',
}

export async function POST(req: NextRequest) {
  /**
   * HUB_ONLY (17/12/2026): só se entra pelo HUBBI. O login com Google é
   * recusado AQUI, no servidor — esconder o botão na tela não bastaria, porque
   * este POST continua alcançável por quem souber o endereço. Sem exceção para
   * ADMIN_EMAILS: a porta de emergência é HUB_ONLY=false + redeploy.
   */
  if (lerConfigHub().hubOnly) {
    console.warn('[auth] login com Google recusado: HUB_ONLY ativo')
    return NextResponse.json(
      { erro: 'acesse pelo HUBBI', motivo: 'hub-only' },
      { status: 403, headers: { 'cache-control': 'no-store' } }
    )
  }

  let idToken: unknown
  try {
    idToken = ((await req.json()) as { idToken?: unknown }).idToken
  } catch {
    return NextResponse.json({ erro: 'corpo inválido' }, { status: 400 })
  }

  if (typeof idToken !== 'string' || !idToken) {
    return NextResponse.json({ erro: 'idToken ausente' }, { status: 400 })
  }

  let resultado
  try {
    resultado = await verificarIdToken(idToken)
  } catch (e) {
    console.error(
      '[auth] falha de infraestrutura ao verificar token:',
      e instanceof Error ? e.message : String(e)
    )
    return NextResponse.json(
      { erro: 'não foi possível validar o login agora' },
      { status: 503 }
    )
  }

  if (!resultado.ok) {
    // 403 quando a pessoa É quem diz ser mas não pode entrar (conta pessoal),
    // 401 quando o token em si não presta. A tela de login usa essa diferença
    // para dizer "entre com a conta da Sebratel" em vez de "tente de novo".
    const proibido =
      resultado.motivo === 'dominio-nao-autorizado' ||
      resultado.motivo === 'email-nao-verificado'
    console.warn(`[auth] login recusado: ${resultado.motivo}`)
    return NextResponse.json(
      { erro: MOTIVOS_HUMANOS[resultado.motivo] ?? 'login recusado', motivo: resultado.motivo },
      { status: proibido ? 403 : 401 }
    )
  }

  const { claims } = resultado
  const maxAge = segundosAteVencer(claims.exp)
  if (maxAge <= 0) {
    return NextResponse.json({ erro: 'token de login vencido' }, { status: 401 })
  }

  /**
   * Sessão derrubada pela Configurações: nem o login automático nem a
   * renovação de hora em hora passam. Só um login NOVO no Google (outro
   * `auth_time`) abre outra sessão — ver server/auth/sessoesAbertas.ts.
   */
  if (sessaoDerrubada(claims.email, claims.authTime)) {
    console.warn(`[auth] sessão derrubada tentou renovar: ${claims.email}`)
    const r = NextResponse.json(
      { erro: 'sua sessão foi encerrada por um administrador', motivo: 'sessao-derrubada' },
      { status: 401 }
    )
    r.cookies.set(NOME_COOKIE, '', opcoesCookie(0, false))
    return r
  }

  registrarSessao({
    email: claims.email,
    authTime: claims.authTime,
    ip: ipDe(req.headers),
    vence: claims.exp,
  })
  console.info(`[auth] sessão aberta: ${claims.email}`)

  const r = NextResponse.json({
    email: claims.email,
    nome: claims.nome ?? null,
    foto: claims.foto ?? null,
    expiraEm: claims.exp,
  })
  // `x-forwarded-proto` porque em produção quem termina o TLS é o proxy: sem
  // consultá-lo, o servidor se veria em HTTP e nunca marcaria o cookie como
  // `secure`.
  const seguro =
    req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'
  r.cookies.set(NOME_COOKIE, idToken, opcoesCookie(maxAge, seguro))
  return r
}

/**
 * Logout: apaga o cookie. O SDK do Firebase encerra o lado dele no cliente.
 *
 * Em HTTPS a remoção sai com `SameSite=None; Secure`: é o único jeito de ela
 * valer também dentro do iframe do HUBBI de staging (outro site), onde um
 * Set-Cookie `lax` é ignorado — e serve igual para o cookie do Google.
 */
export async function DELETE(req: NextRequest) {
  const r = NextResponse.json({ ok: true })
  const seguro =
    req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'
  r.cookies.set(NOME_COOKIE, '', seguro ? opcoesCookieHub(0, true) : opcoesCookie(0, false))
  return r
}
