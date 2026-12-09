import { describe, expect, it } from 'vitest'
import { separarVisitas } from './produtividade'

type Linha = Parameters<typeof separarVisitas>[0][number]

const visita = (p: Partial<Linha>): Linha => ({
  nivel: 'visita',
  dia: '2026-12-07',
  tecnico: null,
  papel: null,
  base: 'Base Canoas (Manutenção)',
  catalogo: 'Oper. Reparo',
  instalado: false,
  improdutiva: false,
  motivo: null,
  conta_sem_acao: false,
  protocolos: 1,
  com_dupla: 0,
  com_registro: 0,
  protocolo: '1',
  hora: '10:00',
  titular: 'ANA',
  auxiliar: null,
  tipo: 'TEC-MANUT-ACESSO-CLI-INCIDENTE/PROBLEMA',
  status: 'Encerrado',
  ...p,
})

describe('separarVisitas — a lista da tela e os totais saem da mesma linha', () => {
  // o protocolo 10 perdeu duas visitas (MAN.002 e MAN.008) e fechou no mesmo dia;
  // o 11 teve só uma improdutiva (a linha do dia não aciona contador nenhum);
  // o 12 ficou sem ação
  const rows: Linha[] = [
    visita({ protocolo: '10', instalado: true, com_dupla: 1, com_registro: 1, auxiliar: 'BIA' }),
    visita({ protocolo: '10', improdutiva: true, motivo: 'MAN.002', com_dupla: 1, com_registro: 1, auxiliar: 'BIA' }),
    visita({ protocolo: '10', improdutiva: true, motivo: 'MAN.008', com_dupla: 1, com_registro: 1, auxiliar: 'BIA' }),
    visita({ protocolo: '11' }),
    visita({ protocolo: '11', improdutiva: true, motivo: 'MAN.002' }),
    visita({ protocolo: '12', conta_sem_acao: true }),
    {
      ...visita({}),
      nivel: 'credito',
      tecnico: 'ANA',
      papel: 'Principal',
      instalado: true,
      protocolos: 1,
    },
  ]
  const { linhas, visitas } = separarVisitas(rows)

  it('agrupa como o GROUP BY antigo e soma protocolos, dupla e registro', () => {
    const agrupadas = linhas.filter((l) => l.nivel === 'visita')
    const soma = (f: (l: Linha) => boolean) =>
      agrupadas.filter(f).reduce((s, l) => s + l.protocolos, 0)
    expect(soma((l) => l.instalado)).toBe(1)
    expect(soma((l) => l.improdutiva)).toBe(3)
    expect(soma((l) => l.conta_sem_acao)).toBe(1)
    expect(agrupadas.find((l) => l.motivo === 'MAN.002')).toMatchObject({ protocolos: 2, com_dupla: 1 })
    // a linha "dia com improdutiva e sem fechamento" do 11 continua lá (decide sem ação)
    expect(agrupadas.reduce((s, l) => s + l.protocolos, 0)).toBe(6)
  })

  it('crédito do técnico passa intacto', () => {
    expect(linhas.filter((l) => l.nivel === 'credito')).toHaveLength(1)
  })

  it('uma linha da lista por visita contada: 1 produtivo + 3 improdutivas + 1 sem ação', () => {
    expect(visitas).toHaveLength(5)
    expect(visitas.filter((v) => v.resultado === 'Improdutivo').map((v) => v.motivo)).toEqual([
      'MAN.002',
      'MAN.008',
      'MAN.002',
    ])
    expect(visitas.filter((v) => v.protocolo === '10')).toHaveLength(3)
    expect(visitas.find((v) => v.resultado === 'Produtivo')?.motivo).toBeNull()
  })
})
