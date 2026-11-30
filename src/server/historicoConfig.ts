import { ARQUIVO_HISTORICO, gravarJson, lerJson } from '@/server/armazenamento'

/**
 * Histórico de alterações da Configurações — quem mudou o quê, e quando.
 *
 * Mesmo papel do "Histórico" da Instalação (pedido de 30/11/2026): papel de
 * usuário, acesso por tela, provedor de IA e sessões derrubadas. A chave de IA
 * NUNCA entra no texto — só que foi trocada.
 *
 * Arquivo no volume, mais novo primeiro, guardando os últimos 1.000 eventos;
 * a tela mostra 200. Falhar ao registrar não desfaz a alteração: o log do
 * servidor continua com a linha `[config/...] alterado por`.
 */

export type EventoConfig = {
  /** ISO */
  quando: string
  quem: string
  /** e-mail afetado, quando há um — é por ele (ou por `quem`) que se filtra */
  alvo: string | null
  texto: string
}

const LIMITE = 1000

export function registrarEventos(quem: string, eventos: { texto: string; alvo?: string | null }[]): void {
  if (!eventos.length) return
  try {
    const atual = lerJson<EventoConfig[]>(ARQUIVO_HISTORICO(), [])
    const quando = new Date().toISOString()
    const novos = eventos.map((e) => ({ quando, quem, alvo: e.alvo ?? null, texto: e.texto }))
    gravarJson(ARQUIVO_HISTORICO(), [...novos, ...(Array.isArray(atual) ? atual : [])].slice(0, LIMITE))
  } catch (e) {
    console.warn('[historico-config] não consegui registrar:', e instanceof Error ? e.message : String(e))
  }
}

export function listarEventos(email?: string | null, limite = 200): EventoConfig[] {
  const todos = lerJson<EventoConfig[]>(ARQUIVO_HISTORICO(), [])
  const lista = Array.isArray(todos) ? todos : []
  const alvo = email?.trim().toLowerCase()
  return (alvo ? lista.filter((e) => e.quem === alvo || e.alvo === alvo) : lista).slice(0, limite)
}

type FotoAcesso = {
  usuarios: { email: string; papel: string }[]
  telas: { tela: string; modo: 'todos' | 'lista'; emails: string[] }[]
}

const PAPEL: Record<string, string> = { admin: 'administrador', viewer: 'visualizador' }
const papelDe = (p: string | undefined) => (p ? (PAPEL[p] ?? p) : 'sem papel (visualizador)')

/**
 * O que mudou entre duas fotos do acesso, em frases — comparando o ANTES e o
 * DEPOIS gravados, e não o pedido: assim o histórico diz o que de fato valeu
 * (a gravação normaliza e-mails, ignora repetidos etc.).
 */
export function descreverMudancasAcesso(
  antes: FotoAcesso,
  depois: FotoAcesso,
  rotuloTela: (id: string) => string
): { texto: string; alvo: string | null }[] {
  const out: { texto: string; alvo: string | null }[] = []
  const pa = new Map(antes.usuarios.map((u) => [u.email, u.papel]))
  const pd = new Map(depois.usuarios.map((u) => [u.email, u.papel]))

  for (const email of new Set([...pa.keys(), ...pd.keys()])) {
    const a = pa.get(email)
    const d = pd.get(email)
    if (a === d) continue
    out.push({
      texto: d
        ? `mudou o papel de ${email} (${papelDe(a)} → ${papelDe(d)})`
        : `removeu ${email} da lista de usuários (era ${papelDe(a)})`,
      alvo: email,
    })
  }

  const ta = new Map(antes.telas.map((t) => [t.tela, t]))
  for (const t of depois.telas) {
    const a = ta.get(t.tela)
    const modoA = a?.modo ?? 'todos'
    const emailsA = new Set(a?.emails ?? [])
    const emailsD = new Set(t.emails)
    const nome = rotuloTela(t.tela)
    if (modoA !== t.modo) {
      out.push({
        texto: `mudou o acesso à tela ${nome} (${modoA === 'todos' ? 'todos' : 'só a lista'} → ${t.modo === 'todos' ? 'todos' : 'só a lista'})`,
        alvo: null,
      })
    }
    for (const e of emailsD) {
      if (!emailsA.has(e)) out.push({ texto: `deu acesso à tela ${nome} para ${e}`, alvo: e })
    }
    for (const e of emailsA) {
      if (!emailsD.has(e)) out.push({ texto: `tirou ${e} da lista da tela ${nome}`, alvo: e })
    }
  }
  return out
}
