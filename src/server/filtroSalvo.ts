import { ARQUIVO_FILTROS, gravarJson, lerJson } from '@/server/armazenamento'
import { extrairFiltroSalvavel } from '@/lib/filtroSalvo'

/**
 * O "Meu filtro" de cada pessoa, por e-mail, no diretório de dados.
 *
 * Mesmo arquivo-JSON-no-volume da matriz de acesso (ver armazenamento.ts): são
 * algumas dezenas de linhas de query string, lidas a cada abertura do layout e
 * escritas quando alguém clica em salvar. Não é dado de negócio e não toca o
 * ERP.
 *
 * Arquivo ilegível ou volume ausente: ninguém tem filtro salvo e o dashboard
 * abre como sempre abriu — `lerJson` nunca lança.
 */
type Arquivo = Record<string, { filtro: string; salvoEm: string }>

const normalizar = (email: string) => email.trim().toLowerCase()

export function lerFiltroSalvo(email: string): string | null {
  if (!email) return null
  const registro = lerJson<Arquivo>(ARQUIVO_FILTROS(), {})[normalizar(email)]
  // saneia na leitura também: um arquivo editado à mão não injeta outra chave
  const filtro = registro ? extrairFiltroSalvavel(registro.filtro ?? '') : ''
  return filtro || null
}

/** Grava e devolve o que ficou salvo (já saneado). Lança se o volume falhar. */
export function salvarFiltroSalvo(email: string, filtro: string): string {
  const limpo = extrairFiltroSalvavel(filtro)
  if (!limpo) throw new Error('nenhum filtro para salvar')
  const dados = lerJson<Arquivo>(ARQUIVO_FILTROS(), {})
  dados[normalizar(email)] = { filtro: limpo, salvoEm: new Date().toISOString() }
  gravarJson(ARQUIVO_FILTROS(), dados)
  return limpo
}

export function removerFiltroSalvo(email: string): void {
  const dados = lerJson<Arquivo>(ARQUIVO_FILTROS(), {})
  const alvo = normalizar(email)
  if (!(alvo in dados)) return
  delete dados[alvo]
  gravarJson(ARQUIVO_FILTROS(), dados)
}
