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
  /**
   * Clique no RÓTULO de um eixo de categoria (o nome do técnico, por exemplo).
   * Só dispara se a opção do eixo tiver `triggerEvent: true`. Recebe o texto
   * exibido; quem chama traduz de volta para o seu dado.
   */
  aoClicarEixo?: (valor: string) => void
  /**
   * Clique em QUALQUER ponto da coluna de uma categoria do eixo X, não só na
   * marca — para barra fina e ponto de linha, que são alvos pequenos demais
   * (pedido de 09/12/2026). Recebe o índice da categoria. O clique que cai
   * numa marca continua indo para `aoClicar`.
   */
  aoClicarColuna?: (indice: number) => void
}

export function Chart({
  option,
  altura,
  alturaMinima = 160,
  className,
  aoClicar,
  aoClicarEixo,
  aoClicarColuna,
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
  const aoClicarEixoRef = useRef(aoClicarEixo)
  aoClicarEixoRef.current = aoClicarEixo
  const aoClicarColunaRef = useRef(aoClicarColuna)
  aoClicarColunaRef.current = aoClicarColuna

  useEffect(() => {
    if (!ref.current) return
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' })
    inst.current = chart

    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(ref.current)

    chart.on('click', (p) => {
      const { dataIndex: i, seriesIndex, componentType, value, event } = p as {
        dataIndex?: number
        seriesIndex?: number
        componentType?: string
        value?: unknown
        event?: { target?: { type?: string } }
      }
      if (componentType === 'xAxis' || componentType === 'yAxis') {
        if (typeof value === 'string') aoClicarEixoRef.current?.(value)
        return
      }
      // o RÓTULO de uma série (o total em cima da pilha mora no pedaço do
      // topo) não é aquele pedaço: com clique por coluna, vale a coluna inteira
      if (typeof i === 'number' && event?.target?.type === 'text' && aoClicarColunaRef.current) {
        aoClicarColunaRef.current(i)
        return
      }
      if (typeof i === 'number') aoClicarRef.current?.(i, seriesIndex)
    })

    // o fundo da área de plotagem: o clique sem alvo (fora de barra, ponto ou
    // rótulo) vira a categoria daquela coluna
    chart.getZr().on('click', (ev) => {
      if (!aoClicarColunaRef.current || ev.target) return
      const px = [ev.offsetX, ev.offsetY]
      if (!chart.containPixel({ gridIndex: 0 }, px)) return
      const v = chart.convertFromPixel({ xAxisIndex: 0 }, px)
      const x = Array.isArray(v) ? v[0] : v
      if (typeof x === 'number' && Number.isFinite(x)) aoClicarColunaRef.current(Math.round(x))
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
        cursor: aoClicar || aoClicarEixo || aoClicarColuna ? 'pointer' : undefined,
      }}
      {...rest}
    />
  )
}
