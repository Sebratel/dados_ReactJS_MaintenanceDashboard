import type { Filtros } from '@/lib/filtros'
import { chaveDe, emCalculo, espiar, memoizar } from '@/server/cache'
import { gravarCompartilhado, lerCompartilhado } from '@/server/cacheCompartilhado'
import { fatiarPorMes, obterProdutividade, type Fatia, type PontoProdutividadeDia } from './produtividade'

export type ResultadoSerieProdutividade = {
  data: { porDia: PontoProdutividadeDia[] }
  meta: {
    /** meses ('YYYY-MM') ainda sendo calculados; a tela volta a pedir até esvaziar */
    pendentes: string[]
    meses: number
    /** meses que deram erro (ERP lento) e esperam 10 min para nova tentativa */
    falharam?: string[]
  }
  ms: number
}

const TTL_MES_FECHADO = 86_400
const TTL_MES_ABERTO = 600

/** O que muda o resultado da Produtividade: tudo menos eixo, granularidade e os locais. */
function recorteProdutividade(f: Filtros): Filtros {
  return { ...f, eixo: 'criacao', granularidade: 'dia', dim: 'cidade', limite: 12, celula: undefined, classeRec: undefined }
}

/**
 * Fila de UM cálculo por vez, compartilhada pelo processo: o ano frio são ~11
 * consultas pesadas, e disparar todas juntas na réplica é exatamente o que a
 * deixou lenta em 24/11/2026 (consultas empilhadas disputando memória).
 */
let fila: Promise<unknown> = Promise.resolve()

/**
 * Mês que falhou (em geral, tempo esgotado na réplica) não volta para a fila
 * antes de 10 min. Sem isso, a tela — que pede de novo a cada 20 s enquanto há
 * pendente — reenfileiraria o mesmo mês pesado a cada volta, martelando a
 * réplica exatamente quando ela está lenta (visto em 25/11/2026).
 */
const ESPERA_APOS_FALHA_MS = 10 * 60_000
const falhouEm = new Map<string, number>()

async function calcularFatia(f: Filtros, fatia: Fatia, chave: string) {
  const ttl = fatia.fechado ? TTL_MES_FECHADO : TTL_MES_ABERTO
  return memoizar(chave, ttl, async () => {
    const doRedis = await lerCompartilhado<PontoProdutividadeDia[]>(chave)
    if (doRedis) return doRedis
    const r = await obterProdutividade({ ...f, de: fatia.de, ate: fatia.ate })
    const porDia = r.data.porDia
    void gravarCompartilhado(chave, porDia, ttl)
    return porDia
  })
}

/**
 * SÉRIE DE PRODUTIVIDADE E ASSERTIVIDADE PARA O EXECUTIVO — pedido da
 * Manutenção em 25/11/2026 (produtivas em quantidade e assertividade de campo
 * por mês, junto de entrantes e MTTR).
 *
 * É a mesma Produtividade, calculada MÊS A MÊS e guardada por mês: mês fechado
 * não muda, então fica 24 h; o corrente, 10 min. Sem isso o ano inteiro numa
 * consulta só levava ~147 s em 25/11/2026 e a tela cortava em 60 s.
 *
 * Com mais de um mês faltando, responde NA HORA com os que já existem e manda
 * calcular o resto em segundo plano, um por vez; `meta.pendentes` diz quais
 * faltam e a tela volta a pedir até esvaziar. Com um mês só faltando, espera
 * por ele — é o caso do dia a dia, e aí a resposta sai completa.
 */
export async function obterSerieProdutividade(f: Filtros): Promise<ResultadoSerieProdutividade> {
  const t0 = Date.now()
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = new Date()
  const hoje = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const base = recorteProdutividade(f)
  const fatias = fatiarPorMes(f.de, f.ate, hoje).map((fatia) => ({
    fatia,
    chave: chaveDe('produtividade-mes', { ...base, de: fatia.de, ate: fatia.ate }),
  }))

  const faltando = fatias.filter((x) => espiar(x.chave) === undefined)

  if (faltando.length <= 1) {
    // caso comum: no máximo um mês para calcular — espera e responde completo
    const partes = await Promise.all(fatias.map((x) => calcularFatia(base, x.fatia, x.chave)))
    return {
      data: { porDia: partes.flatMap((p) => p.valor) },
      meta: { pendentes: [], meses: fatias.length },
      ms: Date.now() - t0,
    }
  }

  const agora = Date.now()
  const emEspera = faltando.filter((x) => agora - (falhouEm.get(x.chave) ?? 0) < ESPERA_APOS_FALHA_MS)
  for (const x of faltando) {
    if (emCalculo(x.chave) || emEspera.includes(x)) continue
    fila = fila
      .then(() => calcularFatia(base, x.fatia, x.chave))
      .then(() => falhouEm.delete(x.chave))
      .catch((e) => {
        falhouEm.set(x.chave, Date.now())
        console.error(`[serieProdutividade] ${x.fatia.mes}:`, e instanceof Error ? e.message : e)
      })
  }

  const prontas = fatias.filter((x) => espiar(x.chave) !== undefined)
  // as prontas passam por memoizar para renovar o mês corrente vencido
  const partes = await Promise.all(prontas.map((x) => calcularFatia(base, x.fatia, x.chave)))
  return {
    data: { porDia: partes.flatMap((p) => p.valor) },
    meta: {
      pendentes: faltando.map((x) => x.fatia.mes),
      meses: fatias.length,
      falharam: emEspera.map((x) => x.fatia.mes),
    },
    ms: Date.now() - t0,
  }
}
