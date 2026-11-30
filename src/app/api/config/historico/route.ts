import { NextResponse, type NextRequest } from 'next/server'
import { exigirAdmin } from '@/server/auth/guarda'
import { listarEventos } from '@/server/historicoConfig'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Histórico de alterações da Configurações — só administradores. */
export async function GET(req: NextRequest) {
  const guarda = await exigirAdmin(req)
  if (!guarda.ok) return guarda.resposta
  const email = req.nextUrl.searchParams.get('email')
  return NextResponse.json({ eventos: listarEventos(email) }, { headers: { 'cache-control': 'no-store' } })
}
