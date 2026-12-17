import { NextResponse, type NextRequest } from 'next/server'
import { verificarIdToken } from '@/server/auth/firebaseToken'
import { NOME_COOKIE } from '@/server/auth/sessao'
import {
  conferirSessaoHub,
  ehSessaoHub,
  lerConfigHub,
  politicaQuadros,
  type ConfigHub,
} from '@/server/auth/hubSso'

/**
 * Porta de entrada do dashboard — SSO com conta Google, via Firebase
 * Authentication.
 *
 * O QUE ISTO SUBSTITUIU, E POR QUÊ
 * ────────────────────────────────
 * Até 11/09/2026 aqui havia HTTP Basic com credencial COMPARTILHADA. Ela
 * resolvia o problema imediato (barrar quem não deve ver nome de cliente,
 * endereço e produtividade individual de técnico) e não resolvia identidade:
 * não dava para saber QUEM viu, nem revogar o acesso de uma pessoa sem trocar a
 * senha de todos. Agora cada pessoa entra com a própria conta `@sebratel.com.br`
 * e sai quando a conta dela sai.
 *
 * POR QUE FIREBASE E NÃO GOOGLE IDENTITY SERVICES
 * ────────────────────────────────────────────────
 * O GSI baixa o SDK de `accounts.google.com` em tempo de execução e obriga o
 * servidor a chamar o Google a CADA login, porque o `access_token` dele é
 * opaco. São duas dependências de rede, e qualquer uma bloqueada pelo firewall
 * corporativo derruba o login inteiro — com uma tela de erro que não ajuda,
 * porque ela precisa exatamente do domínio bloqueado. O ID token do Firebase é
 * um JWT assinado, verificado localmente (`server/auth/firebaseToken.ts`).
 *
 * ESTE ARQUIVO CONTINUA SENDO O ÚNICO PORTÃO — e é por isso que a verificação
 * precisou caber no runtime Edge. Espalhar a checagem pelas rotas criaria a
 * chance de uma nova rota nascer desprotegida; aqui, o padrão é estar trancado.
 *
 * FALHA FECHADA de propósito: sem `FIREBASE_PROJECT_ID` e `ALLOWED_DOMAIN`, o
 * dashboard não abre. Falhar aberto transformaria erro de configuração em
 * exposição silenciosa — exatamente o que este arquivo existe para evitar.
 */

export const config = {
  /**
   * Protege TUDO, inclusive `/api/indicadores/*` — de nada serviria trancar a
   * página e deixar o endpoint que devolve os mesmos dados aberto.
   * Fora só o que o navegador busca antes de poder autenticar (assets
   * estáticos) e o ícone, que não carregam dado nenhum.
   *
   * `api/health` também fica fora, e isso é OBRIGATÓRIO: o `HEALTHCHECK` do
   * container chama a rota com `wget`, que não manda credencial. Se ela pedisse
   * sessão, o Docker leria 401 como "não saudável", marcaria o container como
   * unhealthy para sempre e entraria em laço de restart — o dashboard nunca
   * subiria, e o sintoma (restart infinito) não pareceria com a causa (auth).
   *
   * Em troca, `/api/health` NÃO PODE devolver dado de negócio: a porta é
   * publicada no host, então a rota é alcançável pela rede. Ver o comentário
   * no próprio route.ts.
   *
   * O logo entrou na lista com o SSO, e o motivo é bom de guardar: a tela de
   * login usa o logo, e quem a vê é exatamente quem ainda não tem sessão.
   * Protegido, ele era redirecionado para `/login` e a tela de login abria com
   * a marca quebrada — um ícone de imagem faltando na primeira tela do sistema.
   * Com a credencial Basic isso não aparecia, porque o navegador reenviava a
   * mesma credencial para a imagem.
   *
   * Desde a casca padrão (22/10/2026) são dois logos com os nomes da skill —
   * `logo-circular-sebratel.png`, que também é o favicon, e o
   * `logo-sebratel.svg` do topo — mais o `favicon.ico`. A lista antiga
   * liberava `icon.svg`, que nunca existiu: o favicon da tela de login caía no
   * redirecionamento e aparecia quebrado na aba.
   *
   * ⚠️ A exclusão é NOMINAL, e não um `.*\\..*` que liberaria todo arquivo com
   * extensão: qualquer outro arquivo que nasça em `public/` deve ser uma decisão
   * consciente de publicar, não um efeito colateral de ter ponto no nome.
   */
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|logo-circular-sebratel\\.png|logo-sebratel\\.svg|api/health).*)',
  ],
}

/** A tela de login e as rotas que criam a sessão precisam abrir sem sessão. */
function ehPublica(caminho: string): boolean {
  return caminho === '/login' || caminho === '/api/auth/sessao' || caminho === '/api/auth/hub'
}

function ehChamadaDeDados(req: NextRequest): boolean {
  return req.nextUrl.pathname.startsWith('/api/')
}

/**
 * Sem sessão válida: a API responde 401 em JSON e a página vai para o login.
 *
 * A distinção importa. Redirecionar uma chamada de dados devolveria o HTML da
 * tela de login com status 200, e o cliente tentaria interpretá-lo como
 * indicador — o erro apareceria como "falha ao carregar", escondendo que o caso
 * era sessão vencida. Com 401 explícito, `lib/sessao.ts` sabe que deve tentar
 * renovar o token uma vez antes de desistir.
 */
function recusar(req: NextRequest, motivo: string, apagarCookie = true): NextResponse {
  if (ehChamadaDeDados(req)) {
    return NextResponse.json(
      { erro: 'sessão inválida ou expirada', motivo },
      { status: 401, headers: { 'cache-control': 'no-store' } }
    )
  }

  const destino = new URL('/login', req.url)
  // Para devolver a pessoa exatamente à tela que ela pediu depois do login.
  // Só o caminho relativo entra, nunca uma URL absoluta vinda de fora: aceitar
  // host arbitrário aqui viraria redirecionamento aberto.
  const pedido = `${req.nextUrl.pathname}${req.nextUrl.search}`
  if (pedido !== '/') destino.searchParams.set('destino', pedido)
  destino.searchParams.set('motivo', motivo)

  const r = NextResponse.redirect(destino)
  // Cookie ilegível ou vencido não deve voltar no próximo request.
  if (apagarCookie && req.cookies.has(NOME_COOKIE)) r.cookies.delete(NOME_COOKIE)
  return r
}

/**
 * Token do HUBBI na URL de uma tela: leva ao `/login`, que faz a troca pela
 * sessão (`POST /api/auth/hub`) e volta à tela pedida — sem o token.
 *
 * A troca não acontece aqui porque o uso único precisa de estado num processo
 * só, e o middleware roda no Edge. Aqui só se confere a ASSINATURA da sessão.
 */
function levarTokenAoLogin(req: NextRequest, token: string): NextResponse {
  const resto = new URLSearchParams(req.nextUrl.searchParams)
  resto.delete('sso_token')
  const consulta = resto.toString()
  const pedido = `${req.nextUrl.pathname}${consulta ? `?${consulta}` : ''}`

  const destino = new URL('/login', req.url)
  destino.searchParams.set('sso_token', token)
  if (pedido !== '/') destino.searchParams.set('destino', pedido)
  return NextResponse.redirect(destino)
}

type Identidade = { email: string; sessao: number; via?: 'hub'; nome?: string }

/**
 * Deixa passar com a identidade conferida nos cabeçalhos da requisição.
 */
function seguir(req: NextRequest, id: Identidade): NextResponse {
  /**
   * A identidade viaja para as rotas em cabeçalho de request — é o que permite
   * o log dizer QUEM consultou, coisa que a credencial compartilhada nunca pôde.
   *
   * ⚠️ ATÉ AQUI VAI A AUTENTICAÇÃO, E SÓ ELA. A AUTORIZAÇÃO (esta pessoa pode
   * ver esta tela?) acontece no runtime Node, em `server/auth/acesso.ts`, porque
   * o Edge não fala com Postgres. Não é divisão de gosto: é a única possível
   * mantendo este arquivo como portão único.
   *
   * `x-caminho` existe por causa dessa divisão. Layout do Next não recebe a rota
   * pedida, e sem ela a checagem de acesso teria de ser repetida em cada uma das
   * 8 páginas — onde a página nova esqueceria, e o esquecimento apareceria como
   * gente vendo o que não devia, não como erro.
   */
  const cabecalhos = new Headers(req.headers)

  /**
   * ⚠️ APAGA ANTES DE ESCREVER. Sem isto, alguém manda
   * `x-usuario-email: chefe@sebratel.com.br` na própria requisição e o servidor
   * lê como identidade verificada.
   *
   * Os dois `set` abaixo já sobrescreveriam esses dois nomes (cabeçalho é
   * insensível a caixa), mas a limpeza cobre a família inteira: no dia em que
   * alguém ler `x-usuario-papel` sem lembrar de defini-lo aqui, o valor vem
   * daqui e não de fora.
   */
  for (const nome of [...req.headers.keys()]) {
    const n = nome.toLowerCase()
    if (n.startsWith('x-usuario-') || n === 'x-caminho') cabecalhos.delete(nome)
  }

  cabecalhos.set('x-usuario-email', id.email)
  // qual sessão (login) é esta — o runtime Node confere se foi derrubada
  // (sessoesAbertas.ts); o Edge não lê o arquivo. Na sessão do HUBBI é o
  // início dela, que faz o papel do `auth_time` do Google.
  cabecalhos.set('x-usuario-sessao', String(id.sessao))
  cabecalhos.set('x-caminho', req.nextUrl.pathname)
  if (id.via === 'hub') {
    // o layout usa para mostrar quem está logado sem o SDK do Firebase;
    // codificado porque cabeçalho não aceita acento
    cabecalhos.set('x-usuario-via', 'hub')
    cabecalhos.set('x-usuario-nome', encodeURIComponent(id.nome ?? id.email))
  }

  return NextResponse.next({ request: { headers: cabecalhos } })
}

/**
 * `frame-ancestors` só quando a entrada pelo HUBBI está configurada: sem as
 * variáveis HUB_*, nenhuma resposta muda.
 */
function comQuadros(r: NextResponse, hub: ConfigHub): NextResponse {
  if (hub.ligado) r.headers.set('content-security-policy', politicaQuadros(hub))
  return r
}

export async function middleware(req: NextRequest) {
  const hub = lerConfigHub()
  const firebaseOk = Boolean(process.env.FIREBASE_PROJECT_ID && process.env.ALLOWED_DOMAIN)

  // Com HUB_ONLY o Firebase não é usado, então a falta dele não fecha a porta.
  if (!firebaseOk && !hub.hubOnly) {
    return new NextResponse(
      'Dashboard sem autenticação configurada.\n' +
        'Defina FIREBASE_PROJECT_ID e ALLOWED_DOMAIN no ambiente e reinicie o servidor.\n' +
        '(Ver .env.example.)',
      { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }
    )
  }

  return comQuadros(await portao(req, hub), hub)
}

async function portao(req: NextRequest, hub: ConfigHub): Promise<NextResponse> {
  const caminho = req.nextUrl.pathname

  const tokenHub = req.nextUrl.searchParams.get('sso_token')
  if (hub.ligado && tokenHub && caminho !== '/login' && !ehChamadaDeDados(req)) {
    return levarTokenAoLogin(req, tokenHub)
  }

  if (ehPublica(caminho)) return NextResponse.next()

  /**
   * HUB_ONLY — ABA SOLTA. O cookie de sessão é do navegador inteiro, não da
   * aba: sem esta regra, quem abriu o dashboard pelo HUBBI poderia colar o
   * endereço numa aba nova e entrar com o mesmo cookie, fora do HUBBI.
   *
   * `Sec-Fetch-Dest: document` é navegação de TOPO (endereço digitado, F5 numa
   * aba, link aberto em aba nova). Dentro do iframe do HUBBI o valor é `iframe`;
   * as navegações internas do Next e as chamadas de dados são `empty`. Por isso
   * a regra fecha a aba solta sem atrapalhar o uso dentro do HUBBI.
   *
   * E quando o HUBBI abre o dashboard numa ABA NOVA (link http)? A primeira
   * navegação traz o `sso_token` e vai ao `/login` (pública); a troca devolve a
   * pessoa à tela por navegação interna do Next (`router.replace`), que não é
   * `document`. Um F5 nessa aba volta ao bloqueio — é o preço de o cookie ser
   * compartilhado. Mesma regra do Antifraude.
   *
   * O cookie NÃO é apagado aqui: ele é o da aba do HUBBI, que continua aberta.
   */
  if (hub.hubOnly && req.headers.get('sec-fetch-dest') === 'document') {
    return recusar(req, 'hub-only', false)
  }

  const token = req.cookies.get(NOME_COOKIE)?.value
  if (!token) return recusar(req, 'sem-sessao')

  // Sessão do HUBBI: assinatura (chave derivada do segredo), prazo e `via`.
  if (ehSessaoHub(token)) {
    const s = hub.ligado ? await conferirSessaoHub(token, hub) : null
    if (!s) return recusar(req, 'expirada')
    return seguir(req, { email: s.email, sessao: s.iat, via: 'hub', nome: s.nome })
  }

  // HUB_ONLY: o cookie do Google (sessão antiga, sem `via: 'hub'`) não vale mais.
  if (hub.hubOnly) return recusar(req, 'hub-only')

  let resultado
  try {
    resultado = await verificarIdToken(token)
  } catch (e) {
    // Só chega aqui por falha de INFRAESTRUTURA: sem nenhuma chave utilizável
    // em cache e sem conseguir buscar as do Google. Não é sessão inválida, e
    // tratá-la como tal mandaria para o login quem está com token bom.
    console.error(
      '[auth] não consegui verificar a sessão:',
      e instanceof Error ? e.message : String(e)
    )
    return NextResponse.json(
      { erro: 'não foi possível validar a sessão agora' },
      { status: 503, headers: { 'cache-control': 'no-store' } }
    )
  }

  if (!resultado.ok) return recusar(req, resultado.motivo)

  return seguir(req, { email: resultado.claims.email, sessao: resultado.claims.authTime })
}
