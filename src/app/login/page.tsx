import type { Metadata } from 'next'
import { Suspense } from 'react'
import { dominioPermitido, obterConfigFirebase } from '@/server/auth/configCliente'
import { lerConfigHub } from '@/server/auth/hubSso'
import { TelaLogin } from './TelaLogin'

export const metadata: Metadata = {
  title: 'Entrar · MAN - Manutenção FTTX | Sebratel',
}

/**
 * A configuração do Firebase é lida AQUI, no servidor, e desce como prop.
 *
 * `force-dynamic` é o que garante isso: sem ele, a página seria pré-renderizada
 * no `next build` e a configuração ficaria congelada no HTML do momento da
 * construção da imagem — que é exatamente quando as variáveis não existem.
 */
export const dynamic = 'force-dynamic'

export default function PaginaLogin() {
  // Entrada pelo HUBBI: só os booleanos e o link descem — o segredo fica aqui.
  const hub = lerConfigHub()
  return (
    <Suspense fallback={null}>
      <TelaLogin
        // com HUB_ONLY a configuração do Firebase nem sai do servidor
        config={hub.hubOnly ? null : obterConfigFirebase()}
        dominio={dominioPermitido()}
        hub={{ ligado: hub.ligado, hubOnly: hub.hubOnly, url: hub.hubUrl }}
      />
    </Suspense>
  )
}
