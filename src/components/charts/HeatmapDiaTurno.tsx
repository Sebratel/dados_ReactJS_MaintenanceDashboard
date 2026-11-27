'use client'

import { useMemo } from 'react'
import { Chart } from './Chart'
import { lerTokens } from '@/lib/tema'
import { montarOpcaoHeatmap } from '@/lib/heatmapOpcao'
import type { CelulaHeatmap } from '@/server/indicadores/heatmap'

export { FAIXAS_MTTR, faixaMttr } from '@/lib/heatmapOpcao'

/**
 * Matriz dia da semana × turno.
 *
 * O componente ficou fino de propósito: toda a montagem da opção mora em
 * `@/lib/heatmapOpcao`, que é módulo puro e por isso pode ser conferido fora do
 * navegador (`scripts/verificar-heatmap.mjs`). O motivo está escrito lá — um
 * defeito de opção inválida derrubou esta tela sem que nada no servidor
 * acusasse, porque o erro só nasce depois da hidratação.
 */
export function HeatmapDiaTurno({
  dados,
  metrica = 'protocolos',
  altura,
  selecionada = null,
  aoClicar,
}: {
  dados: CelulaHeatmap[]
  metrica?: 'protocolos' | 'mttr'
  altura?: number
  /** célula em foco (turno 1–4, ordem natural) */
  selecionada?: { dia: number; turno: number } | null
  /** clique numa célula; recebe dia (0 = DOM) e turno (1–4) */
  aoClicar?: (dia: number, turno: number) => void
}) {
  const option = useMemo(
    () => montarOpcaoHeatmap({ dados, metrica, tk: lerTokens(), selecionada }),
    [dados, metrica, selecionada]
  )

  return (
    <Chart
      option={option}
      altura={altura}
      aria-label={`Matriz de ${metrica === 'mttr' ? 'MTTR médio' : 'protocolos abertos'} por dia da semana e turno`}
      aoClicar={
        aoClicar
          ? (i) => {
              // o dataIndex segue a ordem de `dados` (montarOpcaoHeatmap mapeia 1:1)
              const c = dados[i]
              if (c) aoClicar(c.diaSemana, Number(c.turno.charAt(0)))
            }
          : undefined
      }
    />
  )
}
