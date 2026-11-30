'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { buscarJson } from '@/lib/clienteHttp'
import { Icone } from '@/components/Icone'

/**
 * Sessões abertas — quem está com o dashboard aberto agora, e o botão de
 * derrubar. "Aberta" = token ainda válido: fechou o navegador, sai da lista em
 * até ~1 h. Ver server/auth/sessoesAbertas.ts.
 */
type Sessao = {
  id: string
  email: string
  ip: string
  inicio: string
  ultimoUso: string
  vence: number
}
type Resposta = { sessoes: Sessao[]; minha: string }

const dataHora = (d: Date) =>
  d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' })

export function AbaSessoes() {
  const qc = useQueryClient()
  const [erro, setErro] = useState<string | null>(null)
  const { data, isLoading, error } = useQuery({
    queryKey: ['config', 'sessoes'],
    queryFn: () => buscarJson<Resposta>('/api/config/sessoes'),
    refetchInterval: 30_000,
  })

  const derrubar = useMutation({
    mutationFn: (id: string) =>
      buscarJson<Resposta>(`/api/config/sessoes?id=${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (novo) => {
      qc.setQueryData(['config', 'sessoes'], novo)
      void qc.invalidateQueries({ queryKey: ['config', 'historico'] })
      setErro(null)
    },
    onError: (e: unknown) => setErro(e instanceof Error ? e.message : String(e)),
  })

  if (isLoading) {
    return (
      <div className="estado" role="status" aria-label="Carregando">
        <div className="carregando-barra" />
      </div>
    )
  }
  if (error || !data) {
    return (
      <div className="estado erro" role="alert">
        {error instanceof Error ? error.message : 'Não consegui listar as sessões.'}
      </div>
    )
  }

  return (
    <div className="cfg-bloco">
      <p className="cfg-nota">
        Quem está com o dashboard aberto agora ({data.sessoes.length}). <strong>Derrubar</strong>{' '}
        encerra a sessão na hora: a pessoa volta ao login com o aviso e precisa entrar de novo
        pelo Google. Não bloqueia a conta — para tirar o que ela vê, use os papéis e o acesso
        por tela.
      </p>
      {erro && (
        <div className="banner error" role="alert">
          <Icone nome="alerta" tamanho={14} /> {erro}
        </div>
      )}
      <div className="tabela-caixa">
        <table className="tabela">
          <thead>
            <tr>
              <th className="texto">Pessoa</th>
              <th className="texto">IP</th>
              <th className="texto">Entrou em</th>
              <th className="texto">Último uso</th>
              <th className="texto">Token vence</th>
              <th aria-label="Ações" />
            </tr>
          </thead>
          <tbody>
            {data.sessoes.length === 0 && (
              <tr>
                <td colSpan={6} className="texto">Nenhuma sessão aberta.</td>
              </tr>
            )}
            {data.sessoes.map((s) => {
              const minha = s.id === data.minha
              return (
                <tr key={s.id}>
                  <td className="texto">
                    {s.email}
                    {minha && <span className="cfg-tag">esta sessão</span>}
                  </td>
                  <td className="texto">{s.ip || '—'}</td>
                  <td className="texto">{dataHora(new Date(s.inicio))}</td>
                  <td className="texto">{dataHora(new Date(s.ultimoUso))}</td>
                  <td className="texto" title="O navegador renova sozinho enquanto a aba estiver aberta">
                    {dataHora(new Date(s.vence * 1000))}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      type="button"
                      className="cfg-botao ghost"
                      disabled={minha || derrubar.isPending}
                      title={minha ? 'Para sair, use Sair no menu' : `Encerrar a sessão de ${s.email}`}
                      onClick={() => {
                        if (confirm(`Derrubar a sessão de ${s.email}? A pessoa volta ao login.`)) {
                          derrubar.mutate(s.id)
                        }
                      }}
                    >
                      Derrubar
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
