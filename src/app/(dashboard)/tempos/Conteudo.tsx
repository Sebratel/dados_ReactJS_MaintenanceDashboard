'use client'

import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { parsearFiltros } from '@/lib/filtros'
import {
  useAgendamento,
  useDetalheAgendamento,
  useDetalheHeatmap,
  useHeatmap,
  useKpis,
  useMtta,
  useRanking,
  useSerie,
} from '@/lib/useIndicador'
import { Painel } from '@/components/Painel'
import { Segmentado } from '@/components/Segmentado'
import { StatTile } from '@/components/kpi/StatTile'
import { Kpis } from '@/components/kpi/Kpis'
import { SerieMttr } from '@/components/charts/SerieMttr'
import { HeatmapDiaTurno, FAIXAS_MTTR } from '@/components/charts/HeatmapDiaTurno'
import { RankingBarras } from '@/components/charts/RankingBarras'
import { PainelAgendamento } from './PainelAgendamento'
import { fmtDataHora, fmtHoras, fmtInt, fmtFracaoPct } from '@/lib/formato'

/**
 * A TELA É DIVIDIDA POR EIXO, NÃO POR TIPO DE GRÁFICO.
 *
 * Os dois blocos abaixo medem coisas diferentes e por isso contam o tempo a
 * partir de pontos diferentes do calendário. A única forma de isso não ser lido
 * como incoerência é dizer qual é qual, em voz alta, no cabeçalho de cada um:
 *
 * - DESEMPENHO (encerramento) — o reparo pertence ao mês em que o cliente
 *   voltou a operar. Responde "estamos consertando mais rápido?".
 * - CAPACIDADE (abertura) — o reparo pertence ao momento em que entrou.
 *   Responde "quem abre chamado agora espera quanto?".
 *
 * Um protocolo aberto 31/07 e fechado 02/08 está no MTTR de agosto E na célula
 * de sexta-feira do mapa. Os dois estão certos; são perguntas distintas.
 *
 * Por isso o seletor "Eixo da data" da barra superior não aparece nesta tela
 * (ver BarraFiltros): aqui ele não teria o que governar.
 */
function Bloco({
  titulo,
  eixo,
  explicacao,
  children,
}: {
  titulo: string
  eixo: string
  explicacao: string
  children: ReactNode
}) {
  return (
    <section className="coluna" aria-label={titulo}>
      <div className="titulo-grupo">
        <h2>{titulo}</h2>
        <span className="etiqueta-eixo">por {eixo}</span>
        <p>{explicacao}</p>
      </div>
      {children}
    </section>
  )
}

/** Legenda das faixas do BI — sem ela a cor da célula é enfeite. */
function LegendaFaixas() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
      <span>Faixas do Power BI:</span>
      {FAIXAS_MTTR.map((f) => (
        <span key={f.label} className="flex items-center gap-1">
          <span
            className="inline-block size-2.5 rounded-[2px]"
            style={{ background: f.cor }}
            aria-hidden="true"
          />
          {f.label}
        </span>
      ))}
    </div>
  )
}

/** Rodapé do detalhe: o mesmo par de números da célula, para conferir de olho. */
function resumoDetalhe(lista: { mttrHoras: number | null }[]): string {
  const encerrados = lista.filter((p) => p.mttrHoras !== null)
  const media = encerrados.length
    ? encerrados.reduce((s, p) => s + (p.mttrHoras ?? 0), 0) / encerrados.length
    : null
  return `${fmtInt(lista.length)} abertos · ${fmtInt(encerrados.length)} encerrados · MTTR médio dos encerrados ${fmtHoras(media)} — os mesmos números da célula`
}

export function TemposConteudo() {
  const sp = useSearchParams()
  const router = useRouter()
  const filtros = useMemo(() => parsearFiltros(Object.fromEntries(sp.entries())), [sp])
  const [metrica, setMetrica] = useState<'protocolos' | 'mttr'>('mttr')

  /**
   * A célula clicada vai para a URL (link copiável, "voltar" desfaz), mas só o
   * detalhe a recebe: os outros painéis usam os filtros SEM ela, senão cada
   * clique mudaria a chave deles e a tela inteira recalcularia por nada.
   */
  const celula = filtros.celula ?? null
  const filtrosTela = useMemo(() => ({ ...filtros, celula: undefined, agendamento: undefined }), [filtros])
  const alternarParam = useCallback(
    (chave: 'celula' | 'agendamento', valor: string) => {
      const q = new URLSearchParams(sp.toString())
      if (q.get(chave) === valor) q.delete(chave)
      else q.set(chave, valor)
      router.replace(`/tempos?${q.toString()}`, { scroll: false })
    },
    [router, sp]
  )
  const alternarCelula = useCallback((valor: string) => alternarParam('celula', valor), [alternarParam])
  const agendamentoEmFoco = filtros.agendamento ?? null
  const ag = useAgendamento(filtrosTela)
  const detalheAg = useDetalheAgendamento(filtros)
  const celulaEmFoco = useMemo(() => {
    if (!celula) return null
    const [dia, turno] = celula.split('-').map(Number) as [number, number]
    return { dia, turno }
  }, [celula])

  const kpis = useKpis(filtrosTela)
  const mtta = useMtta(filtrosTela)
  const serie = useSerie(filtrosTela)
  const heat = useHeatmap(filtrosTela)
  const porTurno = useRanking(filtrosTela, 'turno', 4)
  const porDia = useRanking(filtrosTela, 'diaSemana', 7)
  const detalhe = useDetalheHeatmap(filtros)

  const k = kpis.data?.data
  const m = mtta.data?.data

  return (
    <div className="pagina com-kpis">
      <Bloco
        titulo="Desempenho da operação"
        eixo="encerramento"
        explicacao="O reparo é contado no mês em que o cliente voltou a operar, não no de abertura. Um protocolo aberto em 31/07 e fechado em 02/08 é resultado de agosto — mesma regra do Power BI (USERELATIONSHIP com dataEncerrado), e é o que impede o número de um mês fechado continuar mudando semanas depois."
      >
        <Kpis rotulo="Indicadores de desempenho">
          <StatTile
            rotulo="MTTR — reparo total"
            valor={kpis.isLoading ? '…' : fmtHoras(k?.mttrHoras)}
            contexto="criação → encerramento"
            subirEhRuim
            variacao={
              k && k.anterior.mttrHoras && k.mttrHoras
                ? (k.mttrHoras - k.anterior.mttrHoras) / k.anterior.mttrHoras
                : null
            }
            destaque
          />
          <StatTile
            rotulo="MTTA — tempo de campo"
            valor={mtta.isLoading ? '…' : fmtHoras(m?.mttaHoras)}
            contexto={
              m
                ? `deslocamento ${fmtHoras(m.deslocamentoHoras)} + atendimento ${fmtHoras(m.atendimentoHoras)}`
                : 'deslocamento + atendimento'
            }
            subirEhRuim
          />
          <StatTile
            rotulo="Reparos encerrados"
            valor={kpis.isLoading ? '…' : fmtInt(k?.encerradosNoPeriodo)}
            contexto={
              m && m.protocolosSemRelato > 0
                ? `${fmtInt(m.protocolosSemRelato)} sem relato de campo (fora do MTTA)`
                : 'base do MTTR e do MTTA'
            }
          />
        </Kpis>

        <Painel
          titulo="MTTR médio no tempo"
          classe="v-grafico"
          descricao="Cada ponto é a média dos reparos encerrados naquele período. Linha tracejada marca a média do recorte."
          carregando={serie.isLoading}
          erro={serie.error ? String(serie.error.message) : null}
          nota={serie.data ? `Consulta em ${serie.data.meta.ms} ms` : undefined}
          tabela={{
            colunas: [
              { chave: 'periodo', rotulo: 'Período' },
              { chave: 'mttr', rotulo: 'MTTR médio', alinhar: 'dir' },
              { chave: 'encerrados', rotulo: 'Encerrados', alinhar: 'dir' },
            ],
            linhas: (serie.data?.data ?? []).map((d) => ({
              periodo: d.periodo,
              mttr: fmtHoras(d.mttrHoras),
              encerrados: fmtInt(d.encerrados),
            })),
          }}
        >
          {serie.data && (
            <SerieMttr dados={serie.data.data} granularidade={filtros.granularidade} />
          )}
        </Painel>

        <PainelAgendamento
          consulta={ag}
          detalhe={detalheAg}
          emFoco={agendamentoEmFoco}
          aoAlternar={(codigo) => alternarParam('agendamento', codigo)}
        />
      </Bloco>

      <Bloco
        titulo="Capacidade de atendimento"
        eixo="abertura"
        explicacao="Reparo que ENTRA neste dia e nesta hora espera quanto. Sábado à noite espera até segunda — o que aparece aqui é escala e folga, na visão do cliente, e não lentidão da equipe. Os painéis abaixo classificam o protocolo pelo instante da abertura, mesmo que ele tenha sido encerrado em outro mês."
      >
        {/* o mapa ocupa a área útil; os dois volumes dividem a mesma altura ao lado */}
        <div className="faixa dupla">
          <Painel
            titulo="MTTR_A — dia da semana × turno"
            classe="v-cheia"
            descricao="Cores nas faixas do Power BI. Substitui os pivots do Relatório Executivo."
            carregando={heat.isLoading}
            erro={heat.error ? String(heat.error.message) : null}
            nota={metrica === 'mttr' ? <LegendaFaixas /> : undefined}
            acoes={
              <Segmentado
                rotulo="métrica do heatmap"
                valor={metrica}
                aoMudar={setMetrica}
                opcoes={[
                  { valor: 'mttr', rotulo: 'MTTR' },
                  { valor: 'protocolos', rotulo: 'Abertos' },
                ]}
              />
            }
            tabela={{
              colunas: [
                { chave: 'dia', rotulo: 'Dia' },
                { chave: 'turno', rotulo: 'Turno' },
                { chave: 'protocolos', rotulo: 'Abertos', alinhar: 'dir' },
                { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir' },
              ],
              linhas: (heat.data?.data ?? []).map((c) => ({
                dia: c.diaLabel,
                turno: c.turno.slice(3),
                protocolos: fmtInt(c.protocolos),
                mttr: fmtHoras(c.mttrHoras),
              })),
            }}
          >
            {heat.data && (
              <HeatmapDiaTurno
                dados={heat.data.data}
                metrica={metrica}
                selecionada={celulaEmFoco}
                aoClicar={(dia, turno) => alternarCelula(`${dia}-${turno}`)}
              />
            )}
          </Painel>

          <div className="coluna">
            <Painel
              titulo="Volume por turno"
              classe="v-grafico"
              descricao="Ordem natural do dia — não ordenado por volume"
              carregando={porTurno.isLoading}
              erro={porTurno.error ? String(porTurno.error.message) : null}
              tabela={{
                colunas: [
                  { chave: 'rotulo', rotulo: 'Turno' },
                  { chave: 'protocolos', rotulo: 'Protocolos', alinhar: 'dir' },
                  { chave: 'share', rotulo: 'Share', alinhar: 'dir' },
                  { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir' },
                ],
                linhas: (porTurno.data?.data ?? []).map((d) => ({
                  rotulo: d.rotulo,
                  protocolos: fmtInt(d.protocolos),
                  share: fmtFracaoPct(d.share, 1),
                  mttr: fmtHoras(d.mttrHoras),
                })),
              }}
            >
              {porTurno.data && (
                <RankingBarras dados={porTurno.data.data} escala="ordinal" />
              )}
            </Painel>

            <Painel
              titulo="Volume por dia da semana"
              classe="v-tabela"
              descricao="Domingo a sábado, na ordem da semana"
              carregando={porDia.isLoading}
              erro={porDia.error ? String(porDia.error.message) : null}
              tabela={{
                colunas: [
                  { chave: 'rotulo', rotulo: 'Dia' },
                  { chave: 'protocolos', rotulo: 'Protocolos', alinhar: 'dir' },
                  { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir' },
                ],
                linhas: (porDia.data?.data ?? []).map((d) => ({
                  rotulo: d.rotulo,
                  protocolos: fmtInt(d.protocolos),
                  mttr: fmtHoras(d.mttrHoras),
                })),
              }}
            >
              {porDia.data && (
                <RankingBarras dados={porDia.data.data} escala="ordinal" />
              )}
            </Painel>
          </div>
        </div>

        {/*
          OS PROTOCOLOS DA CÉLULA — pedido da Manutenção em 25/11/2026: ver
          por que "SÁB 19–24h" deu 29:45:59. Tabela sempre aberta (soTabela):
          aqui a lista É o conteúdo, não a visão alternativa de um gráfico.
        */}
        <Painel
          titulo={
            detalhe.data?.meta.dia
              ? `Protocolos de ${detalhe.data.meta.dia} · ${detalhe.data.meta.turno}`
              : 'Protocolos da célula'
          }
          classe="v-tabela"
          soTabela
          semQuebra
          descricao={
            celula
              ? 'Os reparos abertos neste dia da semana e turno, do maior MTTR ao menor. Os que ainda estão abertos entram na contagem de "Abertos" e ficam sem MTTR, no fim da lista. Clique de novo na célula para limpar.'
              : undefined
          }
          vazio={!celula || undefined}
          textoVazio="Clique numa célula do mapa acima para ver os protocolos que formam aquele número."
          carregando={Boolean(celula) && detalhe.isLoading}
          erro={detalhe.error ? String(detalhe.error.message) : null}
          acoes={
            celula ? (
              <button type="button" className="btn-cab" onClick={() => alternarCelula(celula)}>
                Limpar ✕
              </button>
            ) : undefined
          }
          nota={detalhe.data && celula ? resumoDetalhe(detalhe.data.data) : undefined}
          tabela={{
            ordenavel: true,
            colunas: [
              { chave: 'protocolo', rotulo: 'Protocolo' },
              { chave: 'criado', rotulo: 'Aberto em', ordenarPor: '_criado' },
              { chave: 'encerrado', rotulo: 'Encerrado em', ordenarPor: '_encerrado' },
              { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir', ordenarPor: '_mttr' },
              { chave: 'status', rotulo: 'Status' },
              { chave: 'tipo', rotulo: 'Tipo' },
              { chave: 'base', rotulo: 'Base' },
              { chave: 'cidade', rotulo: 'Cidade' },
              { chave: 'bairro', rotulo: 'Bairro' },
              { chave: 'executor', rotulo: 'Executor', dica: 'tecnicos' },
              { chave: 'agendamentos', rotulo: 'Agend.', alinhar: 'dir', dicaCabecalho: 'Horários de agenda distintos do protocolo' },
            ],
            linhas: celula
              ? (detalhe.data?.data ?? []).map((p) => ({
                  _criado: p.criado,
                  _encerrado: p.encerrado ?? '',
                  _mttr: p.mttrHoras ?? '',
                  protocolo: p.protocolo,
                  criado: fmtDataHora(p.criado),
                  encerrado: p.encerrado ? fmtDataHora(p.encerrado) : 'em aberto',
                  mttr: p.mttrHoras === null ? '—' : fmtHoras(p.mttrHoras),
                  status: p.status ?? '—',
                  tipo: p.tipo ?? '—',
                  base: p.base ?? '—',
                  cidade: p.cidade ?? '—',
                  bairro: p.bairro ?? '—',
                  executor: p.executor ?? '—',
                  tecnicos: p.tecnicos ? `Técnicos que foram: ${p.tecnicos}` : '',
                  agendamentos: p.agendamentos,
                }))
              : [],
          }}
        />
      </Bloco>
    </div>
  )
}
