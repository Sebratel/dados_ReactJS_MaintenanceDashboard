/**
 * Soma a produtividade diária na granularidade da barra.
 *
 * A assertividade do período é RECALCULADA da soma (produtivas ÷ visitas
 * reais do período), nunca a média das assertividades diárias: média de taxas
 * daria ao domingo com 3 visitas o mesmo peso da segunda com 160.
 *
 * Semana começa na SEGUNDA, como o `date_trunc('week')` do Postgres — é o que
 * alinha estes pontos com os da série de entrantes no mesmo gráfico.
 */
export type DiaProdutividade = {
  dia: string
  produtivo: number
  improdutivo: number
  semAcao: number
  totalVisitasReais: number
}

export type PeriodoProdutividade = {
  periodo: string
  produtivo: number
  improdutivo: number
  semAcao: number
  totalVisitasReais: number
  assertividadeCampo: number | null
}

export function inicioDoPeriodo(diaIso: string, g: 'dia' | 'semana' | 'mes'): string {
  if (g === 'dia') return diaIso.slice(0, 10)
  if (g === 'mes') return `${diaIso.slice(0, 7)}-01`
  const d = new Date(`${diaIso.slice(0, 10)}T00:00:00Z`)
  const recuo = (d.getUTCDay() + 6) % 7 // segunda = 0
  d.setUTCDate(d.getUTCDate() - recuo)
  return d.toISOString().slice(0, 10)
}

export function agruparProdutividade(
  porDia: DiaProdutividade[],
  g: 'dia' | 'semana' | 'mes'
): PeriodoProdutividade[] {
  const mapa = new Map<string, PeriodoProdutividade>()
  for (const d of porDia) {
    const k = inicioDoPeriodo(d.dia, g)
    const p = mapa.get(k) ?? {
      periodo: k,
      produtivo: 0,
      improdutivo: 0,
      semAcao: 0,
      totalVisitasReais: 0,
      assertividadeCampo: null,
    }
    p.produtivo += d.produtivo
    p.improdutivo += d.improdutivo
    p.semAcao += d.semAcao
    p.totalVisitasReais += d.totalVisitasReais
    mapa.set(k, p)
  }
  return [...mapa.values()]
    .map((p) => ({ ...p, assertividadeCampo: p.totalVisitasReais > 0 ? p.produtivo / p.totalVisitasReais : null }))
    .sort((a, b) => a.periodo.localeCompare(b.periodo))
}
