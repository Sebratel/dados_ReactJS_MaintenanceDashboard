'use client'

import { useEffect } from 'react'
import { encerrarSessao } from '@/lib/clienteHttp'

/**
 * O que a página mostra quando a sessão foi derrubada na Configurações: um
 * instante de aviso e o login, com a explicação (ver PaginaProtegida).
 */
export function SessaoEncerrada() {
  useEffect(() => {
    void encerrarSessao('derrubada')
  }, [])
  return (
    <div className="pagina">
      <div className="estado" role="alert">
        Sua sessão foi encerrada por um administrador. Levando você ao login…
      </div>
    </div>
  )
}
