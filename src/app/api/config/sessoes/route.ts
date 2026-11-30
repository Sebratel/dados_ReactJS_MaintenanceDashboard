import { NextResponse, type NextRequest } from 'next/server'
import { exigirAdmin } from '@/server/auth/guarda'
import { derrubarSessao, idSessao, listarSessoesAbertas } from '@/server/auth/sessoesAbertas'
import { registrarEventos } from '@/server/historicoConfig'
import { podeGravar } from '@/server/armazenamento'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Sessões abertas — só administradores. Ver server/auth/sessoesAbertas.ts para
 * o que é uma sessão e o que "derrubar" faz (e não faz).
 */
const semCache = { 'cache-control': 'no-store' }

/** A sessão de quem está pedindo: a tela marca "esta sessão" e não deixa derrubá-la. */
function minhaSessao(req: NextRequest, email: string): string {
  return idSessao(email, Number(req.headers.get('x-usuario-sessao') ?? 0) || 0)
}

export async function GET(req: NextRequest) {
  const guarda = await exigirAdmin(req)
  if (!guarda.ok) return guarda.resposta
  return NextResponse.json(
    { sessoes: listarSessoesAbertas(), minha: minhaSessao(req, guarda.acesso.email) },
    { headers: semCache }
  )
}

export async function DELETE(req: NextRequest) {
  const guarda = await exigirAdmin(req)
  if (!guarda.ok) return guarda.resposta

  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!id) return NextResponse.json({ erro: 'sessão não informada' }, { status: 400, headers: semCache })
  if (id === minhaSessao(req, guarda.acesso.email)) {
    return NextResponse.json(
      { erro: 'esta é a sua própria sessão — para sair, use Sair no menu' },
      { status: 400, headers: semCache }
    )
  }
  if (!podeGravar().ok) {
    return NextResponse.json({ erro: 'o servidor não conseguiu gravar agora' }, { status: 503, headers: semCache })
  }

  const s = derrubarSessao(id, guarda.acesso.email)
  if (!s) return NextResponse.json({ erro: 'sessão não encontrada' }, { status: 404, headers: semCache })

  const login = new Date(s.authTime * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })
  registrarEventos(guarda.acesso.email, [
    { texto: `derrubou a sessão de ${s.email} (login de ${login}${s.ip ? `, IP ${s.ip}` : ''})`, alvo: s.email },
  ])
  console.info(`[config/sessoes] ${guarda.acesso.email} derrubou a sessão de ${s.email}`)

  return NextResponse.json(
    { sessoes: listarSessoesAbertas(), minha: minhaSessao(req, guarda.acesso.email) },
    { headers: semCache }
  )
}
