import { consultarErp } from '@/server/db/erp'
import type { Filtros } from '@/lib/filtros'
import {
  CATALOGOS_MANUTENCAO,
  CATALOGO_SUPORTE,
  CLIENTES_TESTE,
  STATUS_CANCELADO,
  TIPOS_ENTRADA_SUPORTE,
} from '@/config/regras-negocio'
import { montarFrom } from './base'

export type GrupoEntrada = 'suporte' | 'campo' | 'outros'

export type LinhaCatalogoEntrada = {
  catalogo: string
  grupo: GrupoEntrada
  /** protocolos por período (a chave de `MesEntrada.mes`) */
  porMes: Record<string, number>
  total: number
}

export type MesEntrada = {
  /**
   * O período. Granularidade mês: 'YYYY-MM' (como sempre foi); dia e semana:
   * 'YYYY-MM-DD' do início (semana começa na segunda, como o resto da tela).
   */
  mes: string
  suporte: number
  campo: number
  outros: number
  total: number
  /** campo ÷ total: quanto do que entrou foi a campo */
  pctCampo: number | null
}

export type ResultadoSuporteCampo = {
  data: { meses: MesEntrada[]; catalogos: LinhaCatalogoEntrada[]; total: MesEntrada }
  ms: number
}

/**
 * QUANTO DO QUE ENTRA PELO SUPORTE VAI A CAMPO — Executivo, pedido da
 * Manutenção em 25/11/2026 ("quantos foram tratados pelo Suporte, que represou
 * a ida a campo, × quantos foram a campo").
 *
 * NÃO usa o universo de `montarWhere`, e de propósito: aquele universo é só a
 * Manutenção, e a pergunta aqui é justamente o que NÃO chegou a ela. O recorte
 * é o do BI (com uma troca de tipo em 27/11/2026 — ver `TIPOS_ENTRADA_SUPORTE`):
 * os três tipos de entrada, qualquer
 * catálogo, cancelados fora.
 *
 * Da barra de filtros só valem período (por criação), cidade e bairro. Equipe,
 * catálogo, tipo e status DEFINEM as colunas deste painel — filtrar por eles
 * esvaziaria um dos lados. Base também não: base vem da agenda de campo, e o
 * que o Suporte resolveu não tem agenda.
 *
 * Segue a GRANULARIDADE da barra desde 09/12/2026 (pedido da Manutenção:
 * "últimos 7 dias agrupou, o ideal é mostrar dia a dia"). Antes era sempre por
 * mês, como o pivô do BI — que continua sendo o resultado com "Mês".
 */
export async function obterSuporteCampo(f: Filtros): Promise<ResultadoSuporteCampo> {
  const params: unknown[] = []
  const p = (v: unknown) => `$${params.push(v)}`
  const cond = [
    `a.created >= ${p(f.de)}::date`,
    `a.created < (${p(f.ate)}::date + interval '1 day')`,
    `it.title = any(${p([...TIPOS_ENTRADA_SUPORTE])}::text[])`,
    `coalesce(st.title, '') <> ${p(STATUS_CANCELADO)}`,
    `coalesce(p.name, '') <> all(${p([...CLIENTES_TESTE])}::text[])`,
  ]
  if (f.cidade) cond.push(`p.city = any(${p(f.cidade)}::text[])`)
  if (f.bairro) cond.push(`p.neighborhood = any(${p(f.bairro)}::text[])`)
  const pSuporte = p(CATALOGO_SUPORTE)
  const pCampo = p([...CATALOGOS_MANUTENCAO])

  // valores fixos, não vindos do usuário: o zod já restringe a granularidade
  const unidade = f.granularidade === 'dia' ? 'day' : f.granularidade === 'semana' ? 'week' : 'month'
  const formato = f.granularidade === 'mes' ? 'YYYY-MM' : 'YYYY-MM-DD'
  const r = await consultarErp<{ mes: string; catalogo: string; grupo: GrupoEntrada; n: number }>(
    /* sql */ `
    SELECT to_char(date_trunc('${unidade}', a.created), '${formato}') AS mes,
           coalesce(cs.title, '(sem catálogo)') AS catalogo,
           CASE WHEN cs.title = ${pSuporte} THEN 'suporte'
                WHEN cs.title = any(${pCampo}::text[]) THEN 'campo'
                ELSE 'outros' END AS grupo,
           count(DISTINCT ai.protocol)::int AS n
    ${montarFrom()}
    WHERE ${cond.join('\n      AND ')}
    GROUP BY 1, 2, 3`,
    params
  )

  const meses = [...new Set(r.rows.map((x) => x.mes))].sort()
  const porCat = new Map<string, LinhaCatalogoEntrada>()
  const porMes = new Map<string, MesEntrada>(
    meses.map((m) => [m, { mes: m, suporte: 0, campo: 0, outros: 0, total: 0, pctCampo: null }])
  )
  for (const x of r.rows) {
    const c = porCat.get(x.catalogo) ?? { catalogo: x.catalogo, grupo: x.grupo, porMes: {}, total: 0 }
    c.porMes[x.mes] = (c.porMes[x.mes] ?? 0) + x.n
    c.total += x.n
    porCat.set(x.catalogo, c)
    const m = porMes.get(x.mes)!
    m[x.grupo] += x.n
    m.total += x.n
  }
  const comPct = (m: MesEntrada): MesEntrada => ({ ...m, pctCampo: m.total ? m.campo / m.total : null })
  const listaMeses = [...porMes.values()].map(comPct)
  const total = comPct(
    listaMeses.reduce(
      (s, m) => ({ ...s, suporte: s.suporte + m.suporte, campo: s.campo + m.campo, outros: s.outros + m.outros, total: s.total + m.total }),
      { mes: 'Total', suporte: 0, campo: 0, outros: 0, total: 0, pctCampo: null } as MesEntrada
    )
  )
  // Suporte primeiro, depois campo, depois o resto — cada grupo por volume
  const ordemGrupo: Record<GrupoEntrada, number> = { suporte: 0, campo: 1, outros: 2 }
  const catalogos = [...porCat.values()].sort(
    (a, b) => ordemGrupo[a.grupo] - ordemGrupo[b.grupo] || b.total - a.total
  )
  return { ms: r.ms, data: { meses: listaMeses, catalogos, total } }
}
