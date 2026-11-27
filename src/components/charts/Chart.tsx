'use client'

import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import {
  BarChart,
  LineChart,
  HeatmapChart,
  CustomChart,
  ScatterChart,
  PieChart,
} from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  VisualMapComponent,
  GraphicComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

/**
 * Registro modular do ECharts — só o que usamos entra no bundle.
 * Canvas em vez de SVG: séries diárias de um ano com múltiplas séries
 * degradam em SVG (foi um dos motivos de escolher ECharts sobre Recharts).
 */
echarts.use([
  BarChart,
  LineChart,
  HeatmapChart,
  CustomChart,
  // os pontos clicáveis da curva de 48h (Predições). Série que não está aqui
  // é IGNORADA em silêncio — sem erro, o gráfico só não a desenha
  ScatterChart,
  // a rosca do motivo do agendamento (Tempos)
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  MarkPointComponent,
  VisualMapComponent,
  GraphicComponent,
  CanvasRenderer,
])

export type ChartProps = {
  option: echarts.EChartsCoreOption
  /**
   * Altura fixa em px. SEM ELA o gráfico preenche o corpo do card, e quem
   * decide a altura é o card (`classe` do Painel, calculada pela área útil da
   * tela). Altura fixa fica para card `v-auto`, que não tem altura própria.
   */
  altura?: number
  /**
   * Piso quando o gráfico preenche o card: abaixo disto ele não encolhe, e o
   * corpo do card rola. É o caso dos rankings, cuja altura legível depende do
   * número de barras — 30 técnicos não cabem em 250px, e espremer a barra a
   * 3px seria pior que rolar.
   */
  alturaMinima?: number
  className?: string
  'aria-label'?: string
  /**
   * Clique numa marca da série. Recebe o `dataIndex` — quem chama traduz para
   * o seu domínio, porque só ele sabe a ordem em que montou os dados.
   * `seriesIndex` separa as séries quando há mais de uma clicável.
   */
  aoClicar?: (dataIndex: number, seriesIndex?: number) => void
}

export function Chart({
  option,
  altura,
  alturaMinima = 160,
  className,
  aoClicar,
  ...rest
}: ChartProps) {
  const ref = useRef<HTMLDivElement>(null)
  const inst = useRef<echarts.ECharts | null>(null)

  /**
   * O callback vive numa ref, e não nas dependências do efeito de init.
   *
   * O efeito que cria a instância roda UMA vez (deps `[]`) — é ele que registra
   * o `on('click')`. Se o handler entrasse ali direto, ele congelaria na
   * primeira renderização e passaria a clicar com `searchParams` velho: o
   * segundo clique desfaria o primeiro em vez de somar. Pôr `aoClicar` nas deps
   * resolveria o congelamento e criaria outro problema — recriar o gráfico a
   * cada render, perdendo zoom, hover e animação.
   */
  const aoClicarRef = useRef(aoClicar)
  aoClicarRef.current = aoClicar

  useEffect(() => {
    if (!ref.current) return
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' })
    inst.current = chart

    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(ref.current)

    chart.on('click', (p) => {
      const { dataIndex: i, seriesIndex } = p as { dataIndex?: number; seriesIndex?: number }
      if (typeof i === 'number') aoClicarRef.current?.(i, seriesIndex)
    })

    return () => {
      ro.disconnect()
      chart.dispose()
      inst.current = null
    }
  }, [])

  useEffect(() => {
    // notMerge: true — evita séries fantasma quando o filtro reduz o dataset
    inst.current?.setOption(option, { notMerge: true })
  }, [option])

  return (
    <div
      ref={ref}
      role="img"
      className={className}
      style={{
        ...(altura === undefined
          ? { flex: '1 0 auto', height: 0, minHeight: alturaMinima }
          : { height: altura, flex: 'none' }),
        width: '100%',
        cursor: aoClicar ? 'pointer' : undefined,
      }}
      {...rest}
    />
  )
}
