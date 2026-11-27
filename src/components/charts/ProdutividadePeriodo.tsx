'use client'

import { useMemo } from 'react'
import { Chart } from './Chart'
import {
  lerTokens,
  MARCA,
  baseEixoCategoria,
  baseEixoValor,
  baseGrid,
  baseTooltip,
  gradienteColuna,
  rotuloValor,
} from '@/lib/tema'
import { fmtFracaoPct, fmtInt } from '@/lib/formato'

export type PontoProdutividadePeriodo = {
  rotulo: string
  produtivo: number
  improdutivo: number
  semAcao: number
  assertividadeCampo: number | null
}

/**
 * Visitas produtivas (barra) e assertividade de campo (linha) por período —
 * Executivo, pedido da Manutenção em 25/11/2026: "produtividade em
 * quantidade/mês e assertividade em percentual/mês".
 *
 * Mesmo desenho do volume sobre a base: rótulo dentro da barra e na linha,
 * para o leitor ler o número e não depender da escala do segundo eixo.
 */
export function ProdutividadePeriodo({ dados, altura }: { dados: PontoProdutividadePeriodo[]; altura?: number }) {
  const option = useMemo(() => {
    const tk = lerTokens()
    const n = dados.length
    return {
      grid: baseGrid(tk, { top: 44, right: 8 }),
      tooltip: baseTooltip(tk, {
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `${tk.textMuted}14` } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = dados[ps[0]?.dataIndex ?? 0]
          if (!d) return ''
          return `<b>${d.rotulo}</b><br/>
            Produtivas <b>${fmtInt(d.produtivo)}</b><br/>
            Improdutivas <b>${fmtInt(d.improdutivo)}</b><br/>
            Assertividade de campo <b>${fmtFracaoPct(d.assertividadeCampo, 1)}</b><br/>
            <span style="color:${tk.textMuted}">sem ação ${fmtInt(d.semAcao)} (fora da assertividade de campo)</span>`
        },
      }),
      legend: {
        show: true,
        top: 0,
        right: 0,
        itemWidth: 10,
        itemHeight: 10,
        itemGap: 14,
        icon: 'roundRect',
        textStyle: { color: tk.textSecondary, fontSize: 11 },
      },
      xAxis: baseEixoCategoria(tk, { data: dados.map((d) => d.rotulo) }),
      yAxis: [
        baseEixoValor(tk, { splitLine: { show: false } }),
        baseEixoValor(tk, {
          splitLine: { show: false },
          axisLabel: { color: tk.textMuted, fontSize: 11, formatter: (v: number) => fmtFracaoPct(v, 0) },
        }),
      ],
      series: [
        {
          name: 'Visitas produtivas',
          type: 'bar' as const,
          yAxisIndex: 0,
          data: dados.map((d) => d.produtivo),
          itemStyle: { color: gradienteColuna(tk), borderRadius: MARCA.barraTopo4px },
          ...rotuloValor({
            n,
            formatter: (p) => fmtInt(p.value),
            cor: tk.textPrimary,
            position: 'insideTop',
            distancia: 6,
          }),
        },
        {
          name: 'Assertividade de campo',
          type: 'line' as const,
          yAxisIndex: 1,
          connectNulls: false,
          data: dados.map((d) => d.assertividadeCampo),
          lineStyle: { width: MARCA.larguraLinha, color: tk.series[1] },
          itemStyle: { color: tk.series[1] },
          symbolSize: MARCA.tamanhoMarcador,
          ...rotuloValor({
            n,
            formatter: (p) => (p.value === null ? '' : fmtFracaoPct(p.value, 1)),
            cor: tk.textPrimary,
            distancia: 8,
          }),
        },
      ],
    }
  }, [dados])

  return (
    <Chart
      option={option}
      altura={altura}
      aria-label="Visitas produtivas por período, com a assertividade de campo"
    />
  )
}
