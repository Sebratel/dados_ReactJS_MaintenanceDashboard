'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Icone } from './Icone'

/**
 * Atalho para o painel "… sobre a base de clientes" do Executivo, com a
 * métrica certa já escolhida.
 *
 * ⚠️ EXISTE PARA NÃO DUPLICAR O CÁLCULO DO COEFICIENTE.
 *
 * A alternativa seria repetir o painel "volume × base de clientes" dentro de
 * Preventivos e Recorrência — e é exatamente isso que o Power BI faz. O preço
 * aparece lá: a tela de Recorrência dele exibe 2.358 clientes com coeficiente
 * 2,82%, que é o coeficiente da tela de Campo (2.358 ÷ 87.218 dá 2,70%). Duas
 * telas discordando sobre a mesma conta, sem ninguém perceber.
 *
 * Até 30/11/2026 apontava para a tela Histórico, que saiu: o Executivo já tinha
 * o mesmo painel, com as mesmas métricas e mais o Total.
 *
 * A QUERY INTEIRA VAI JUNTO: quem filtrou Canoas e setembro chega no Executivo
 * com Canoas e setembro. O tipo da métrica é literal (e não importado de
 * `server/`) porque este é componente de cliente.
 */
export function LinkSobreBase({
  metrica,
  rotulo = '% sobre a base',
}: {
  metrica: 'entrantes' | 'clientes' | 'preventivas' | 'total'
  rotulo?: string
}) {
  const sp = useSearchParams()
  const q = new URLSearchParams(sp.toString())
  q.set('metrica', metrica)

  return (
    <Link
      href={`/?${q.toString()}`}
      title="Abre no Executivo esta métrica sobre a base de clientes, com o recorte atual"
      className="btn-cab"
    >
      {rotulo}
      <Icone nome="externo" tamanho={11} />
    </Link>
  )
}
