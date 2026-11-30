import type { RowDataPacket } from 'mysql2'
import { consultarErp } from '@/server/db/erp'
import { consultarMaria } from '@/server/db/maria'
import {
  CATEGORIAS_PREVENTIVAS,
  CIDADES_REGIAO,
  META_COEFICIENTE,
  TIPOS_PREVENTIVOS,
} from '@/config/regras-negocio'
import type { Filtros } from '@/lib/filtros'
import { montarFrom, montarWhere, partesNecessarias } from './base'

/**
 * Série MENSAL sobre a base de clientes — a visão que o Power BI repete em
 * quatro telas.
 *
 * "Por solicitação do time de Manutenção, quase tudo no BI tem cálculo
 * relacionado a % sobre a base de clientes." Campo conta protocolos,
 * Recorrência conta clientes, Preventivos conta preventivas — e os três
 * dividem pelo mesmo denominador. É UMA pergunta feita três vezes.
 *
 * ⚠️ POR QUE OS TRÊS NUMERADORES SAEM DA MESMA CONSULTA, E NÃO DE TRÊS.
 *
 * No Power BI eles saem de telas diferentes, e as telas DISCORDAM. Medido nos
 * rótulos em 16/10/2026: a tela de Recorrência mostra 2.358 clientes em
 * setembro com coeficiente 2,82% — mas 2.358 ÷ 87.218 = 2,70%. Os 2,82% são o
 * coeficiente da tela de Campo (2.463 protocolos). Uma tela está exibindo a
 * medida da outra sobre barras que contam coisa diferente, e ninguém percebeu
 * porque os dois números são plausíveis.
 *
 * Com um `FILTER` por métrica sobre o MESMO universo, isso não tem como
 * acontecer: o denominador é literalmente a mesma variável.
 *
 * ⚠️ O DENOMINADOR É O ÚLTIMO DIA MEDIDO DE CADA MÊS, não a média do mês. Base
 * de clientes é ESTOQUE, não fluxo: somar ou tirar média de snapshots diários
 * responderia "quantos clientes-dia tivemos", que não é a pergunta. O mês
 * corrente usa o último dia com medição, que é o melhor retrato disponível.
 */

export type MetricaHistorico = 'entrantes' | 'clientes' | 'preventivas'

export type PontoMesHistorico = {
  /** 'YYYY-MM' */
  mes: string
  entrantes: number
  clientes: number
  preventivas: number
  /** base do último dia MEDIDO do mês — `null` se o Data Hub não cobre o mês */
  baseClientes: number | null
}

export type ItemBaseHistorico = {
  base: string
  entrantes: number
  clientes: number
  preventivas: number
}

export type ResultadoHistorico = {
  data: {
    porMes: PontoMesHistorico[]
    porBase: ItemBaseHistorico[]
  }
  meta: { apenasRegiao: boolean; mesesSemBase: number }
  ms: number
}

type LinhaMes = {
  mes: string
  entrantes: number
  clientes: number
  preventivas: number
}

type LinhaBase = LinhaMes & { base: string | null }

/**
 * FROM, WHERE e as três contagens — compartilhados pela série mensal do
 * Histórico e pela série por período do Executivo, para os dois nunca
 * discordarem do numerador.
 */
function consultaHistorico(f: Filtros) {
  // mesma regra de `coeficiente.ts`: sem filtro de cidade, o numerador é
  // restrito à região porque o denominador do Data Hub é regional. Comparar
  // protocolo do país inteiro com a base de 6 cidades inflaria o coeficiente.
  const apenasRegiao = !f.cidade
  const cidades = f.cidade ?? [...CIDADES_REGIAO]

  const FROM = montarFrom(partesNecessarias(f, { categorias: true, agenda: true }))
  const w = montarWhere({ ...f, eixo: 'criacao', cidade: cidades })
  const iTiposPrev = w.params.push([...TIPOS_PREVENTIVOS])
  const iCatsPrev = w.params.push([...CATEGORIAS_PREVENTIVAS])

  /*
   * A INSTALAÇÃO VEM DE UM LATERAL COM LIMIT 1, nunca de join direto.
   *
   * `erp.authentication_contracts` é 1:N por service_tag_id — há tag com 2.050
   * contratos. O join direto multiplicaria o protocolo, e aqui isso não
   * inflaria só a contagem: `instalacao` é o que o `count(distinct)` da métrica
   * de clientes usa. Mesma regra de desempate de protocolos.ts e preventivos.ts:
   * contrato ativo primeiro, depois o mais recente.
   */
  const lateralInstalacao = /* sql */ `
    LEFT JOIN LATERAL (
      SELECT x."user"
        FROM erp.authentication_contracts x
       WHERE x.service_tag_id = ai.contract_service_tag_id
       ORDER BY x.active DESC NULLS LAST, x.id DESC
       LIMIT 1
    ) ac ON true`

  const selecao = /* sql */ `
    count(distinct ai.protocol) FILTER (
      WHERE NOT (it.title = any($${iTiposPrev}) OR cat2.title = any($${iCatsPrev}))
    )::int AS entrantes,
    count(distinct coalesce(ac."user", 'tag:' || ai.contract_service_tag_id::text)) FILTER (
      WHERE NOT (it.title = any($${iTiposPrev}) OR cat2.title = any($${iCatsPrev}))
    )::int AS clientes,
    count(distinct ai.protocol) FILTER (
      WHERE it.title = any($${iTiposPrev}) OR cat2.title = any($${iCatsPrev})
    )::int AS preventivas,
    -- reparo + preventiva: o numerador do "Coeficiente Reparo" do BI, sobre o
    -- qual a meta diária (0,12% / 0,08% / 0,06%) foi definida
    count(distinct ai.protocol)::int AS total`

  return { apenasRegiao, cidades, FROM, w, lateralInstalacao, selecao }
}

export async function obterHistorico(f: Filtros): Promise<ResultadoHistorico> {
  const { apenasRegiao, cidades, FROM, w, lateralInstalacao, selecao } = consultaHistorico(f)

  const sqlMes = /* sql */ `
    SELECT to_char(date_trunc('month', a.created), 'YYYY-MM') AS mes,
           ${selecao}
    ${FROM}
    ${lateralInstalacao}
    ${w.sql}
    GROUP BY 1
    ORDER BY 1
  `

  const sqlBaseDim = /* sql */ `
    SELECT s.regiao_agenda AS base,
           ${selecao}
    ${FROM}
    ${lateralInstalacao}
    ${w.sql}
    GROUP BY 1
  `

  // ── denominador: base de clientes por dia (MariaDB), reduzida ao mês ──
  const sqlBase = `
    SELECT DATE(\`date\`) AS dia, SUM(total) AS clientes
      FROM Autentication_Contracts_Daily
     WHERE DATE(\`date\`) BETWEEN ? AND ?
       AND city IN (${cidades.map(() => '?').join(',')})
     GROUP BY DATE(\`date\`)
     ORDER BY dia
  `

  const t0 = Date.now()
  const [rMes, rBase, rDim] = await Promise.all([
    consultarErp<LinhaMes>(sqlMes, w.params),
    consultarMaria<RowDataPacket & { dia: string; clientes: string | number }>(sqlBase, [
      f.de,
      f.ate,
      ...cidades,
    ]),
    consultarErp<LinhaBase>(sqlBaseDim, w.params),
  ])

  // último dia MEDIDO de cada mês — a série vem ordenada, então o último a
  // sobrescrever a chave é o maior dia daquele mês
  const basePorMes = new Map<string, number>()
  for (const r of rBase.rows) {
    const dia = String(r.dia).slice(0, 10)
    basePorMes.set(dia.slice(0, 7), Number(r.clientes))
  }

  const porMes: PontoMesHistorico[] = rMes.rows.map((r) => ({
    mes: r.mes,
    entrantes: r.entrantes,
    clientes: r.clientes,
    preventivas: r.preventivas,
    baseClientes: basePorMes.get(r.mes) ?? null,
  }))

  const porBase: ItemBaseHistorico[] = rDim.rows
    .map((r) => ({
      base: r.base ?? '(sem base)',
      entrantes: r.entrantes,
      clientes: r.clientes,
      preventivas: r.preventivas,
    }))
    .sort((a, b) => b.entrantes - a.entrantes)

  return {
    data: { porMes, porBase },
    meta: {
      apenasRegiao,
      mesesSemBase: porMes.filter((p) => p.baseClientes === null).length,
    },
    ms: Date.now() - t0,
  }
}

export type PontoEntrantesBase = {
  /** início do período, 'YYYY-MM-DD' (dia, segunda-feira da semana ou dia 1 do mês) */
  periodo: string
  entrantes: number
  clientes: number
  preventivas: number
  /** reparo + preventiva — o numerador do coeficiente do BI */
  total: number
  baseClientes: number | null
  /** sem medição no período: a base é a última conhecida antes dele */
  baseEstimada: boolean
  /** meta do coeficiente para o dia da semana — só na granularidade diária */
  meta: number | null
}

export type ResultadoEntrantesBase = {
  data: PontoEntrantesBase[]
  meta: { apenasRegiao: boolean; periodosEstimados: number }
  ms: number
}

/**
 * ENTRANTES SOBRE A BASE, NA GRANULARIDADE DA BARRA — o painel do Executivo
 * que substitui o "Fluxo" (repetido na Operação) e o "Coeficiente" (que só
 * funcionava por dia), pedido da Manutenção em 25/11/2026.
 *
 * Mesmo numerador do Histórico (`consultaHistorico`), agrupado por dia, semana
 * ou mês. A base de cada período é a do ÚLTIMO dia medido dentro dele — estoque,
 * não fluxo, mesma regra do Histórico; sem medição no período, vale a última
 * conhecida antes (como o Coeficiente fazia com o dia sem snapshot), marcada
 * como estimada.
 *
 * Só até hoje: dia futuro não tem reparo, e zero ali leria como "dia bom".
 */
export async function obterEntrantesBase(f: Filtros): Promise<ResultadoEntrantesBase> {
  const { apenasRegiao, cidades, FROM, w, lateralInstalacao, selecao } = consultaHistorico(f)
  const trunc = { dia: 'day', semana: 'week', mes: 'month' }[f.granularidade]
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = new Date()
  const hoje = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const ate = f.ate < hoje ? f.ate : hoje
  const iDe = w.params.push(f.de)
  const iAte = w.params.push(ate)

  const sql = /* sql */ `
    WITH calendario AS (
      SELECT DISTINCT date_trunc('${trunc}', g)::date AS periodo
        FROM generate_series($${iDe}::date, $${iAte}::date, interval '1 day') g
    ),
    dados AS (
      SELECT date_trunc('${trunc}', a.created)::date AS periodo,
             ${selecao}
      ${FROM}
      ${lateralInstalacao}
      ${w.sql}
      GROUP BY 1
    )
    SELECT c.periodo::text AS periodo,
           coalesce(d.entrantes, 0)::int AS entrantes,
           coalesce(d.clientes, 0)::int AS clientes,
           coalesce(d.preventivas, 0)::int AS preventivas,
           coalesce(d.total, 0)::int AS total
      FROM calendario c LEFT JOIN dados d ON d.periodo = c.periodo
     ORDER BY c.periodo`

  // 60 dias antes do início: o valor conhecido para estimar a borda
  const inicioBusca = new Date(`${f.de}T00:00:00Z`)
  inicioBusca.setUTCDate(inicioBusca.getUTCDate() - 60)
  const sqlBase = `
    SELECT DATE(\`date\`) AS dia, SUM(total) AS clientes
      FROM Autentication_Contracts_Daily
     WHERE DATE(\`date\`) BETWEEN ? AND ?
       AND city IN (${cidades.map(() => '?').join(',')})
     GROUP BY DATE(\`date\`)
     ORDER BY dia`

  const t0 = Date.now()
  const [rSerie, rBase] = await Promise.all([
    consultarErp<{ periodo: string; entrantes: number; clientes: number; preventivas: number; total: number }>(sql, w.params),
    consultarMaria<RowDataPacket & { dia: string; clientes: string | number }>(sqlBase, [
      inicioBusca.toISOString().slice(0, 10),
      ate,
      ...cidades,
    ]),
  ])

  const medicoes = rBase.rows.map((r) => ({ dia: String(r.dia).slice(0, 10), clientes: Number(r.clientes) }))
  const periodos = rSerie.rows
  let estimados = 0
  const data: PontoEntrantesBase[] = periodos.map((p, i) => {
    const fim = i + 1 < periodos.length ? periodos[i + 1]!.periodo : `${ate}~`
    // a medição mais recente até o fim do período; se cair antes do início
    // dele, é estimada (o período não teve snapshot próprio)
    const ultima = [...medicoes].reverse().find((m) => m.dia < fim)
    const estimada = !ultima || ultima.dia < p.periodo
    if (ultima && estimada) estimados++
    const dow = new Date(`${p.periodo}T00:00:00Z`).getUTCDay()
    return {
      ...p,
      baseClientes: ultima?.clientes ?? null,
      baseEstimada: Boolean(ultima) && estimada,
      meta: f.granularidade === 'dia' ? (META_COEFICIENTE[dow] ?? null) : null,
    }
  })

  return { data, meta: { apenasRegiao, periodosEstimados: estimados }, ms: Date.now() - t0 }
}
