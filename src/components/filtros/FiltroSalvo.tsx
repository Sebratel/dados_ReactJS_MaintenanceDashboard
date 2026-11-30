'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { telaTemFiltros } from '@/config/telas'

/**
 * "Meu filtro" no cliente: o valor salvo (que o layout leu no servidor) e o
 * portão que o aplica quando a pessoa abre o dashboard.
 */
type Contexto = { salvo: string | null; setSalvo: (q: string | null) => void }

const Ctx = createContext<Contexto>({ salvo: null, setSalvo: () => {} })

export function ProvedorFiltroSalvo({ inicial, children }: { inicial: string | null; children: ReactNode }) {
  const [salvo, setSalvo] = useState(inicial)
  return <Ctx.Provider value={{ salvo, setSalvo }}>{children}</Ctx.Provider>
}

export const useFiltroSalvo = () => useContext(Ctx)

/**
 * QUANDO O FILTRO SALVO ENTRA — uma vez por carga da página, na primeira tela
 * de dados que abrir SEM NADA NA URL.
 *
 *   - Link com recorte (alguém mandou, favorito com filtro): vale o link.
 *   - "Limpar filtros" depois de aberto: continua limpo. Se o padrão voltasse a
 *     cada URL vazia, não haveria como ver o geral sem apagar o salvo.
 *   - Capa e Configurações não contam: quem entra pela Capa e vai ao
 *     Executivo recebe o filtro lá.
 *
 * A fase mora no MÓDULO (por carga de página no navegador), não em estado do
 * React: o layout não remonta na navegação, mas o Strict Mode monta duas vezes
 * em dev, e um `useState` inicializado com efeito colateral decidiria errado
 * na segunda. No servidor não há fase — cada requisição decide sozinha, com a
 * mesma regra, para o HTML bater com a primeira renderização do cliente.
 */
let fase: 'nova' | 'aplicando' | 'feita' = 'nova'

function precisaAplicar(salvo: string | null, urlVazia: boolean, telaDeDados: boolean): boolean {
  const quer = Boolean(salvo) && urlVazia && telaDeDados
  if (typeof window === 'undefined') return quer
  if (fase === 'nova' && telaDeDados) fase = quer ? 'aplicando' : 'feita'
  if (fase === 'aplicando' && !urlVazia) fase = 'feita'
  return fase === 'aplicando'
}

/**
 * Segura a tela até o filtro salvo estar na URL. Sem isso, cada painel
 * dispararia primeiro a consulta do recorte geral e logo depois a do recorte
 * da pessoa — na Produtividade, um mês frio custa até 1 min de réplica à toa.
 */
export function PortaoFiltroSalvo({ children }: { children: ReactNode }) {
  const { salvo } = useFiltroSalvo()
  const sp = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const aplicando = precisaAplicar(salvo, sp.toString() === '', telaTemFiltros(pathname))

  useEffect(() => {
    if (aplicando && salvo) router.replace(`${pathname}?${salvo}`, { scroll: false })
  }, [aplicando, salvo, pathname, router])

  if (aplicando) {
    return (
      <div className="pagina" aria-busy="true">
        <div className="estado">
          <div className="carregando-barra" />
          <span>Aplicando seu filtro salvo…</span>
        </div>
      </div>
    )
  }
  return <>{children}</>
}
