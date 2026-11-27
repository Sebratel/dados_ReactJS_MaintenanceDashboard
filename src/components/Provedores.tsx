'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { ErroHttp } from '@/lib/clienteHttp'

export function Provedores({ children }: { children: React.ReactNode }) {
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // o ERP é réplica de produção: não faz sentido re-consultar a cada foco
            refetchOnWindowFocus: false,
            // uma repetição, MENOS quando a consulta esgotou o tempo no ERP
            // (504): repetir seria mais 60 s de carga na réplica lenta
            retry: (falhas, erro) => falhas < 1 && !(erro instanceof ErroHttp && erro.status === 504),
            // consultas do ano inteiro chegam a ~1s; 30s de frescor é folgado
            staleTime: 30_000,
          },
        },
      })
  )
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}
