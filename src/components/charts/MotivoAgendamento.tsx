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
  type TokensTema,
} from '@/lib/tema'
import { fmtFracaoPct, fmtHoras, fmtInt } from '@/lib/formato'

export type FatiaMotivo = {
  rotulo: string
  protocolos: number
  mttrHoras: number | null
}

/** opacidade das marcas que NÃO estão em foco quando há um motivo clicado */
const APAGADO = 0.3

/**
 * Cor da rosca: dourado e vinho, como a rosca de prazo da Instalação. "A
 * pedido" em vinho (e não no laranja da série 2) para não se confundir com a
 * linha do MTTR no gráfico ao lado. "Sem informação" é cinza de propósito: é
 * ausência de dado, não uma terceira categoria que mereça cor de série.
 */
function corDoMotivo(tk: TokensTema, rotulo: string) {
  if (/sem informa/i.test(rotulo)) return tk.axis
  if (/pedido/i.test(rotulo)) return tk.brand
  return tk.series[0]!
}

/**
 * Reparos (barra) × MTTR (linha) por motivo do agendamento — a forma do BI da
 * Manutenção. Eixo duplo pelo mesmo motivo do `VolumeComCoeficiente`: a
 * leitura é pelo rótulo de cada marca, não pela altura relativa.
 */
export function VolumeMttrMotivo({
  dados,
  selecionado,
  aoClicar,
}: {
  dados: FatiaMotivo[]
  selecionado: string | null
  aoClicar?: (rotulo: string) => void
}) {
  const option = useMemo(() => {
    const tk = lerTokens()
    const maxVol = Math.max(1, ...dados.map((d) => d.protocolos))
    const apagar = (r: string) => (selecionado && selecionado !== r ? APAGADO : 1)

    return {
      grid: baseGrid(tk, { top: 44, right: 8 }),
      tooltip: baseTooltip(tk, {
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: `${tk.textMuted}14` } },
        formatter: (ps: { dataIndex: number }[]) => {
          const d = dados[ps[0]?.dataIndex ?? 0]
          if (!d) return ''
          return `<b>${d.rotulo}</b><br/>Reparos <b>${fmtInt(d.protocolos)}</b><br/>MTTR <b>${fmtHoras(d.mttrHoras)}</b>`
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
          axisLabel: { color: tk.textMuted, fontSize: 11, formatter: (v: number) => `${v} h` },
        }),
      ],
      series: [
        {
          name: 'Reparos',
          type: 'bar' as const,
          yAxisIndex: 0,
          barMaxWidth: 90,
          data: dados.map((d) => ({
            value: d.protocolos,
            itemStyle: { opacity: apagar(d.rotulo) },
            // barra baixa demais para o número caber dentro: rótulo em cima
            label: d.protocolos < maxVol * 0.12 ? { position: 'top' } : undefined,
          })),
          itemStyle: { color: gradienteColuna(tk), borderRadius: MARCA.barraTopo4px },
          // na BASE da barra: a linha do MTTR passa perto do topo, e o rótulo
          // dela (com caixa) cobria o número em 'insideTop' (ver `rotuloValor`)
          label: {
            show: true,
            position: 'insideBottom',
            distance: 6,
            color: tk.textPrimary,
            fontSize: 11,
            fontWeight: 600,
            formatter: (p: { value: number }) => fmtInt(p.value),
          },
        },
        {
          name: 'MTTR',
          type: 'line' as const,
          yAxisIndex: 1,
          data: dados.map((d) => ({
            value: d.mttrHoras,
            itemStyle: { opacity: apagar(d.rotulo) },
          })),
          lineStyle: { width: MARCA.larguraLinha, color: tk.series[1] },
          itemStyle: { color: tk.series[1] },
          symbolSize: MARCA.tamanhoMarcador,
          label: {
            show: true,
            position: 'top',
            distance: 8,
            color: tk.textPrimary,
            fontSize: 11,
            fontWeight: 600,
            backgroundColor: tk.surface,
            borderColor: tk.series[1],
            borderWidth: 1,
            borderRadius: 4,
            padding: [2, 5],
            formatter: (p: { value: number | null }) => (p.value === null ? '' : fmtHoras(p.value)),
          },
        },
      ],
    }
  }, [dados, selecionado])

  return (
    <Chart
      option={option}
      alturaMinima={120}
      aria-label="Reparos e MTTR por motivo do agendamento"
      aoClicar={aoClicar ? (i) => dados[i] && aoClicar(dados[i]!.rotulo) : undefined}
    />
  )
}

/** Participação de cada motivo no total de reparos, com o total no centro. */
export function RoscaMotivo({
  dados,
  selecionado,
  aoClicar,
}: {
  dados: FatiaMotivo[]
  selecionado: string | null
  aoClicar?: (rotulo: string) => void
}) {
  const option = useMemo(() => {
    const tk = lerTokens()
    const total = dados.reduce((s, d) => s + d.protocolos, 0)
    const share = (n: number) => (total ? n / total : 0)

    return {
      tooltip: baseTooltip(tk, {
        trigger: 'item',
        formatter: (p: { dataIndex: number }) => {
          const d = dados[p.dataIndex]
          if (!d) return ''
          return `<b>${d.rotulo}</b><br/>${fmtInt(d.protocolos)} reparos · <b>${fmtFracaoPct(share(d.protocolos), 1)}</b>`
        },
      }),
      legend: {
        show: true,
        orient: 'horizontal' as const,
        left: 0,
        top: 0,
        itemWidth: 10,
        itemHeight: 10,
        itemGap: 14,
        icon: 'roundRect',
        textStyle: { color: tk.textSecondary, fontSize: 11 },
        formatter: (nome: string) => {
          const d = dados.find((x) => x.rotulo === nome)
          return d ? `${nome} · ${fmtInt(d.protocolos)} (${fmtFracaoPct(share(d.protocolos), 1)})` : nome
        },
        // a legenda é texto, não filtro: o clique nela esconderia a fatia e
        // mudaria o total do centro sem mexer na lista de protocolos
        selectedMode: false,
      },
      graphic: [
        {
          type: 'text',
          left: 'center',
          top: 'middle',
          // desce junto com o centro da rosca (55%), que abre espaço p/ a legenda
          y: 10,
          style: {
            text: `{n|${fmtInt(total)}}\n{t|TOTAL}`,
            align: 'center',
            verticalAlign: 'middle',
            rich: {
              n: { fill: tk.textPrimary, fontSize: 20, fontWeight: 700, lineHeight: 26 },
              t: { fill: tk.textMuted, fontSize: 10, fontWeight: 600, lineHeight: 14 },
            },
          },
        },
      ],
      series: [
        {
          type: 'pie' as const,
          radius: ['62%', '86%'],
          center: ['50%', '55%'],
          avoidLabelOverlap: true,
          label: { show: false },
          labelLine: { show: false },
          itemStyle: { borderColor: tk.surface, borderWidth: MARCA.vaoSuperficie },
          emphasis: { scale: true, scaleSize: 4 },
          data: dados.map((d) => ({
            name: d.rotulo,
            value: d.protocolos,
            itemStyle: {
              color: corDoMotivo(tk, d.rotulo),
              opacity: selecionado && selecionado !== d.rotulo ? APAGADO : 1,
            },
          })),
        },
      ],
    }
  }, [dados, selecionado])

  return (
    <Chart
      option={option}
      alturaMinima={120}
      aria-label="Participação de cada motivo do agendamento no total de reparos"
      aoClicar={aoClicar ? (i) => dados[i] && aoClicar(dados[i]!.rotulo) : undefined}
    />
  )
}
