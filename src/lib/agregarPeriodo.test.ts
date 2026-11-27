import { describe, expect, test } from 'vitest'
import { agruparProdutividade, inicioDoPeriodo } from './agregarPeriodo'

const dia = (d: string, produtivo: number, improdutivo: number, semAcao = 0) => ({
  dia: d,
  produtivo,
  improdutivo,
  semAcao,
  totalVisitasReais: produtivo + improdutivo,
})

describe('inicioDoPeriodo', () => {
  test('semana começa na segunda, como o date_trunc do Postgres', () => {
    expect(inicioDoPeriodo('2026-11-23', 'semana')).toBe('2026-11-23') // segunda
    expect(inicioDoPeriodo('2026-11-29', 'semana')).toBe('2026-11-23') // domingo
    expect(inicioDoPeriodo('2026-11-01', 'semana')).toBe('2026-10-26') // domingo, semana de outubro
  })
  test('mês e dia', () => {
    expect(inicioDoPeriodo('2026-11-25', 'mes')).toBe('2026-11-01')
    expect(inicioDoPeriodo('2026-11-25 00:00:00', 'dia')).toBe('2026-11-25')
  })
})

describe('agruparProdutividade', () => {
  test('a assertividade do mês sai da soma, não da média das diárias', () => {
    const [m] = agruparProdutividade([dia('2026-11-01', 1, 2), dia('2026-11-02', 150, 10)], 'mes')
    expect(m!.produtivo).toBe(151)
    expect(m!.totalVisitasReais).toBe(163)
    expect(m!.assertividadeCampo).toBeCloseTo(151 / 163)
  })
  test('sem visita real, assertividade nula (não zero)', () => {
    const [m] = agruparProdutividade([dia('2026-11-01', 0, 0, 4)], 'mes')
    expect(m!.assertividadeCampo).toBeNull()
    expect(m!.semAcao).toBe(4)
  })
  test('meses em ordem', () => {
    const r = agruparProdutividade([dia('2026-11-03', 1, 0), dia('2026-10-30', 1, 0)], 'mes')
    expect(r.map((x) => x.periodo)).toEqual(['2026-10-01', '2026-11-01'])
  })
})
