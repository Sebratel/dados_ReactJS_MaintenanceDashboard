import { consultarErp } from '@/server/db/erp'
import { chaveDe, emCalculo, espiar, memoizar } from '@/server/cache'
import { gravarCompartilhado, lerCompartilhado } from '@/server/cacheCompartilhado'
import { CATEGORIAS_PREVENTIVAS, TIPOS_PREVENTIVOS, LIMIAR_ESPERA_HORAS } from '@/config/regras-negocio'
import { filtrosPadrao, type Filtros } from '@/lib/filtros'
import { CASAS_HORA, EXPR, montarFrom, montarWhere, partesNecessarias, porEncerramento } from './base'

/**
 * MOTIVO DO AGENDAMENTO — "conforme agenda" × "a pedido do cliente" (pedido da
 * Manutenção em 27/11/2026, mesma classificação do BI `MAN - Relatório
 * Manutenção FTTX`, consulta `agendamentoClassif`).
 *
 * Pergunta: quanto do MTTR é espera pela data que o CLIENTE escolheu. O MTTR
 * ajustado tira do cálculo o reparo "a pedido do cliente" cujo agendamento foi
 * para 24 h ou mais depois de gerado (`LIMIAR_ESPERA_HORAS`). O BI usava 12 h;
 * a Manutenção passou para 24 h em 27/11/2026, combinado com o time de campo.
 *
 * ── DE ONDE VEM A CLASSE ─────────────────────────────────────────────────
 * 1. Checklist de abertura (`assignment_incidents.beginning_checklist`), item
 *    "Pedido do Cliente": 1/Sim = a pedido, 0/Não = conforme agenda. Existe a
 *    partir de 02/10/2026 e é casado por PROTOCOLO (atendimento e visita podem
 *    estar em assignments diferentes).
 * 2. Senão, a máscara em texto do relato ("Motivo da Data: ( ) Conforme Agenda
 *    (X) Pedido do Cliente") — histórico, menos confiável.
 * A faixa (< 24 h / ≥ 24 h) é o primeiro slot da agenda menos a data do relato
 * que gerou o agendamento — lead time do agendamento, não o MTTR.
 *
 * ── DECISÕES DE 27/11/2026 (diferenças em relação ao BI) ─────────────────
 * - Universo = o mesmo do MTTR da tela Tempos (equipes/catálogos de
 *   manutenção, pelo ENCERRAMENTO, com os filtros da barra), e não a lista fixa
 *   de 7 tipos do BI. As preventivas entram como categoria própria, "não se
 *   aplica": não têm checklist nem máscara, e no BI cairiam em "Sem máscara".
 *   Assim o MTTR cheio deste painel é o MESMO número do cartão de MTTR.
 * - Só vale para encerrados a partir de 01/10/2026 (`INICIO_AGENDAMENTO`).
 * - Ambíguo / máscara sem marcação / sem máscara / sem agenda viram "Sem
 *   informação" (3% dos reparos em out/26); o motivo fino fica na lista.
 *
 * ── POR QUE GUARDADO POR MÊS ─────────────────────────────────────────────
 * A leitura dos relatos em texto é cara: ~20 s por mês na réplica (medido em
 * 27/11/2026). A classe de um protocolo encerrado não muda com o filtro da
 * tela, então ela é calculada UMA vez por mês de encerramento, sem filtro
 * nenhum, e guardada (24 h se o mês fechou, 10 min se é o corrente). Os
 * filtros da tela só recortam a lista de protocolos — consulta leve — e
 * buscam a classe no mapa do mês.
 */

export const INICIO_AGENDAMENTO = '2026-10-01'

export const CLASSES_AGENDAMENTO = {
  conforme: 'Conforme agenda',
  pedido: 'A pedido do cliente',
  sem: 'Sem informação',
  prev: 'Preventiva (não se aplica)',
} as const
export type CodigoAgendamento = keyof typeof CLASSES_AGENDAMENTO

/** classe guardada no mapa do mês (só reparos; preventiva nem é consultada) */
type ClasseMes = {
  /** conforme | pedido | ou o motivo fino de "sem informação" */
  c: 'conforme' | 'pedido' | 'ambiguo' | 'sem_marcacao' | 'sem_mascara'
  /** espera do agendamento em horas (slot − geração); null sem relato de agendamento */
  e: number | null
  /** fonte: checklist ou máscara em texto */
  k: 'checklist' | 'mascara'
}
type MapaMes = Record<string, ClasseMes>

const TTL_MES_FECHADO = 86_400
const TTL_MES_ABERTO = 600

const MOTIVO_SEM: Record<string, string> = {
  ambiguo: 'Máscara com as duas opções marcadas',
  sem_marcacao: 'Máscara presente, sem marcação',
  sem_mascara: 'Sem checklist e sem máscara',
  sem_agenda: 'Sem visita agendada',
}

/**
 * A classificação do BI, com UMA troca: o alvo sai da view de agenda por
 * `assignment_id` (LATERAL), e não por tipo/protocolo. Filtrar a view por
 * protocolo ou por tipo estourou o tempo limite da réplica em 27/11/2026; por
 * assignment é o mesmo acesso que `base.ts` já usa e responde em segundos.
 */
const SQL_CLASSIFICACAO = /* sql */ `
WITH alvo AS MATERIALIZED (
    SELECT x.aid AS assignment_id, s.protocol, s.slot_efetivo
      FROM unnest($1::bigint[]) AS x(aid)
      CROSS JOIN LATERAL (
          SELECT max(v.protocol) AS protocol,
                 min(v.begin_date_slot) AS slot_efetivo,
                 count(*) AS slots
            FROM erp.v_service_desk_slots_productivity_informative v
           WHERE v.assignment_id = x.aid
      ) s
     WHERE s.slots > 0
),
checklist AS (
    SELECT ai.protocol,
           max(CASE WHEN lower(item->>'label') LIKE 'pedido do cliente%' THEN item->>'value' END) AS pedido_valor
      FROM erp.assignment_incidents ai
      JOIN alvo a ON a.protocol = ai.protocol
      CROSS JOIN LATERAL (
          SELECT CASE WHEN jsonb_typeof(ai.beginning_checklist::jsonb) = 'array'
                        THEN ai.beginning_checklist::jsonb
                      ELSE (SELECT jsonb_agg(v) FROM jsonb_each(ai.beginning_checklist::jsonb) AS e(k, v))
                 END AS arr
      ) n
      CROSS JOIN LATERAL jsonb_array_elements(n.arr) AS item
     WHERE ai.beginning_checklist IS NOT NULL AND ai.beginning_checklist <> ''
       AND left(btrim(ai.beginning_checklist), 1) IN ('[', '{')
     GROUP BY ai.protocol
),
rel AS MATERIALIZED (
    SELECT r.assignment_id, r.description, r.beginning_date,
           (r.description ILIKE '%Motivo da Data:%') AS is_mask,
           ( (r.title ILIKE '%Field Service%' OR r.title ILIKE '%Atendimento%solicita%')
             AND (r.description ILIKE '%agendamento%' OR r.description ILIKE '%agendado%')
             AND r.description ILIKE '%turno%' ) AS is_agend
      FROM erp.reports r
      JOIN alvo a ON a.assignment_id = r.assignment_id
     WHERE r.description ILIKE '%Motivo da Data:%'
        OR ( (r.title ILIKE '%Field Service%' OR r.title ILIKE '%Atendimento%solicita%')
             AND r.description ILIKE '%turno%' )
),
mascara AS (
    SELECT assignment_id,
           (substring(lower(norm.txt) from 'motivo da data:(.*?)conforme agenda')  ~ '\\([^)]*x[^)]*\\)') AS conforme_marc,
           (substring(lower(norm.txt) from 'conforme agenda(.*?)pedido do cliente') ~ '\\([^)]*x[^)]*\\)') AS pedido_marc
      FROM ( SELECT assignment_id, description,
                    row_number() OVER (PARTITION BY assignment_id ORDER BY beginning_date) rn
               FROM rel WHERE is_mask ) m
      CROSS JOIN LATERAL (
          SELECT replace(regexp_replace(regexp_replace(regexp_replace(
                   translate(m.description, chr(160) || chr(8199) || chr(8239), '   '),
                 '(?i)<br\\s*/?>', E'\\n', 'g'), '(?i)</p\\s*>', E'\\n', 'g'),
               '<[^>]+>', '', 'g'), '*', '') AS txt
      ) norm
     WHERE m.rn = 1
),
agend AS (
    SELECT assignment_id, data_geracao FROM (
        SELECT assignment_id, beginning_date AS data_geracao,
               row_number() OVER (PARTITION BY assignment_id ORDER BY beginning_date) rn
          FROM rel WHERE is_agend AND description ~ '\\d{2}/\\d{2}/\\d{4}'
    ) s WHERE rn = 1
)
SELECT DISTINCT ON (a.protocol)
       a.protocol::text AS protocolo,
       CASE WHEN lower(c.pedido_valor) IN ('1','sim','s','true','t','0','não','nao','n','false','f')
            THEN 'checklist' ELSE 'mascara' END AS fonte,
       CASE
           WHEN lower(c.pedido_valor) IN ('1','sim','s','true','t')        THEN 'pedido'
           WHEN lower(c.pedido_valor) IN ('0','não','nao','n','false','f') THEN 'conforme'
           WHEN m.conforme_marc AND m.pedido_marc THEN 'ambiguo'
           WHEN m.pedido_marc   THEN 'pedido'
           WHEN m.conforme_marc THEN 'conforme'
           WHEN m.assignment_id IS NOT NULL THEN 'sem_marcacao'
           ELSE 'sem_mascara'
       END AS classe,
       round((extract(epoch FROM (a.slot_efetivo - ag.data_geracao)) / 3600.0)::numeric, 4)::float8 AS espera_h
  FROM alvo a
  LEFT JOIN checklist c ON c.protocol = a.protocol
  LEFT JOIN mascara   m ON m.assignment_id = a.assignment_id
  LEFT JOIN agend     ag ON ag.assignment_id = a.assignment_id
 ORDER BY a.protocol, (c.pedido_valor IS NOT NULL) DESC
`

/** expressão SQL de "é preventiva" — mesma regra da recorrência/preventivos */
function exprPreventiva(params: unknown[]): string {
  const cats = `$${params.push([...CATEGORIAS_PREVENTIVAS])}::text[]`
  const tipos = `$${params.push([...TIPOS_PREVENTIVOS])}::text[]`
  return `coalesce(cat2.title = any(${cats}) OR it.title = any(${tipos}), false)`
}

/** Calcula a classe de todos os reparos (não preventivos) encerrados no mês. */
async function classificarMes(de: string, ate: string): Promise<MapaMes> {
  // universo neutro: SEM os filtros do usuário — o mapa serve a todos eles
  const f = porEncerramento({ ...filtrosPadrao(), de, ate })
  const w = montarWhere(f)
  const prev = exprPreventiva(w.params)
  const ids = await consultarErp<{ aid: string }>(
    /* sql */ `SELECT DISTINCT a.id::text AS aid
       ${montarFrom({ ...partesNecessarias(f), categorias: true })}
       ${w.sql} AND NOT ${prev}`,
    w.params
  )
  if (!ids.rows.length) return {}
  const r = await consultarErp<{ protocolo: string; fonte: ClasseMes['k']; classe: ClasseMes['c']; espera_h: number | null }>(
    SQL_CLASSIFICACAO,
    [ids.rows.map((x) => x.aid)]
  )
  const mapa: MapaMes = {}
  for (const x of r.rows) mapa[x.protocolo] = { c: x.classe, e: x.espera_h, k: x.fonte }
  return mapa
}

type Fatia = { mes: string; de: string; ate: string; fechado: boolean }

function hojeIso(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Meses INTEIROS do recorte: o mapa é do mês, o recorte do usuário vem depois. */
function mesesDoPeriodo(de: string, ate: string): Fatia[] {
  const hoje = hojeIso()
  const out: Fatia[] = []
  let [a, m] = de.slice(0, 7).split('-').map(Number) as [number, number]
  const p = (n: number) => String(n).padStart(2, '0')
  for (;;) {
    const mes = `${a}-${p(m)}`
    if (mes > ate.slice(0, 7)) break
    const ultimo = `${mes}-${p(new Date(a, m, 0).getDate())}`
    out.push({ mes, de: `${mes}-01`, ate: ultimo, fechado: ultimo < hoje })
    m++
    if (m > 12) {
      m = 1
      a++
    }
  }
  return out
}

const chaveMes = (mes: string) => chaveDe('agendamento-mes', { mes })

function obterMes(fatia: Fatia) {
  const chave = chaveMes(fatia.mes)
  const ttl = fatia.fechado ? TTL_MES_FECHADO : TTL_MES_ABERTO
  return memoizar<MapaMes>(chave, ttl, async () => {
    const doRedis = await lerCompartilhado<MapaMes>(chave)
    if (doRedis) return doRedis
    const mapa = await classificarMes(fatia.de, fatia.ate)
    void gravarCompartilhado(chave, mapa, ttl)
    return mapa
  })
}

/** Um mês por vez na réplica — mesmo motivo da fila da Produtividade. */
let fila: Promise<unknown> = Promise.resolve()
const ESPERA_APOS_FALHA_MS = 10 * 60_000
const falhouEm = new Map<string, number>()

/**
 * Os mapas dos meses do recorte. Mês que nunca foi calculado vai SEMPRE para
 * segundo plano — `pendentes` diz quais faltam e a tela volta a pedir. Diferente
 * da Produtividade, aqui nem um mês sozinho espera: o primeiro cálculo de
 * outubro levou 44 s em 27/11/2026, perto do corte de 60 s da tela. Mês já
 * calculado e vencido continua servido enquanto se renova (stale do memoizar).
 */
async function mapasDoPeriodo(de: string, ate: string) {
  const fatias = mesesDoPeriodo(de, ate)
  const faltando = fatias.filter((x) => espiar(chaveMes(x.mes)) === undefined)
  if (faltando.length === 0) {
    const partes = await Promise.all(fatias.map((x) => obterMes(x)))
    return { mapa: Object.assign({}, ...partes.map((p) => p.valor)) as MapaMes, pendentes: [] as string[], falharam: [] as string[] }
  }
  const agora = Date.now()
  for (const x of faltando) {
    const chave = chaveMes(x.mes)
    if (emCalculo(chave) || agora - (falhouEm.get(chave) ?? 0) < ESPERA_APOS_FALHA_MS) continue
    fila = fila
      .then(() => obterMes(x))
      .then(() => falhouEm.delete(chave))
      .catch((e) => {
        falhouEm.set(chave, Date.now())
        console.error(`[agendamento] ${x.mes}:`, e instanceof Error ? e.message : e)
      })
  }
  const prontas = fatias.filter((x) => espiar(chaveMes(x.mes)) !== undefined)
  const partes = await Promise.all(prontas.map((x) => obterMes(x)))
  return {
    mapa: Object.assign({}, ...partes.map((p) => p.valor)) as MapaMes,
    pendentes: faltando.map((x) => x.mes),
    // meses que deram erro (réplica lenta) e esperam 10 min para nova tentativa
    falharam: faltando.filter((x) => agora - (falhouEm.get(chaveMes(x.mes)) ?? 0) < ESPERA_APOS_FALHA_MS).map((x) => x.mes),
  }
}

// ── recorte do usuário ───────────────────────────────────────────────────

export type LinhaAgendamento = {
  protocolo: string
  criado: string
  encerrado: string
  mttrHoras: number
  tipo: string | null
  cidade: string | null
  bairro: string | null
  classe: CodigoAgendamento
  /** motivo fino quando a classe é "sem informação" */
  motivo: string | null
  /** espera do agendamento em horas; null sem relato de agendamento */
  esperaHoras: number | null
  fonte: 'Checklist' | 'Máscara (texto)' | null
}

function classeDaLinha(ehPrev: boolean, x: ClasseMes | undefined): Pick<LinhaAgendamento, 'classe' | 'motivo' | 'esperaHoras' | 'fonte'> {
  if (ehPrev) return { classe: 'prev', motivo: null, esperaHoras: null, fonte: null }
  if (!x) return { classe: 'sem', motivo: MOTIVO_SEM.sem_agenda!, esperaHoras: null, fonte: null }
  const fonte = x.k === 'checklist' ? 'Checklist' : 'Máscara (texto)'
  if (x.c === 'conforme' || x.c === 'pedido') return { classe: x.c, motivo: null, esperaHoras: x.e, fonte }
  return { classe: 'sem', motivo: MOTIVO_SEM[x.c] ?? null, esperaHoras: x.e, fonte }
}

/** o recorte só vale de outubro/2026 em diante — antes não há checklist */
function recorteValido(f: Filtros): Filtros | null {
  const de = f.de < INICIO_AGENDAMENTO ? INICIO_AGENDAMENTO : f.de
  if (de > f.ate) return null
  return { ...f, de }
}

async function linhasDoRecorte(f: Filtros) {
  const fv = recorteValido(f)
  if (!fv) return { linhas: [] as LinhaAgendamento[], pendentes: [] as string[], falharam: [] as string[], de: null as string | null, ms: 0 }
  const t0 = Date.now()
  const { mapa, pendentes, falharam } = await mapasDoPeriodo(fv.de, fv.ate)
  const fe = porEncerramento(fv)
  const w = montarWhere(fe)
  const prev = exprPreventiva(w.params)
  const r = await consultarErp<{
    protocolo: string
    criado: string
    encerrado: string
    mttr_h: number
    tipo: string | null
    cidade: string | null
    bairro: string | null
    eh_prev: boolean
    mes: string
  }>(
    /* sql */ `
    SELECT DISTINCT ON (ai.protocol)
           ai.protocol::text AS protocolo,
           to_char(a.created, 'YYYY-MM-DD HH24:MI') AS criado,
           to_char(a.conclusion_date, 'YYYY-MM-DD HH24:MI') AS encerrado,
           round((${EXPR.mttrHoras})::numeric, ${CASAS_HORA})::float8 AS mttr_h,
           it.title AS tipo, p.city AS cidade, p.neighborhood AS bairro,
           ${prev} AS eh_prev,
           to_char(a.conclusion_date, 'YYYY-MM') AS mes
    ${montarFrom({ ...partesNecessarias(fe), categorias: true })}
    ${w.sql}
    ORDER BY ai.protocol`,
    w.params
  )
  const pend = new Set(pendentes)
  const linhas: LinhaAgendamento[] = r.rows
    // mês ainda sendo calculado: fora da conta até chegar, para não virar
    // "sem informação" um protocolo que só não foi classificado ainda
    .filter((x) => !pend.has(x.mes))
    .map((x) => ({
      protocolo: x.protocolo,
      criado: x.criado,
      encerrado: x.encerrado,
      mttrHoras: x.mttr_h,
      tipo: x.tipo,
      cidade: x.cidade,
      bairro: x.bairro,
      ...classeDaLinha(x.eh_prev, mapa[x.protocolo]),
    }))
  return { linhas, pendentes, falharam, de: fv.de, ms: Date.now() - t0 }
}

/** o reparo que sai do MTTR ajustado: a pedido do cliente, agendado para ≥ LIMIAR_ESPERA_HORAS */
export const ehExcluidoDoAjustado = (l: Pick<LinhaAgendamento, 'classe' | 'esperaHoras'>) =>
  l.classe === 'pedido' && l.esperaHoras !== null && l.esperaHoras >= LIMIAR_ESPERA_HORAS

export type ItemClasseAgendamento = {
  codigo: CodigoAgendamento
  classe: string
  protocolos: number
  share: number
  mttrHoras: number | null
  /** agendamento gerado para menos de / ao menos LIMIAR_ESPERA_HORAS (null = sem relato de agendamento) */
  abaixoLimiar: number
  acimaLimiar: number
  mttrAcimaLimiar: number | null
}

export type ResultadoAgendamento = {
  data: {
    /** false = recorte inteiro antes de 01/10/2026 */
    aplicavel: boolean
    /** início efetivo (o recorte é cortado em 01/10/2026) */
    de: string | null
    protocolos: number
    mttrCheio: number | null
    mttrAjustado: number | null
    excluidosDoAjustado: number
    /** a pedido ÷ (conforme + a pedido) */
    pctPedido: number | null
    porClasse: ItemClasseAgendamento[]
  }
  meta: { pendentes: string[]; falharam: string[] }
  ms: number
}

const media = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)

export async function obterAgendamento(f: Filtros): Promise<ResultadoAgendamento> {
  const { linhas, pendentes, falharam, de, ms } = await linhasDoRecorte(f)
  const total = linhas.length
  const porClasse = (Object.keys(CLASSES_AGENDAMENTO) as CodigoAgendamento[]).map((codigo) => {
    const g = linhas.filter((l) => l.classe === codigo)
    const mais = g.filter((l) => l.esperaHoras !== null && l.esperaHoras >= LIMIAR_ESPERA_HORAS)
    return {
      codigo,
      classe: CLASSES_AGENDAMENTO[codigo],
      protocolos: g.length,
      share: total ? g.length / total : 0,
      mttrHoras: media(g.map((l) => l.mttrHoras)),
      abaixoLimiar: g.filter((l) => l.esperaHoras !== null && l.esperaHoras < LIMIAR_ESPERA_HORAS).length,
      acimaLimiar: mais.length,
      mttrAcimaLimiar: media(mais.map((l) => l.mttrHoras)),
    }
  })
  const conforme = porClasse.find((c) => c.codigo === 'conforme')!.protocolos
  const pedido = porClasse.find((c) => c.codigo === 'pedido')!.protocolos
  const ajustado = linhas.filter((l) => !ehExcluidoDoAjustado(l))
  return {
    data: {
      aplicavel: de !== null,
      de,
      protocolos: total,
      mttrCheio: media(linhas.map((l) => l.mttrHoras)),
      mttrAjustado: media(ajustado.map((l) => l.mttrHoras)),
      excluidosDoAjustado: total - ajustado.length,
      pctPedido: conforme + pedido ? pedido / (conforme + pedido) : null,
      porClasse,
    },
    meta: { pendentes, falharam },
    ms,
  }
}

/** Os protocolos da classe clicada no gráfico (filtro local `agendamento`). */
export async function obterDetalheAgendamento(f: Filtros): Promise<{
  data: LinhaAgendamento[]
  meta: { pendentes: string[] }
  ms: number
}> {
  if (!f.agendamento) return { data: [], meta: { pendentes: [] }, ms: 0 }
  const { linhas, pendentes, ms } = await linhasDoRecorte(f)
  const data = linhas
    .filter((l) => l.classe === f.agendamento)
    .sort((a, b) => b.mttrHoras - a.mttrHoras)
  return { data, meta: { pendentes }, ms }
}
