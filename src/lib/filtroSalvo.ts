/**
 * "Meu filtro": o recorte que cada pessoa salva para abrir o dashboard já
 * filtrado (pedido da Manutenção, 30/11/2026 — ex.: o coordenador que só olha
 * as cidades dele, a equipe de campo e alguns status).
 *
 * O QUE ENTRA: só os filtros de dimensão da barra. Ficam de fora, de propósito:
 *
 *   - o PERÍODO. Data fixa envelhece: quem salvasse "01/11 a 30/11" abriria a
 *     tela em janeiro olhando novembro. Sem período no salvo, vale o padrão de
 *     sempre (mês corrente). Decisão do usuário, 30/11/2026.
 *   - eixo e granularidade: são jeito de olhar, não recorte.
 *   - os cortes de uma tela só (célula do mapa, métrica do Executivo…).
 *
 * Funções puras sobre a query string: o servidor usa para sanear o que recebe,
 * a barra usa para comparar o salvo com o que está na tela.
 */
export const CHAVES_FILTRO_SALVO = [
  'base',
  'cidade',
  'bairro',
  'equipe',
  'catalogo',
  'tipo',
  'status',
  'categoria2',
  'tecnico',
] as const

export type ChaveFiltroSalvo = (typeof CHAVES_FILTRO_SALVO)[number]

/** Separador de lista na URL (o mesmo da barra de filtros). */
const SEP = '~'

/** Só as chaves salváveis, sem valor vazio, numa ordem fixa. */
export function extrairFiltroSalvavel(q: URLSearchParams | string): string {
  const origem = typeof q === 'string' ? new URLSearchParams(q) : q
  const saida = new URLSearchParams()
  for (const chave of CHAVES_FILTRO_SALVO) {
    const valores = (origem.get(chave) ?? '').split(SEP).filter((v) => v.trim() !== '')
    if (valores.length) saida.set(chave, valores.join(SEP))
  }
  return saida.toString()
}

/** Valores de cada chave salvável; chave ausente = lista vazia. */
export function listasDoFiltro(q: string): Record<ChaveFiltroSalvo, string[]> {
  const p = new URLSearchParams(q)
  return Object.fromEntries(
    CHAVES_FILTRO_SALVO.map((c) => [c, (p.get(c) ?? '').split(SEP).filter((v) => v.trim() !== '')])
  ) as Record<ChaveFiltroSalvo, string[]>
}

/** Mesmo recorte, independente da ordem dos valores dentro de cada filtro. */
export function mesmoFiltro(a: string, b: string): boolean {
  const la = listasDoFiltro(a)
  const lb = listasDoFiltro(b)
  return CHAVES_FILTRO_SALVO.every((c) => {
    const x = [...la[c]].sort()
    const y = [...lb[c]].sort()
    return x.length === y.length && x.every((v, i) => v === y[i])
  })
}

/**
 * O salvo como ele fica NUMA TELA que só aceita parte dos valores de um filtro.
 *
 * Preventivos só filtra entre os tipos e catálogos preventivos e poda o resto
 * da URL (ver BarraFiltros). Sem esta poda na comparação, quem salvou tipos de
 * reparo veria "em uso" apagar ao entrar em Preventivos sem ter mudado nada.
 */
export function restringirFiltro(
  q: string,
  permitidos: Partial<Record<ChaveFiltroSalvo, readonly string[] | null>>
): string {
  const p = new URLSearchParams(q)
  for (const [chave, lista] of Object.entries(permitidos)) {
    if (!lista) continue
    const valores = (p.get(chave) ?? '').split(SEP).filter((v) => lista.includes(v))
    if (valores.length) p.set(chave, valores.join(SEP))
    else p.delete(chave)
  }
  return extrairFiltroSalvavel(p)
}

/** "Cidade: 6 · Equipe: Equipe Field Service" — o resumo do popover. */
export function resumoFiltro(q: string, rotulos: Record<ChaveFiltroSalvo, string>): string[] {
  const l = listasDoFiltro(q)
  return CHAVES_FILTRO_SALVO.filter((c) => l[c].length).map((c) =>
    l[c].length === 1 ? `${rotulos[c]}: ${l[c][0]}` : `${rotulos[c]}: ${l[c].length} selecionados`
  )
}
