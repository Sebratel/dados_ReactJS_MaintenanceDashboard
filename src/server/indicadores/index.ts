import type { Filtros } from '@/lib/filtros'
import { obterKpis } from './kpis'
import { obterMtta } from './mtta'
import { obterSerie } from './serie'
import { obterRanking } from './ranking'
import { obterDetalheHeatmap, obterHeatmap } from './heatmap'
import { obterSuporteCampo } from './suporteCampo'
import { obterCoeficiente } from './coeficiente'
import { obterOpcoesFiltro } from './opcoes'
import { obterProdutividade, obterVisitasProdutividade } from './produtividade'
import { obterRecorrencia } from './recorrencia'
import { obterPreventivos } from './preventivos'
import { obterOfensores } from './ofensores'
import { obterEntrantesBase } from './historico'
import { obterSerieProdutividade } from './serieProdutividade'
import { obterPredicoes, obterRiscoAbertos } from './predicoes'
import { obterAgendamento, obterDetalheAgendamento } from './agendamento'

type Resultado = { data: unknown; meta?: unknown; ms: number }

/** Indicador que não depende de filtro nenhum: uma entrada de cache só. */
const semRecorte = (_f: Filtros): Record<string, unknown> => ({})

/**
 * Registry de indicadores.
 *
 * `cacheSegundos` é o TTL no cache do servidor (`server/cache.ts`), que é o que
 * substitui o refresh do modelo Power BI. Regra para escolher o valor: quanto
 * mais caro o SQL e mais lento o dado muda, maior o TTL.
 *
 * `produtividade` é o caso extremo — varredura de texto que passa de 50 s em
 * 90 dias. O cache pesado é POR MÊS, lá dentro (produtividade.ts); aqui o TTL
 * é curto.
 *
 * `recorte` diz quais filtros entram na CHAVE do cache. Sem ele entram todos,
 * que é o certo para quem obedece à barra. As Predições não obedecem (ver
 * predicoes.ts): com a URL inteira na chave, cada período que alguém trouxesse
 * de outra tela pagaria de novo as ~15 s de consulta para devolver o mesmo
 * resultado.
 */
export const INDICADORES = {
  kpis: { tier: 1, cacheSegundos: 60, fn: obterKpis },
  mtta: { tier: 1, cacheSegundos: 120, fn: obterMtta },
  serie: { tier: 1, cacheSegundos: 60, fn: obterSerie },
  ranking: { tier: 1, cacheSegundos: 60, fn: obterRanking },
  heatmap: { tier: 1, cacheSegundos: 300, fn: obterHeatmap },
  // os protocolos de UMA célula do mapa: só o recorte e a célula entram na
  // chave — a granularidade e a dimensão não mudam a lista
  detalheHeatmap: {
    tier: 1,
    cacheSegundos: 300,
    fn: obterDetalheHeatmap,
    recorte: ({ granularidade: _g, dim: _d, limite: _l, ...resto }: Filtros) => resto,
  },
  coeficiente: { tier: 1, cacheSegundos: 300, fn: obterCoeficiente },
  // motivo do agendamento (Tempos). A classe de cada mês fica guardada lá
  // dentro (agendamento.ts); aqui é só o recorte do usuário, consulta leve.
  // TTL curto: a resposta pode vir parcial enquanto meses são calculados.
  agendamento: {
    tier: 1,
    cacheSegundos: 20,
    fn: obterAgendamento,
    recorte: ({ eixo: _e, granularidade: _g, dim: _d, limite: _l, celula: _c, classeRec: _r, agendamento: _a, ...resto }: Filtros) => resto,
  },
  detalheAgendamento: {
    tier: 1,
    cacheSegundos: 20,
    fn: obterDetalheAgendamento,
    recorte: ({ eixo: _e, granularidade: _g, dim: _d, limite: _l, celula: _c, classeRec: _r, ...resto }: Filtros) => resto,
  },
  // só período, granularidade, cidade e bairro mudam o resultado (ver suporteCampo.ts)
  suporteCampo: {
    tier: 1,
    cacheSegundos: 600,
    fn: obterSuporteCampo,
    recorte: (f: Filtros) => ({
      de: f.de,
      ate: f.ate,
      granularidade: f.granularidade,
      cidade: f.cidade,
      bairro: f.bairro,
    }),
  },
  opcoes: { tier: 1, cacheSegundos: 1800, fn: obterOpcoesFiltro },
  // eixo e granularidade não mudam a consulta (é sempre pelo dia agendado, e a
  // tela soma o diário): fora da chave, trocar "Dia" por "Mês" não refaz ~15 s
  // O peso está nos meses, guardados lá dentro (24 h se fechado); aqui é só a
  // soma em JS. TTL curto porque a resposta pode vir "calculando" e não pode
  // ficar presa nesse estado (30/11/2026).
  produtividade: {
    tier: 1,
    cacheSegundos: 30,
    fn: obterProdutividade,
    recorte: ({ eixo: _e, granularidade: _g, dim: _d, limite: _l, celula: _c, ...resto }: Filtros) => resto,
  },
  // a lista de visitas da Produtividade (09/12/2026): sai dos mesmos meses
  // guardados, mesmo recorte; o clique no gráfico filtra na tela
  visitasProdutividade: {
    tier: 1,
    cacheSegundos: 30,
    fn: obterVisitasProdutividade,
    recorte: ({ eixo: _e, granularidade: _g, dim: _d, limite: _l, celula: _c, ...resto }: Filtros) => resto,
  },
  recorrencia: { tier: 1, cacheSegundos: 600, fn: obterRecorrencia },
  preventivos: { tier: 1, cacheSegundos: 600, fn: obterPreventivos },
  ofensores: { tier: 1, cacheSegundos: 600, fn: obterOfensores },
  // série sobre a base de clientes na granularidade da barra (Executivo); o
  // dado muda uma vez por dia (a carga do Data Hub)
  entrantesBase: { tier: 1, cacheSegundos: 300, fn: obterEntrantesBase },
  // Produtividade mês a mês: cada mês já fica guardado lá dentro (24 h se
  // fechado), então aqui o TTL é curto — a resposta pode vir parcial enquanto
  // os meses frios são calculados, e não pode ficar presa nesse estado
  serieProdutividade: {
    tier: 1,
    cacheSegundos: 30,
    fn: obterSerieProdutividade,
    recorte: ({ eixo: _e, granularidade: _g, dim: _d, limite: _l, celula: _c, classeRec: _r, ...resto }: Filtros) => resto,
  },
  // previsão sobre entrada DIÁRIA: 3 h não esconde nada, e cada cálculo são
  // ~15 s de réplica. Os abertos mudam de hora em hora e custam ~2 s.
  predicoes: { tier: 1, cacheSegundos: 10_800, fn: obterPredicoes, recorte: semRecorte },
  riscoAbertos: { tier: 1, cacheSegundos: 600, fn: obterRiscoAbertos, recorte: semRecorte },
} satisfies Record<
  string,
  {
    tier: 1 | 2
    cacheSegundos: number
    fn: (f: Filtros) => Promise<Resultado>
    recorte?: (f: Filtros) => Record<string, unknown>
  }
>

export type SlugIndicador = keyof typeof INDICADORES

export function ehSlugValido(s: string): s is SlugIndicador {
  return Object.hasOwn(INDICADORES, s)
}
