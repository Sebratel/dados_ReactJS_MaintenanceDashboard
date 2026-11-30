import { ARQUIVO_SESSOES, gravarJson, lerJson } from '@/server/armazenamento'

/**
 * Sessões abertas e "Derrubar" — o mesmo que a Configurações da Instalação
 * oferece (pedido de 30/11/2026).
 *
 * ── O QUE É UMA SESSÃO AQUI ─────────────────────────────────────────────────
 *
 * O dashboard não tem sessão no servidor: o cookie é o próprio ID token do
 * Google, renovado pelo navegador a cada ~1 h (ver server/auth/sessao.ts). O que
 * identifica "este login neste navegador" é o par e-mail + `auth_time` — o
 * momento do login no Google, que a renovação NÃO muda. Login novo (popup de
 * novo), sessão nova.
 *
 * O registro nasce no POST de /api/auth/sessao (login e cada renovação) e o
 * "último uso" é tocado pelas páginas e rotas de dados, no máximo uma gravação
 * por minuto por sessão.
 *
 * ── DERRUBAR ────────────────────────────────────────────────────────────────
 *
 * Marca a sessão como derrubada. Daí em diante a próxima tela ou dado que ela
 * pedir é recusado (PaginaProtegida e `exigirSessao`), a renovação do token
 * também, e o navegador vai ao login com o aviso. Entrar de novo pelo Google
 * gera outro `auth_time` — outra sessão — e passa.
 *
 * ⚠️ DERRUBAR NÃO É BLOQUEAR. Qualquer conta do domínio entra (como
 * visualizador). Para tirar o que a pessoa vê, o caminho continua sendo o
 * papel e o acesso por tela.
 *
 * Tudo em arquivo JSON no volume, como o resto da configuração. Volume
 * ilegível: ninguém aparece como derrubado e o dashboard segue abrindo.
 */

type Registro = {
  email: string
  authTime: number
  ip: string
  /** ISO */
  inicio: string
  /** ISO */
  ultimoUso: string
  /** vencimento do token atual, segundos desde a época */
  vence: number
}

type Arquivo = {
  sessoes: Record<string, Registro>
  derrubadas: Record<string, { em: string; por: string }>
}

/** registro de sessão fechada some depois disto */
const GUARDA_SESSAO_S = 7 * 86_400
/** a marca de derrubada vale enquanto a sessão poderia ser renovada */
const GUARDA_DERRUBADA_S = 180 * 86_400
/** "último uso" grava no máximo uma vez por minuto por sessão */
const INTERVALO_TOQUE_MS = 60_000

export const idSessao = (email: string, authTime: number) =>
  `${email.trim().toLowerCase()}|${authTime}`

function ler(): Arquivo {
  // padrão NOVO a cada leitura: um objeto compartilhado seria alterado por
  // quem grava e "lembraria" sessões de um arquivo que nem existe
  const d = lerJson<Partial<Arquivo>>(ARQUIVO_SESSOES(), {})
  return { sessoes: d.sessoes ?? {}, derrubadas: d.derrubadas ?? {} }
}

function gravar(d: Arquivo): void {
  const agora = Math.floor(Date.now() / 1000)
  for (const [id, s] of Object.entries(d.sessoes)) {
    if (s.vence < agora - GUARDA_SESSAO_S) delete d.sessoes[id]
  }
  for (const [id, m] of Object.entries(d.derrubadas)) {
    if (Date.parse(m.em) / 1000 < agora - GUARDA_DERRUBADA_S) delete d.derrubadas[id]
  }
  gravarJson(ARQUIVO_SESSOES(), d)
}

/** IP de quem pediu: o proxy de produção põe o original em x-forwarded-for. */
export function ipDe(h: { get(nome: string): string | null }): string {
  return (
    h.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    h.get('x-real-ip')?.trim() ||
    ''
  )
}

/** A sessão foi derrubada? Sem `authTime` (token antigo), nunca. */
export function sessaoDerrubada(email: string, authTime: number): boolean {
  if (!email || !authTime) return false
  return idSessao(email, authTime) in ler().derrubadas
}

/** Login ou renovação do token: cria ou atualiza o registro. */
export function registrarSessao(r: { email: string; authTime: number; ip: string; vence: number }): void {
  if (!r.authTime) return
  try {
    const d = ler()
    const id = idSessao(r.email, r.authTime)
    const agora = new Date().toISOString()
    d.sessoes[id] = {
      email: r.email.trim().toLowerCase(),
      authTime: r.authTime,
      ip: r.ip || d.sessoes[id]?.ip || '',
      inicio: d.sessoes[id]?.inicio ?? new Date(r.authTime * 1000).toISOString(),
      ultimoUso: agora,
      vence: r.vence,
    }
    gravar(d)
    ultimoToque.set(id, Date.now())
  } catch (e) {
    // registro é acessório: falhar aqui não pode impedir o login
    console.warn('[sessoes] não consegui registrar:', e instanceof Error ? e.message : String(e))
  }
}

const ultimoToque = new Map<string, number>()

/** Uso de página ou dado: atualiza "último uso" (e o IP), com folga de 1 min. */
export function tocarSessao(email: string, authTime: number, ip: string): void {
  if (!email || !authTime) return
  const id = idSessao(email, authTime)
  const agora = Date.now()
  if (agora - (ultimoToque.get(id) ?? 0) < INTERVALO_TOQUE_MS) return
  ultimoToque.set(id, agora)
  try {
    const d = ler()
    const s = d.sessoes[id]
    // sessão sem registro (aberta antes desta versão): nasce na próxima
    // renovação do token, que traz o vencimento
    if (!s) return
    s.ultimoUso = new Date(agora).toISOString()
    if (ip) s.ip = ip
    gravar(d)
  } catch (e) {
    console.warn('[sessoes] não consegui tocar:', e instanceof Error ? e.message : String(e))
  }
}

export type SessaoAberta = Registro & { id: string }

/** Abertas = token ainda válido. Fechou o navegador, some em até ~1 h. */
export function listarSessoesAbertas(): SessaoAberta[] {
  const agora = Math.floor(Date.now() / 1000)
  const d = ler()
  return Object.entries(d.sessoes)
    .filter(([id, s]) => s.vence > agora && !(id in d.derrubadas))
    .map(([id, s]) => ({ ...s, id }))
    .sort((a, b) => b.ultimoUso.localeCompare(a.ultimoUso))
}

/** Devolve o registro derrubado (para o histórico), ou null se não existe. */
export function derrubarSessao(id: string, porQuem: string): Registro | null {
  const d = ler()
  const s = d.sessoes[id]
  if (!s) return null
  d.derrubadas[id] = { em: new Date().toISOString(), por: porQuem }
  gravar(d)
  return s
}
