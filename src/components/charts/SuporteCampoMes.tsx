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
  rotuloValor,
} from '@/lib/tema'
import { fmtFracaoPct, fmtInt, fmtMesCurto } from '@/lib/formato'
import type { MesEntrada } from '@/server/indicadores/suporteCampo'

/**
 * Entrada pelo Suporte × encaminhado a campo, mês a mês.
 *
 * Barras EMPILHADAS porque as duas partes somam o total que entrou — a altura
 * da coluna é a demanda, a divisão é quem a tratou. A linha (eixo da direita)
 * é o % que foi a campo: é ela que responde a pergunta do painel, e o rótulo
 * em cada ponto tira o leitor da dependência da escala do segundo eixo.
 *
 * "Outros catálogos" só aparece se existir no recorte — senão seria uma
 * legenda para uma série vazia.
 */
export function SuporteCampoMes({ dados, altura }: { dados: MesEntrada[]; altura?: number }) {
  const option = useMemo(() => {
    const tk = lerTokens()
    const n = dados.length
    const temOutros = dados.some((d) => d.outros > 0)
    const barra = (nome: string, valores: number[], cor: string, topo: boolean) => ({
      name: nome,
      type: 'bar' as const,
      stack: 'entrada',
      yAxisIndex: 0,
      data: valores,
      itemStyle: { color: cor, ...(topo ? { borderRadius: MARCA.barraTopo4px } : {}) },
      ...rotuloValor({
        n,
        formatter: (p) => (p.value ? fmtInt(p.value) : ''),
        cor: tk.textPrimary,
        position: 'inside',
      }),
    })
    return {
      grid: baseGrid(tk, { top: 44, right: 8 }),
      tooltip: baseTooltip(tk, {
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `${tk.textMuted}14` } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = dados[ps[0]?.dataIndex ?? 0]
          if (!d) return ''
          return `<b>${fmtMesCurto(`${d.mes}-01`)}</b><br/>
            Entraram <b>${fmtInt(d.total)}</b><br/>
            Tratados no Suporte <b>${fmtInt(d.suporte)}</b><br/>
            Foram a campo <b>${fmtInt(d.campo)}</b> (${fmtFracaoPct(d.pctCampo, 1)})
            ${d.outros ? `<br/><span style="color:${tk.textMuted}">outros catálogos ${fmtInt(d.outros)}</span>` : ''}`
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
      xAxis: baseEixoCategoria(tk, { data: dados.map((d) => fmtMesCurto(`${d.mes}-01`)) }),
      yAxis: [
        baseEixoValor(tk, { splitLine: { show: false } }),
        baseEixoValor(tk, {
          splitLine: { show: false },
          min: 0,
          max: 1,
          axisLabel: { color: tk.textMuted, fontSize: 11, formatter: (v: number) => fmtFracaoPct(v, 0) },
        }),
      ],
      series: [
        barra('Tratados no Suporte', dados.map((d) => d.suporte), tk.series[0]!, false),
        barra('Foram a campo', dados.map((d) => d.campo), tk.series[1]!, !temOutros),
        ...(temOutros ? [barra('Outros catálogos', dados.map((d) => d.outros), tk.textMuted, true)] : []),
        {
          name: '% a campo',
          type: 'line' as const,
          yAxisIndex: 1,
          data: dados.map((d) => d.pctCampo),
          lineStyle: { width: MARCA.larguraLinha, color: tk.textPrimary },
          itemStyle: { color: tk.textPrimary },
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
      aria-label="Reparos que entraram pelo Suporte por mês: tratados no Suporte e encaminhados a campo, com o percentual que foi a campo"
    />
  )
}
