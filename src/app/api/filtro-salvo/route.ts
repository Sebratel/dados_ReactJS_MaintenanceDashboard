import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { exigirSessao } from '@/server/auth/guarda'
import { podeGravar } from '@/server/armazenamento'
import { removerFiltroSalvo, salvarFiltroSalvo } from '@/server/filtroSalvo'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * "Meu filtro" — cada pessoa grava e apaga SÓ O PRÓPRIO.
 *
 * O e-mail vem da sessão (cabeçalho escrito pelo middleware), nunca do corpo:
 * não há como salvar o filtro de outra pessoa por aqui. A leitura não tem rota
 * — o layout lê no servidor e entrega pronto, sem uma ida a mais na abertura.
 */

const SalvarSchema = z.object({ filtro: z.string().max(8000) })
const semCache = { 'cache-control': 'no-store' }

function erro(msg: string, status: number) {
  return NextResponse.json({ erro: msg }, { status, headers: semCache })
}

export async function PUT(req: NextRequest) {
  const guarda = await exigirSessao(req)
  if (!guarda.ok) return guarda.resposta

  let corpo
  try {
    corpo = SalvarSchema.parse(await req.json())
  } catch {
    return erro('pedido inválido', 400)
  }

  const gravavel = podeGravar()
  if (!gravavel.ok) return erro('o servidor não conseguiu gravar o filtro agora', 503)

  try {
    const filtro = salvarFiltroSalvo(guarda.acesso.email, corpo.filtro)
    return NextResponse.json({ filtro }, { headers: semCache })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (msg === 'nenhum filtro para salvar') return erro(msg, 400)
    console.error('[filtro-salvo] gravação falhou:', msg)
    return erro('o servidor não conseguiu gravar o filtro agora', 503)
  }
}

export async function DELETE(req: NextRequest) {
  const guarda = await exigirSessao(req)
  if (!guarda.ok) return guarda.resposta
  try {
    removerFiltroSalvo(guarda.acesso.email)
    return NextResponse.json({ filtro: null }, { headers: semCache })
  } catch (e) {
    console.error('[filtro-salvo] remoção falhou:', e instanceof Error ? e.message : String(e))
    return erro('o servidor não conseguiu remover o filtro agora', 503)
  }
}
