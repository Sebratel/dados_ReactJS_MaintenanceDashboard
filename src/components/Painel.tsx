'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { baixarCsv, copiar, nomeDeArquivo, paraCsv, paraTsv } from '@/lib/exportar'
import { semEmoji } from '@/lib/formato'
import { ExplicarIA } from './ExplicarIA'
import { Icone } from './Icone'
import { Segmentado } from './Segmentado'

export type ColunaTabela = {
  chave: string
  rotulo: string
  alinhar?: 'esq' | 'dir'
  /**
   * Chave da linha cujo texto vira a dica (title) da célula — para detalhe
   * que não cabe numa coluna, como o motivo escrito de um agendamento.
   */
  dica?: string
  /** dica (title) do cabeçalho — o que a sigla da coluna quer dizer */
  dicaCabecalho?: string
  /**
   * Chave da linha com o valor CRU para ordenar, quando a célula é texto
   * formatado: "100%" < "90%" e "45h" < "5h" como texto. Sem ela, ordena
   * pela própria célula (número como número, texto como texto).
   */
  ordenarPor?: string
}

type Ordem = { chave: string; desc: boolean }

/** vazio e "—" vão para o fim nos dois sentidos: ausência não é valor */
function compararCelula(a: string | number | undefined, b: string | number | undefined, desc: boolean): number {
  const vazio = (v: unknown) => v === undefined || v === null || v === '' || v === '—'
  if (vazio(a) || vazio(b)) return vazio(a) === vazio(b) ? 0 : vazio(a) ? 1 : -1
  const r =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' })
  return desc ? -r : r
}

/**
 * A altura do card, em fração da área útil da tela (padrao.css). É o que faz
 * duas faixas caberem numa tela e nenhum gráfico passar da altura da janela.
 *
 * - `v-grafico` / `v-tabela`: as duas faixas que somam uma tela (0,455 + 0,545)
 * - `v-meia`: meia tela, para duas faixas iguais
 * - `v-cheia`: a área útil inteira, para o visual que é a tela
 * - `v-auto`: altura do conteúdo — o gráfico dentro precisa de `altura` própria
 */
export type ClasseAltura = 'v-grafico' | 'v-tabela' | 'v-meia' | 'v-cheia' | 'v-auto'

export type PainelProps = {
  titulo: string
  descricao?: string
  /** rodapé curto: fonte, ressalva, tempo de consulta */
  nota?: ReactNode
  /** o gráfico; opcional só para o painel `soTabela` */
  children?: ReactNode
  /**
   * Visão de tabela — obrigatória em todo gráfico.
   * Além de acessibilidade, é o "canal de alívio" que deixa conferir o número
   * por trás de cada barra, e é ela que vai para o Copiar, o CSV e a IA.
   */
  tabela?: {
    colunas: ColunaTabela[]
    linhas: Record<string, string | number>[]
    /**
     * Clicar no cabeçalho ordena; o segundo clique inverte, o terceiro volta à
     * ordem de quem montou a tabela. Opt-in: a maioria das tabelas é a visão
     * de um gráfico e tem ordem que significa algo (período, ranking).
     */
    ordenavel?: boolean
  }
  acoes?: ReactNode
  /** posição no grid da página (ex.: ocupar duas colunas) — não mexe em altura */
  className?: string
  classe?: ClasseAltura
  carregando?: boolean
  erro?: string | null
  /**
   * Força o estado vazio. Sem isto, o painel se declara vazio quando a tabela
   * dele não tem linha — que cobre quase todos os casos.
   */
  vazio?: boolean
  /** Texto do estado vazio, quando "sem dados" não é a leitura certa (ex.: nenhum alerta). */
  textoVazio?: string
  /**
   * Painel que É uma lista: abre direto na tabela e não oferece o alternador.
   * Copiar, CSV e a leitura por IA continuam valendo; `children` é ignorado.
   */
  soTabela?: boolean
  /** Uma linha por registro (lista operacional); a tabela rola na horizontal se não couber. */
  semQuebra?: boolean
  /**
   * Abre na visão de tabela, mantendo o alternador. Para o painel cujo pedido
   * É a tabela (o pivô Suporte × Campo, no formato do BI) e o gráfico é o apoio.
   */
  abrirEmTabela?: boolean
  /**
   * Quantas linhas DESENHAR. Para lista longa (as visitas de 90 dias passam de
   * 10 mil): a tela mostra as primeiras e avisa; Copiar e CSV levam todas.
   */
  limiteTela?: number
}

/**
 * Card de visual no padrão Sebratel (o `Visual` da skill): barra na cor
 * primária com o título e as ações "desta visão", subtítulo que diz o que a
 * pessoa está vendo, corpo e rodapé.
 *
 * OS TRÊS ESTADOS NÃO SÃO OPCIONAIS. Tela de dashboard passa a vida carregando,
 * filtrando para vazio e tomando erro de rede; sem os três, o card fica branco
 * e a pessoa conclui que o número é zero.
 */
export function Painel({
  titulo,
  descricao,
  nota,
  children,
  tabela,
  acoes,
  className = '',
  classe = 'v-grafico',
  carregando = false,
  erro = null,
  vazio,
  textoVazio = 'Sem dados para este recorte.',
  soTabela = false,
  semQuebra = false,
  abrirEmTabela = false,
  limiteTela,
}: PainelProps) {
  const [modoEscolhido, setModo] = useState<'grafico' | 'tabela'>(abrirEmTabela ? 'tabela' : 'grafico')
  const modo = soTabela ? 'tabela' : modoEscolhido

  /**
   * Retorno visível do "Copiar".
   *
   * Copiar não muda nada na tela: sem confirmação, a pessoa clica, não vê nada
   * acontecer e clica de novo — ou pior, vai colar no Excel achando que copiou
   * quando o navegador recusou a permissão. Por isso o estado distingue sucesso
   * de falha, em vez de só "cliquei".
   */
  const [copia, setCopia] = useState<'nada' | 'ok' | 'erro'>('nada')

  useEffect(() => {
    if (copia === 'nada') return
    const id = setTimeout(() => setCopia('nada'), 2000)
    return () => clearTimeout(id)
  }, [copia])

  const aoCopiar = async () => {
    if (!tabela) return
    const ok = await copiar(paraTsv(tabela.colunas, linhasVisiveis))
    setCopia(ok ? 'ok' : 'erro')
  }

  const aoBaixar = () => {
    if (!tabela) return
    baixarCsv(nomeDeArquivo(titulo), paraCsv(tabela.colunas, linhasVisiveis))
  }

  const semDados = vazio ?? (tabela !== undefined && tabela.linhas.length === 0)

  const [ordem, setOrdem] = useState<Ordem | null>(null)
  const colunaOrdem = ordem && tabela?.ordenavel ? tabela.colunas.find((c) => c.chave === ordem.chave) : undefined
  const linhasVisiveis =
    tabela && ordem && colunaOrdem
      ? [...tabela.linhas].sort((x, y) => {
          const k = colunaOrdem.ordenarPor ?? colunaOrdem.chave
          return compararCelula(x[k], y[k], ordem.desc)
        })
      : (tabela?.linhas ?? [])
  const alternarOrdem = (chave: string) =>
    setOrdem((o) => (!o || o.chave !== chave ? { chave, desc: false } : !o.desc ? { chave, desc: true } : null))

  return (
    <section className={`visual ${classe} ${className}`} aria-label={titulo}>
      {/*
        `position: relative` na barra (padrao.css) ancora o balão da leitura por
        IA logo abaixo dela, sobre o corpo do card que ele explica.
      */}
      <div className="visual-cab" style={{ position: 'relative' }}>
        <h2 title={titulo}>{titulo}</h2>
        <div className="acoes">
          {/*
            Exportação só aparece na visão de tabela, e de propósito: é ali que a
            pessoa está conferindo número. No gráfico, o botão seria mais um
            controle competindo por atenção com o dado.

            A CONTAGEM DE LINHAS fica junto porque é a primeira coisa que se
            confere numa auditoria — se o gráfico mostra 12 barras e a tabela diz
            48 linhas, a divergência aparece antes de abrir o Excel.
          */}
          {/* com erro ou carregando não há tabela na tela: "0 linhas · Copiar"
              ali convidaria a exportar um vazio como se fosse o dado */}
          {tabela && modo === 'tabela' && !erro && !carregando && (
            <>
              <span style={{ fontSize: 11, opacity: 0.85 }} className="tabular">
                {tabela.linhas.length} {tabela.linhas.length === 1 ? 'linha' : 'linhas'}
              </span>
              <button
                type="button"
                onClick={aoCopiar}
                title="Copia a tabela para colar direto no Excel"
                className={`btn-cab${copia === 'ok' ? ' ok' : copia === 'erro' ? ' falhou' : ''}`}
                aria-live="polite"
              >
                <Icone nome={copia === 'ok' ? 'ok' : 'copiar'} tamanho={11} />
                {copia === 'ok' ? 'copiado' : copia === 'erro' ? 'falhou' : 'Copiar'}
              </button>
              <button
                type="button"
                onClick={aoBaixar}
                title="Baixa um arquivo CSV com o período no nome"
                className="btn-cab"
              >
                <Icone nome="baixar" tamanho={11} />
                CSV
              </button>
            </>
          )}
          {/*
            "Explicar" só aparece com tabela, porque é a tabela que vai para o
            provedor. Num painel sem visão de tabela não havia o que mandar.
          */}
          {tabela && tabela.linhas.length > 0 && (
            <ExplicarIA
              titulo={titulo}
              descricao={descricao}
              colunas={tabela.colunas}
              linhas={tabela.linhas}
            />
          )}
          {acoes}
          {tabela && !soTabela && (
            <Segmentado
              rotulo="alternar visualização"
              valor={modo}
              aoMudar={setModo}
              opcoes={[
                { valor: 'grafico', rotulo: 'Gráfico' },
                { valor: 'tabela', rotulo: 'Tabela' },
              ]}
            />
          )}
        </div>
      </div>

      {descricao && <div className="visual-sub">{descricao}</div>}

      <div className="visual-corpo">
        {erro ? (
          <div className="estado erro" role="alert">
            <span className="linha">
              <Icone nome="alerta" tamanho={14} />
              {erro}
            </span>
          </div>
        ) : carregando ? (
          <div className="estado" role="status" aria-label="Carregando">
            <div className="carregando-barra" />
          </div>
        ) : semDados ? (
          <div className="estado">{textoVazio}</div>
        ) : modo === 'grafico' || !tabela ? (
          children
        ) : (
          <div className="tabela-caixa">
            <table className={semQuebra ? 'tabela sem-quebra' : 'tabela'}>
              <thead>
                <tr>
                  {tabela.colunas.map((c) => (
                    <th
                      key={c.chave}
                      scope="col"
                      className={c.alinhar === 'dir' ? '' : 'texto'}
                      title={c.dicaCabecalho}
                      aria-sort={
                        ordem?.chave === c.chave ? (ordem.desc ? 'descending' : 'ascending') : undefined
                      }
                      onClick={tabela.ordenavel ? () => alternarOrdem(c.chave) : undefined}
                      style={tabela.ordenavel ? { cursor: 'pointer', userSelect: 'none' } : undefined}
                    >
                      {c.rotulo}
                      {ordem?.chave === c.chave && (ordem.desc ? ' ▼' : ' ▲')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(limiteTela ? linhasVisiveis.slice(0, limiteTela) : linhasVisiveis).map((l, i) => (
                  <tr key={i}>
                    {tabela.colunas.map((c) => {
                      const v = l[c.chave]
                      // emoji do banco (o ✅ das bases) sai só da TELA: Copiar e
                      // CSV levam o valor cru, que é o que bate com o Voalle
                      return (
                        <td
                          key={c.chave}
                          className={c.alinhar === 'dir' ? '' : 'texto'}
                          title={c.dica && l[c.dica] ? String(l[c.dica]) : undefined}
                        >
                          {v === undefined || v === null ? '—' : typeof v === 'string' ? semEmoji(v) : v}
                        </td>
                      )
                    })}
                  </tr>
                ))}
                {limiteTela !== undefined && linhasVisiveis.length > limiteTela && (
                  <tr>
                    <td colSpan={tabela.colunas.length} className="texto" style={{ opacity: 0.75 }}>
                      Mostrando {limiteTela} de {linhasVisiveis.length} linhas — Copiar e CSV levam
                      todas.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {nota && <div className="visual-nota">{nota}</div>}
    </section>
  )
}
