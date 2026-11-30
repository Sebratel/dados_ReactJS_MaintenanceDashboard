import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { extrairFiltroSalvavel, mesmoFiltro, restringirFiltro, resumoFiltro } from './filtroSalvo'
import { lerFiltroSalvo, removerFiltroSalvo, salvarFiltroSalvo } from '@/server/filtroSalvo'

describe('extrairFiltroSalvavel', () => {
  it('guarda só as dimensões — período, eixo e cortes de tela ficam de fora', () => {
    const q =
      'de=2026-01-01&ate=2026-11-30&eixo=agenda&granularidade=mes&metrica=reparos' +
      '&cidade=Canoas~Esteio&equipe=Equipe+Field+Service&status=Aberto'
    expect(extrairFiltroSalvavel(q)).toBe(
      'cidade=Canoas%7EEsteio&equipe=Equipe+Field+Service&status=Aberto'
    )
  })

  it('URL sem dimensão nenhuma vira vazio (nada a salvar)', () => {
    expect(extrairFiltroSalvavel('de=2026-11-01&ate=2026-11-30&cidade=')).toBe('')
  })
})

describe('mesmoFiltro', () => {
  it('ignora a ordem dos valores e das chaves', () => {
    expect(mesmoFiltro('cidade=Canoas~Esteio&status=A', 'status=A&cidade=Esteio~Canoas')).toBe(true)
  })
  it('um valor a mais já é outro recorte', () => {
    expect(mesmoFiltro('cidade=Canoas', 'cidade=Canoas~Esteio')).toBe(false)
    expect(mesmoFiltro('cidade=Canoas', 'cidade=Canoas&tipo=X')).toBe(false)
  })
})

describe('restringirFiltro (Preventivos poda tipos de reparo)', () => {
  it('tira o que a tela não aceita e some com a chave se esvaziar', () => {
    expect(restringirFiltro('cidade=Canoas&tipo=REPARO~PREV', { tipo: ['PREV'] })).toBe(
      'cidade=Canoas&tipo=PREV'
    )
    expect(restringirFiltro('cidade=Canoas&tipo=REPARO', { tipo: ['PREV'], catalogo: null })).toBe(
      'cidade=Canoas'
    )
  })
})

describe('resumoFiltro', () => {
  it('um valor aparece por extenso; vários, pela contagem', () => {
    const rot = { base: 'Base', cidade: 'Cidade', bairro: 'Bairro', equipe: 'Equipe', catalogo: 'Catálogo', tipo: 'Tipo', status: 'Status', categoria2: 'Categoria 2', tecnico: 'Técnico' }
    expect(resumoFiltro('status=A~B&cidade=Canoas', rot)).toEqual([
      'Cidade: Canoas',
      'Status: 2 selecionados',
    ])
  })
})

describe('arquivo de filtros salvos', () => {
  let dir = ''
  const antes = process.env.DADOS_DIR
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'filtro-salvo-'))
    process.env.DADOS_DIR = dir
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    if (antes === undefined) delete process.env.DADOS_DIR
    else process.env.DADOS_DIR = antes
  })

  it('cada e-mail tem o seu; salva saneado; remove só o próprio', () => {
    expect(lerFiltroSalvo('gerson@x.com')).toBeNull()

    salvarFiltroSalvo('Gerson@X.com ', 'de=2026-01-01&cidade=Canoas&eixo=agenda')
    salvarFiltroSalvo('outra@x.com', 'status=Aberto')

    expect(lerFiltroSalvo('gerson@x.com')).toBe('cidade=Canoas')
    expect(lerFiltroSalvo('outra@x.com')).toBe('status=Aberto')
    expect(readFileSync(join(dir, 'filtros-salvos.json'), 'utf8')).not.toContain('2026-01-01')

    removerFiltroSalvo('gerson@x.com')
    expect(lerFiltroSalvo('gerson@x.com')).toBeNull()
    expect(lerFiltroSalvo('outra@x.com')).toBe('status=Aberto')
  })

  it('recusa salvar sem dimensão nenhuma (só período)', () => {
    expect(() => salvarFiltroSalvo('a@x.com', 'de=2026-01-01&ate=2026-01-31')).toThrow()
  })
})
