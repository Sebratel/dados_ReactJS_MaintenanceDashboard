'use client'

import { useDeferredValue, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { buscarJson } from '@/lib/clienteHttp'

/**
 * Histórico de alterações da Configurações: papéis, acesso por tela, provedor
 * de IA e sessões derrubadas. Ver server/historicoConfig.ts.
 */
type Evento = { quando: string; quem: string; alvo: string | null; texto: string }

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'medium',
  })

export function AbaHistorico() {
  const [filtro, setFiltro] = useState('')
  const email = useDeferredValue(filtro.trim().toLowerCase())
  const { data, isLoading, error } = useQuery({
    queryKey: ['config', 'historico', email],
    queryFn: () =>
      buscarJson<{ eventos: Evento[] }>(
        `/api/config/historico${email ? `?email=${encodeURIComponent(email)}` : ''}`
      ),
  })

  return (
    <div className="cfg-bloco">
      <p className="cfg-nota">
        As últimas 200 mudanças de acesso, da mais nova para a mais antiga (registradas a partir de
        30/11/2026).
      </p>
      <div className="cfg-form">
        <label>
          <span>Filtrar por e-mail (exato)</span>
          <input
            type="email"
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            placeholder="quem fez ou quem foi afetado"
            style={{ minWidth: 320 }}
          />
        </label>
      </div>
      {isLoading ? (
        <div className="estado" role="status" aria-label="Carregando">
          <div className="carregando-barra" />
        </div>
      ) : error ? (
        <div className="estado erro" role="alert">
          {error instanceof Error ? error.message : String(error)}
        </div>
      ) : !data?.eventos.length ? (
        <div className="estado">Nenhuma alteração registrada{email ? ' para este e-mail' : ''}.</div>
      ) : (
        <div className="tabela-caixa" style={{ maxHeight: 520, overflow: 'auto' }}>
          <table className="tabela">
            <tbody>
              {data.eventos.map((e, i) => (
                <tr key={`${e.quando}-${i}`}>
                  <td className="texto" style={{ whiteSpace: 'nowrap', width: 170 }}>
                    {dataHora(e.quando)}
                  </td>
                  <td className="texto">
                    {e.quem} {e.texto}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
