import { describe, expect, it } from 'vitest'
import { fmtMesRecortado } from './formato'

describe('fmtMesRecortado — o rótulo diz o pedaço do mês que o filtro pegou', () => {
  it('mês inteiro no filtro: o nome do mês', () => {
    expect(fmtMesRecortado('2026-11', '2026-11-01', '2026-11-30')).toBe('nov/26')
    expect(fmtMesRecortado('2026-11', '2026-09-15', '2026-12-31')).toBe('nov/26')
  })
  it('um dia só: o dia', () => {
    expect(fmtMesRecortado('2026-12', '2026-12-09', '2026-12-09')).toBe('09/12')
  })
  it('parte do mês: o intervalo, nas duas pontas do filtro', () => {
    expect(fmtMesRecortado('2026-12', '2026-12-01', '2026-12-09')).toBe('01–09/12')
    expect(fmtMesRecortado('2026-11', '2026-11-20', '2026-12-09')).toBe('20–30/11')
    expect(fmtMesRecortado('2026-12', '2026-11-20', '2026-12-09')).toBe('01–09/12')
  })
})
