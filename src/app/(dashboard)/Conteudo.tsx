'use client'

import { useCallback, useMemo } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { parsearFiltros } from '@/lib/filtros'
import { mesesFracionados, projetarMes } from '@/lib/projecao'
import { agruparProdutividade } from '@/lib/agregarPeriodo'
import {
  useCoeficiente,
  useEntrantesBase,
  useKpis,
  useMtta,
  useSerie,
  useSerieProdutividade,
  useSuporteCampo,
} from '@/lib/useIndicador'
import { Painel } from '@/components/Painel'
import { Segmentado } from '@/components/Segmentado'
import { StatTile } from '@/components/kpi/StatTile'
import { Kpis } from '@/components/kpi/Kpis'
import { SerieMttr } from '@/components/charts/SerieMttr'
import { VolumeComCoeficiente } from '@/components/charts/VolumeComCoeficiente'
import { ProdutividadePeriodo } from '@/components/charts/ProdutividadePeriodo'
import { SuporteCampoMes, rotuloEntrada } from '@/components/charts/SuporteCampoMes'
import {
  fmtDec,
  fmtFracaoPct,
  fmtHoras,
  fmtInt,
  fmtMesCurto,
  fmtPeriodo,
} from '@/lib/formato'

type MetricaBase = 'entrantes' | 'clientes' | 'preventivas' | 'total'

/**
 * As métricas do painel "sobre a base" — as três do Histórico, mais o TOTAL,
 * que é o numerador do coeficiente do BI (reparo + preventiva) e o único sobre
 * o qual a meta diária vale. O painel Coeficiente que existia aqui contava
 * assim; sem o Total, trocar um pelo outro mudaria o número em silêncio.
 */
const METRICAS: { id: MetricaBase; label: string; ajuda: string }[] = [
  { id: 'entrantes', label: 'Entrantes', ajuda: 'Protocolos de reparo abertos no período — preventiva não entra.' },
  {
    id: 'clientes',
    label: 'Logins com reparo',
    ajuda: 'Logins PPPoE distintos que abriram ao menos um reparo no período. Um cliente com 3 chamados conta 1.',
  },
  { id: 'preventivas', label: 'Preventivas', ajuda: 'Protocolos preventivos abertos no período.' },
  {
    id: 'total',
    label: 'Total',
    ajuda: 'Reparo + preventiva — o "Coeficiente Reparo" do Power BI, sobre o qual vale a meta diária.',
  },
]

export function VisaoExecutivaConteudo() {
  const sp = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const filtros = useMemo(() => parsearFiltros(Object.fromEntries(sp.entries())), [sp])

  // a métrica fica na URL, como no Histórico: link copiado leva a mesma visão
  const metrica: MetricaBase = METRICAS.find((m) => m.id === sp.get('metrica'))?.id ?? 'entrantes'
  const metricaEscolhida = METRICAS.find((m) => m.id === metrica)!
  const setMetrica = useCallback(
    (id: MetricaBase) => {
      const q = new URLSearchParams(sp.toString())
      q.set('metrica', id)
      router.replace(`${pathname}?${q.toString()}`, { scroll: false })
    },
    [pathname, router, sp]
  )

  const kpis = useKpis(filtros)
  const mtta = useMtta(filtros)
  const serie = useSerie(filtros)
  // o painel Coeficiente saiu, mas a série dele continua alimentando o cartão
  // "Entrantes / base" e a projeção do mês (ver abaixo)
  const coef = useCoeficiente(filtros)
  const entrantes = useEntrantesBase(filtros)
  const prod = useSerieProdutividade(filtros)
  const suporte = useSuporteCampo(filtros)

  const pontosEntrantes = useMemo(
    () =>
      (entrantes.data?.data ?? []).map((p) => {
        const volume = p[metrica]
        return {
          rotulo: fmtPeriodo(p.periodo, filtros.granularidade),
          volume,
          baseClientes: p.baseClientes,
          coeficiente: p.baseClientes ? volume / p.baseClientes : null,
          baseEstimada: p.baseEstimada,
          // meta só faz sentido sobre o Total e por dia (é a regra do BI)
          meta: metrica === 'total' ? p.meta : null,
        }
      }),
    [entrantes.data, metrica, filtros.granularidade]
  )

  const pontosProd = useMemo(
    () =>
      agruparProdutividade(prod.data?.data.porDia ?? [], filtros.granularidade).map((p) => ({
        ...p,
        rotulo: fmtPeriodo(p.periodo, filtros.granularidade),
      })),
    [prod.data, filtros.granularidade]
  )

  // o pivô do BI: catálogo × mês, mais o total e o % que foi a campo
  const linhasSuporte = useMemo(() => {
    const s = suporte.data?.data
    if (!s) return []
    const linhas: Record<string, string | number>[] = s.catalogos.map((c) => ({
      catalogo: c.catalogo,
      ...Object.fromEntries(s.meses.map((m) => [m.mes, fmtInt(c.porMes[m.mes] ?? 0)])),
      total: fmtInt(c.total),
    }))
    linhas.push({
      catalogo: 'Total',
      ...Object.fromEntries(s.meses.map((m) => [m.mes, fmtInt(m.total)])),
      total: fmtInt(s.total.total),
    })
    linhas.push({
      catalogo: '% foi a campo',
      ...Object.fromEntries(s.meses.map((m) => [m.mes, fmtFracaoPct(m.pctCampo, 1)])),
      total: fmtFracaoPct(s.total.pctCampo, 1),
    })
    return linhas
  }, [suporte.data])

  const k = kpis.data?.data

  // Base de clientes no fim do período: reaproveita o último ponto de `coef`
  // (já carregado para o painel de coeficiente) em vez de repetir a consulta
  // ao MariaDB só para este card.
  /**
   * O ÚLTIMO DIA COM BASE MEDIDA, e não o último ponto da série.
   *
   * Desde 15/09/2026 (item D) dia futuro vem com `baseClientes: null`, então
   * num recorte “mês corrente” o `.at(-1)` caía no dia 30 e este cartão
   * mostrava “—” o mês inteiro. A base de clientes é um estoque: o valor
   * conhecido mais recente é a melhor resposta para “quantos clientes temos”.
   */
  const baseClientes =
    [...(coef.data?.data ?? [])].reverse().find((p) => p.baseClientes !== null)?.baseClientes ??
    null
  /**
   * MÉDIA MENSAL quando o período passa de um mês — decisão da Manutenção em
   * 30/11/2026. A taxa é mensal por natureza ("quantos % da base abrem chamado
   * por mês"); somar o ano inteiro sobre a base dava 42% (37.559 ÷ 89.418), um
   * número sem leitura. Agora: entrantes ÷ meses do período ÷ base do último
   * dia medido → 3.414/mês ÷ 89.418 = 3,82% no ano corrente.
   *
   * Mês parcial conta como fração (dias no período ÷ dias do mês), para uma
   * janela de 30 dias que cruza dois meses contar 1, não 2. Até um mês o
   * divisor é 1: o cartão de um mês (inteiro ou parcial) é EXATAMENTE o de antes.
   */
  const mesesPeriodo = Math.max(1, mesesFracionados(filtros.de, filtros.ate))
  const taxaEntrantes = k && baseClientes ? k.protocolos / mesesPeriodo / baseClientes : null

  /**
   * PROJEÇÃO DO MÊS — a regra inteira mora em `lib/projecao.ts`, com testes.
   *
   * Sai da série de `coef`, e não de `k.protocolos`, de propósito: a projeção é
   * de ENTRANTES, e aquela série é sempre por criação e já restrita à região
   * quando a base de clientes é regional. Numerador e denominador saindo da
   * mesma fonte é o que impede o cartão de discordar do painel logo abaixo.
   *
   * `projetarMes` devolve `null` fora de um recorte do mês corrente — e aí o
   * cartão simplesmente não existe, em vez de mostrar um número que seria o
   * próprio realizado com outro nome.
   */
  const projecao = useMemo(() => {
    const pad = (n: number) => String(n).padStart(2, '0')
    const d = new Date()
    const hoje = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    return projetarMes(coef.data?.data ?? [], filtros.de, filtros.ate, hoje)
  }, [coef.data, filtros.de, filtros.ate])

  return (
    <div className="pagina com-kpis">
      {/* ── KPIs de topo ── */}
      <Kpis rotulo="Indicadores principais">
        <StatTile
          rotulo="Protocolos abertos"
          valor={kpis.isLoading ? '…' : fmtInt(k?.protocolos)}
          variacao={k?.variacaoProtocolos}
          subirEhRuim
          contexto={
            k
              ? `${fmtInt(k.anterior.protocolos)} no período anterior`
              : undefined
          }
          destaque
        />
        <StatTile
          rotulo="Encerrados"
          valor={kpis.isLoading ? '…' : fmtInt(k?.encerrados)}
          contexto={k ? `${fmtFracaoPct(k.taxaEncerramento, 1)} do total` : undefined}
        />
        <StatTile
          rotulo="Em aberto"
          valor={kpis.isLoading ? '…' : fmtInt(k?.abertos)}
          status={k && k.abertos > 0 ? 'warning' : null}
          contexto={k ? `${fmtInt(k.semAgenda)} sem agendamento` : undefined}
        />
        <StatTile
          rotulo="Entrantes / base de clientes"
          valor={
            kpis.isLoading || coef.isLoading ? '…' : fmtFracaoPct(taxaEntrantes, 2)
          }
          subirEhRuim
          contexto={
            k && baseClientes
              ? mesesPeriodo > 1
                ? `média mensal: ${fmtInt(Math.round(k.protocolos / mesesPeriodo))} / ${fmtInt(baseClientes)} clientes${
                    coef.data?.meta.apenasRegiao ? ' (região)' : ''
                  } · ${mesesPeriodo.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} meses`
                : `${fmtInt(k.protocolos)} / ${fmtInt(baseClientes)} clientes${
                    coef.data?.meta.apenasRegiao ? ' (região)' : ''
                  }`
              : undefined
          }
        />
        {projecao && (
          <StatTile
            rotulo="Projeção do mês"
            valor={fmtInt(projecao.entrantes)}
            subirEhRuim
            contexto={
              baseClientes
                ? `${fmtFracaoPct(projecao.entrantes / baseClientes, 2)} da base · ${fmtDec(projecao.mediaDiaria)}/dia em ${fmtInt(projecao.diasCompletos)} dias cheios`
                : `${fmtDec(projecao.mediaDiaria)}/dia em ${fmtInt(projecao.diasCompletos)} dias cheios`
            }
          />
        )}
        <StatTile
          rotulo="MTTR médio"
          valor={kpis.isLoading ? '…' : fmtHoras(k?.mttrHoras)}
          contexto={
            k ? `${fmtInt(k.encerradosNoPeriodo)} encerrados no período` : 'criação → encerramento'
          }
          subirEhRuim
          variacao={
            k && k.anterior.mttrHoras && k.mttrHoras
              ? (k.mttrHoras - k.anterior.mttrHoras) / k.anterior.mttrHoras
              : null
          }
        />
        <StatTile
          rotulo="MTTA médio"
          valor={mtta.isLoading ? '…' : fmtHoras(mtta.data?.data.mttaHoras)}
          contexto="deslocamento + atendimento"
          subirEhRuim
        />
      </Kpis>

      {/*
        ── série: entrantes sobre a base + MTTR ──
        "Entrantes sobre a base" substituiu o Fluxo (repetido na Operação) e o
        Coeficiente (que só funcionava por dia), pedido da Manutenção em
        25/11/2026. Os dois têm o tempo no eixo X e ocupam a largura inteira,
        que alinha os períodos de um com o outro. "Protocolos por cidade" foi
        para a Operação, ao lado da distribuição por bairro (26/11/2026).
      */}
          <Painel
            titulo={`${metricaEscolhida.label} sobre a base de clientes`}
            classe="v-grafico"
            descricao={`${metricaEscolhida.ajuda} A linha é o volume do período dividido pela base de clientes do último dia medido nele.${
              filtros.granularidade === 'dia' && metrica === 'total'
                ? ' A tracejada é a meta do coeficiente (0,12% seg–sex, 0,08% sáb, 0,06% dom).'
                : ''
            }`}
            carregando={entrantes.isLoading}
            erro={entrantes.error ? String(entrantes.error.message) : null}
            acoes={
              <Segmentado
                rotulo="métrica sobre a base"
                valor={metrica}
                aoMudar={setMetrica}
                opcoes={METRICAS.map((m) => ({ valor: m.id, rotulo: m.label, dica: m.ajuda }))}
              />
            }
            nota={
              entrantes.data ? (
                <span>
                  Numerador: ERP · base de clientes: MariaDB <code>Autentication_Contracts_Daily</code>
                  {entrantes.data.meta.apenasRegiao && ' · restrito às 6 cidades da região'}
                  {entrantes.data.meta.periodosEstimados > 0 && (
                    <>
                      {' · '}
                      <span style={{ color: 'var(--status-warning)' }}>
                        {fmtInt(entrantes.data.meta.periodosEstimados)} período(s) sem medição da base — vale a última conhecida
                      </span>
                    </>
                  )}
                </span>
              ) : undefined
            }
            tabela={{
              colunas: [
                { chave: 'periodo', rotulo: 'Período' },
                { chave: 'volume', rotulo: metricaEscolhida.label, alinhar: 'dir' },
                { chave: 'base', rotulo: 'Base de clientes', alinhar: 'dir' },
                { chave: 'coef', rotulo: 'Sobre a base', alinhar: 'dir' },
                ...(pontosEntrantes.some((p) => p.meta !== null)
                  ? [{ chave: 'meta', rotulo: 'Meta', alinhar: 'dir' as const }]
                  : []),
                { chave: 'obs', rotulo: 'Obs.' },
              ],
              linhas: pontosEntrantes.map((p) => ({
                periodo: p.rotulo,
                volume: fmtInt(p.volume),
                base: fmtInt(p.baseClientes),
                coef: fmtFracaoPct(p.coeficiente, filtros.granularidade === 'dia' ? 3 : 2),
                meta: fmtFracaoPct(p.meta, 3),
                obs: p.baseEstimada ? 'base estimada' : '',
              })),
            }}
          >
            {pontosEntrantes.length > 0 && (
              <VolumeComCoeficiente dados={pontosEntrantes} rotuloVolume={metricaEscolhida.label} />
            )}
          </Painel>

          <Painel
            titulo="MTTR médio"
            classe="v-grafico"
            descricao="Tempo médio entre criação e encerramento"
            carregando={serie.isLoading}
            erro={serie.error ? String(serie.error.message) : null}
            /*
              A coluna "Encerrados" existe para o número ser auditável: MTTR é
              média sobre os protocolos encerrados no período, e média sem o N que
              a compõe não se confere. Um dia com 2 encerrados e MTTR de 40 h não
              é um problema de operação, é uma amostra de dois.
            */
            tabela={{
              colunas: [
                { chave: 'periodo', rotulo: 'Período' },
                { chave: 'encerrados', rotulo: 'Encerrados', alinhar: 'dir' },
                { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir' },
              ],
              linhas: (serie.data?.data ?? []).map((d) => ({
                periodo: fmtPeriodo(d.periodo, filtros.granularidade),
                encerrados: fmtInt(d.encerrados),
                mttr: fmtHoras(d.mttrHoras),
              })),
            }}
          >
            {serie.data && (
              <SerieMttr dados={serie.data.data} granularidade={filtros.granularidade} />
            )}
          </Painel>

      {/*
        ── produtividade e assertividade no tempo ──
        Pedido da Manutenção em 25/11/2026: o Executivo junta entrantes, MTTR,
        produtividade (visitas produtivas) e assertividade de campo. A conta é
        a da tela Produtividade (pelo dia agendado), somada no período da barra.
      */}
      <Painel
        titulo="Produtividade e assertividade de campo"
        classe="v-grafico"
        descricao="Barra = visitas produtivas no período; linha = assertividade de campo (produtivas ÷ visitas reais), recalculada da soma do período. Pelo dia agendado, como na tela Produtividade."
        carregando={prod.isLoading}
        erro={prod.error ? String(prod.error.message) : null}
        textoVazio={
          prod.data?.meta.pendentes.length
            ? 'Calculando os meses do período — a série aparece aqui conforme cada mês fica pronto.'
            : undefined
        }
        nota={
          prod.data && prod.data.meta.pendentes.length > 0 ? (
            <span style={{ color: 'var(--status-warning)' }}>
              Calculando {prod.data.meta.pendentes.length} de {prod.data.meta.meses} meses
              ({prod.data.meta.pendentes.map((m) => fmtMesCurto(`${m}-01`)).join(', ')}) — a série
              completa sozinha. Meses fechados ficam guardados por 24 h.
              {prod.data.meta.falharam?.length
                ? ` O ERP está lento: ${prod.data.meta.falharam.map((m) => fmtMesCurto(`${m}-01`)).join(', ')} passou de 60 s e será tentado de novo em até 10 min.`
                : ''}
            </span>
          ) : (
            'Visitas: o mesmo grão da tela Produtividade — cada ida ao cliente conta, inclusive de protocolo cancelado.'
          )
        }
        tabela={{
          colunas: [
            { chave: 'periodo', rotulo: 'Período' },
            { chave: 'produtivo', rotulo: 'Produtivas', alinhar: 'dir' },
            { chave: 'improdutivo', rotulo: 'Improdutivas', alinhar: 'dir' },
            { chave: 'semAcao', rotulo: 'Sem ação', alinhar: 'dir' },
            { chave: 'assert', rotulo: 'Assertividade de campo', alinhar: 'dir' },
          ],
          linhas: pontosProd.map((p) => ({
            periodo: p.rotulo,
            produtivo: fmtInt(p.produtivo),
            improdutivo: fmtInt(p.improdutivo),
            semAcao: fmtInt(p.semAcao),
            assert: fmtFracaoPct(p.assertividadeCampo, 1),
          })),
        }}
      >
        {pontosProd.length > 0 && <ProdutividadePeriodo dados={pontosProd} />}
      </Painel>

      {/*
        ── entrada pelo Suporte × encaminhado a campo ──
        Pedido da Manutenção em 25/11/2026, no formato do BI "Protocolos
        Gerados ST": quanto do que entra pelo Suporte o próprio Suporte
        resolve, e quanto vai a campo. Abre na tabela — é ela que foi pedida.
      */}
      <Painel
        titulo="Entrada pelo Suporte × encaminhado a campo"
        // altura do conteúdo: são 5 ou 6 linhas, e na altura fixa a última —
        // "% foi a campo", que é a resposta — ficava abaixo da dobra num
        // notebook (26/11/2026). O gráfico, aqui, leva altura própria.
        classe="v-auto"
        abrirEmTabela
        descricao="Reparos de cliente (incidente/problema, incidente/recorrente e retorno prioritário) por data de abertura (dia, semana ou mês, conforme a barra) e catálogo: Suporte Tecnico resolveu sem ir a campo; Oper. Reparo/Tecnologia foram a campo. Cancelados fora."
        carregando={suporte.isLoading}
        erro={suporte.error ? String(suporte.error.message) : null}
        nota="Segue a granularidade da barra (dia, semana ou mês); em mês, quando o filtro pega só parte dele, a coluna diz qual pedaço (ex.: 01–09/12). Da barra de filtros valem só período, cidade e bairro — catálogo, tipo e equipe definem as próprias colunas deste painel."
        tabela={{
          colunas: [
            { chave: 'catalogo', rotulo: 'Catálogo' },
            ...(suporte.data?.data.meses ?? []).map((m) => ({
              chave: m.mes,
              rotulo: rotuloEntrada(m.mes, filtros.granularidade, filtros.de, filtros.ate),
              alinhar: 'dir' as const,
            })),
            { chave: 'total', rotulo: 'Total', alinhar: 'dir' },
          ],
          linhas: linhasSuporte,
        }}
      >
        {suporte.data && suporte.data.data.meses.length > 0 && (
          <SuporteCampoMes
            dados={suporte.data.data.meses}
            altura={300}
            de={filtros.de}
            ate={filtros.ate}
            granularidade={filtros.granularidade}
          />
        )}
      </Painel>
    </div>
  )
}
