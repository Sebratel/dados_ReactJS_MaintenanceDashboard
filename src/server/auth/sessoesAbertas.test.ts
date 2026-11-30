import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  derrubarSessao,
  idSessao,
  ipDe,
  listarSessoesAbertas,
  registrarSessao,
  sessaoDerrubada,
} from './sessoesAbertas'
import { descreverMudancasAcesso, listarEventos, registrarEventos } from '@/server/historicoConfig'

let dir = ''
const antes = process.env.DADOS_DIR
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sessoes-'))
  process.env.DADOS_DIR = dir
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  if (antes === undefined) delete process.env.DADOS_DIR
  else process.env.DADOS_DIR = antes
})

const agora = () => Math.floor(Date.now() / 1000)

describe('sessões abertas', () => {
  it('login e renovação são a MESMA sessão; login novo é outra', () => {
    registrarSessao({ email: 'Ana@x.com', authTime: 1000, ip: '10.0.0.1', vence: agora() + 3600 })
    registrarSessao({ email: 'ana@x.com', authTime: 1000, ip: '10.0.0.1', vence: agora() + 3500 })
    expect(listarSessoesAbertas()).toHaveLength(1)
    registrarSessao({ email: 'ana@x.com', authTime: 2000, ip: '10.0.0.2', vence: agora() + 3600 })
    expect(listarSessoesAbertas()).toHaveLength(2)
  })

  it('token vencido sai da lista', () => {
    registrarSessao({ email: 'a@x.com', authTime: 1000, ip: '', vence: agora() - 10 })
    expect(listarSessoesAbertas()).toHaveLength(0)
  })

  it('derrubar vale só para aquele login — o login seguinte passa', () => {
    registrarSessao({ email: 'a@x.com', authTime: 1000, ip: '', vence: agora() + 3600 })
    expect(sessaoDerrubada('a@x.com', 1000)).toBe(false)
    expect(derrubarSessao(idSessao('a@x.com', 1000), 'admin@x.com')?.email).toBe('a@x.com')
    expect(sessaoDerrubada('A@x.com', 1000)).toBe(true)
    expect(sessaoDerrubada('a@x.com', 2000)).toBe(false)
    expect(listarSessoesAbertas()).toHaveLength(0)
  })

  it('token sem auth_time nunca é tratado como derrubado', () => {
    expect(sessaoDerrubada('a@x.com', 0)).toBe(false)
  })

  it('derrubar sessão inexistente não marca nada', () => {
    expect(derrubarSessao('ninguem@x.com|1', 'admin@x.com')).toBeNull()
  })

  it('IP: o primeiro do x-forwarded-for', () => {
    expect(ipDe(new Headers({ 'x-forwarded-for': '186.219.134.2, 10.0.0.5' }))).toBe('186.219.134.2')
    expect(ipDe(new Headers())).toBe('')
  })
})

describe('histórico da Configurações', () => {
  it('mais novo primeiro; filtro por quem fez OU por quem foi afetado', () => {
    registrarEventos('admin@x.com', [{ texto: 'mudou o papel de a@x.com', alvo: 'a@x.com' }])
    registrarEventos('outro@x.com', [{ texto: 'removeu o provedor de IA' }])
    expect(listarEventos().map((e) => e.quem)).toEqual(['outro@x.com', 'admin@x.com'])
    expect(listarEventos('A@x.com')).toHaveLength(1)
    expect(listarEventos('admin@x.com')).toHaveLength(1)
    expect(listarEventos('zzz@x.com')).toHaveLength(0)
  })

  it('descreve papel, remoção e lista de tela comparando antes e depois', () => {
    const frases = descreverMudancasAcesso(
      {
        usuarios: [
          { email: 'a@x.com', papel: 'viewer' },
          { email: 'b@x.com', papel: 'admin' },
        ],
        telas: [{ tela: 'produtividade', modo: 'todos', emails: [] }],
      },
      {
        usuarios: [
          { email: 'a@x.com', papel: 'admin' },
          { email: 'c@x.com', papel: 'viewer' },
        ],
        telas: [{ tela: 'produtividade', modo: 'lista', emails: ['a@x.com'] }],
      },
      (id) => (id === 'produtividade' ? 'Produtividade' : id)
    ).map((f) => f.texto)
    expect(frases).toEqual([
      'mudou o papel de a@x.com (visualizador → administrador)',
      'removeu b@x.com da lista de usuários (era administrador)',
      'mudou o papel de c@x.com (sem papel (visualizador) → visualizador)',
      'mudou o acesso à tela Produtividade (todos → só a lista)',
      'deu acesso à tela Produtividade para a@x.com',
    ])
  })

  it('nada mudou, nada registrado', () => {
    const foto = { usuarios: [{ email: 'a@x.com', papel: 'viewer' }], telas: [] }
    expect(descreverMudancasAcesso(foto, foto, (id) => id)).toEqual([])
  })
})
