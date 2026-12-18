import { NextResponse, type NextRequest } from 'next/server'
import { conferirTokenHub, emitirSessaoHub, ErroHub, lerConfigHub } from '@/server/auth/hubSso'
import { NOME_COOKIE, opcoesCookieHub } from '@/server/auth/sessao'
import { ipDe, registrarSessao } from '@/server/auth/sessoesAbertas'

export const dynamic = 'force-dynamic'
/**
 * Node, e não Edge, por causa do USO ÚNICO: a lista de tokens já usados vive na
 * memória deste processo. No Edge cada isolate teria a sua, e o mesmo token
 * poderia entrar duas vezes.
 */
export const runtime = 'nodejs'

/**
 * Troca o token do HUBBI (`?sso_token=`, 5 min, uso único) pela sessão própria
 * do dashboard (8 h), gravada no MESMO cookie do login com Google.
 *
 * ⚠️ ROTA PÚBLICA no middleware, como `/api/auth/sessao`: é por ela que quem
 * ainda não tem sessão consegue uma. Não devolve dado nenhum — só responde se o
 * token presta.
 *
 * Papel e telas continuam vindo de `data/acesso.json` pelo e-mail; quem não
 * está cadastrado entra com o papel padrão, igual entraria pelo Google.
 */
export async function POST(req: NextRequest) {
  const cfg = lerConfigHub()
  if (!cfg.ligado) {
    return NextResponse.json(
      { erro: 'entrada pelo HUBBI não configurada', motivo: 'hub-desligado' },
      { status: 404, headers: { 'cache-control': 'no-store' } }
    )
  }

  let token: unknown
  try {
    token = ((await req.json()) as { token?: unknown }).token
  } catch {
    return NextResponse.json({ erro: 'corpo inválido' }, { status: 400 })
  }

  let id
  try {
    id = await conferirTokenHub(token, cfg)
  } catch (e) {
    const motivo = e instanceof ErroHub ? e.motivo : 'erro'
    console.warn(`[auth] token do HUBBI recusado: ${motivo}`)
    return NextResponse.json(
      { erro: 'acesso pelo HUBBI recusado', motivo: `hub-${motivo}` },
      { status: 401, headers: { 'cache-control': 'no-store' } }
    )
  }

  const sessao = await emitirSessaoHub(id, cfg.segredo)

  // entra na lista de Sessões abertas (e pode ser derrubada) como o login Google
  registrarSessao({ email: id.email, authTime: sessao.iat, ip: ipDe(req.headers), vence: sessao.exp })
  console.info(`[auth] sessão aberta pelo HUBBI: ${id.email}`)

  const r = NextResponse.json(
    { email: id.email, nome: id.nome, expiraEm: sessao.exp * 1000 },
    { headers: { 'cache-control': 'no-store' } }
  )
  const seguro =
    req.nextUrl.protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'
  r.cookies.set(NOME_COOKIE, sessao.token, opcoesCookieHub(sessao.exp - sessao.iat, seguro))
  return r
}
