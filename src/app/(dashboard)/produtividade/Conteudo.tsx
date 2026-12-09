'use client'

import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { parsearFiltros } from '@/lib/filtros'
import { useProdutividade, useVisitasProdutividade } from '@/lib/useIndicador'
import { Painel } from '@/components/Painel'
import { Segmentado } from '@/components/Segmentado'
import { StatTile } from '@/components/kpi/StatTile'
import { Kpis } from '@/components/kpi/Kpis'
import { ComposicaoDiaria } from '@/components/charts/ComposicaoDiaria'
import { SerieAssertividade } from '@/components/charts/SerieAssertividade'
import { RankingComposto } from '@/components/charts/RankingComposto'
import { RankingSimples } from '@/components/charts/RankingSimples'
import { fmtDec, fmtFracaoPct, fmtInt, fmtData, fmtPeriodo } from '@/lib/formato'
import { agruparProdutividade, inicioDoPeriodo } from '@/lib/agregarPeriodo'
import type { PontoProdutividadeDia, ResultadoVisita, Visita } from '@/server/indicadores/produtividade'

const NOME_PERIODO = { dia: 'dia', semana: 'semana', mes: 'mês' } as const

/** Ordenações possíveis do ranking de técnicos — cada uma responde outra pergunta. */
const ORDENS = [
  { id: 'produtivo', label: 'Produção' },
  { id: 'assertividade', label: 'Assertividade' },
  { id: 'improdutivo', label: 'Visitas perdidas' },
] as const

type Ordem = (typeof ORDENS)[number]['id']

/**
 * Famílias de motivo que podem ser abonadas na assertividade do TÉCNICO.
 *
 * Chuva, cliente ausente e pendência de infra não são falha de quem foi a campo.
 * Abonar aqui muda só a leitura por técnico — o total da operação continua
 * contando a visita perdida, porque para a empresa ela foi perdida de fato.
 */
const GRUPOS_ABONAVEIS = ['Clima', 'Cliente', 'Infra'] as const

/**
 * O CLIQUE NUM GRÁFICO (pedido da Manutenção em 09/12/2026): "clicou em
 * 'Cliente reagenda = 31', a tabela mostra os 31". Uma seleção por vez;
 * clicar de novo no mesmo pedaço desfaz. `resultado` vem do pedaço colorido
 * da barra (verde/vermelho/âmbar) — null é a barra inteira.
 */
type Selecao = {
  tipo: 'periodo' | 'tecnico' | 'motivo' | 'base' | 'catalogo'
  valor: string
  rotulo: string
  resultado: ResultadoVisita | null
}

const NOME_SELECAO: Record<Selecao['tipo'], string> = {
  periodo: 'Período',
  tecnico: 'Técnico',
  motivo: 'Motivo',
  base: 'Base',
  catalogo: 'Catálogo',
}

const TITULO_LISTA = 'Visitas do recorte'

export function ProdutividadeConteudo() {
  const sp = useSearchParams()
  const filtros = useMemo(() => parsearFiltros(Object.fromEntries(sp.entries())), [sp])
  const [ordem, setOrdem] = useState<Ordem>('produtivo')
  const [decrescente, setDecrescente] = useState(true)
  const [abonados, setAbonados] = useState<Set<string>>(new Set())

  const q = useProdutividade(filtros)
  const qv = useVisitasProdutividade(filtros)
  const [selecao, setSelecao] = useState<Selecao | null>(null)
  // recorte novo (filtro, período, granularidade) = seleção velha não vale mais
  useEffect(() => setSelecao(null), [sp])
  // com mês pendente o servidor devolve `data` vazio: não é zero, é "ainda não"
  const d = (q.data?.meta.pendentes?.length ?? 0) > 0 ? undefined : q.data?.data
  const t = d?.total

  /*
   * Cada mês é calculado à parte no servidor (ver "POR QUE MÊS A MÊS" em
   * produtividade.ts). Enquanto falta algum, a tela fica em "carregando" — um
   * total sem setembro pareceria certo e não seria.
   */
  const pendentes = q.data?.meta.pendentes ?? []
  const falharam = q.data?.meta.falharam ?? []
  const carregando = q.isLoading || (pendentes.length > 0 && falharam.length === 0)
  const fmtMes = (mes: string) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`

  const erro = q.error
    ? String(q.error.message)
    : falharam.length
      ? `O ERP não respondeu a tempo para ${falharam.map(fmtMes).join(', ')} — nova tentativa automática em até 10 min.`
      : null

  /**
   * A série respeita a granularidade da barra (pedido da Manutenção em
   * 25/11/2026: "mesmo marcando MÊS ele traz diário"). A soma é feita aqui,
   * sobre o diário que já veio — a consulta é a mesma em qualquer granularidade.
   */
  const g = filtros.granularidade
  const serieAgrupada: PontoProdutividadeDia[] = useMemo(() => {
    const porDia = d?.porDia ?? []
    if (g === 'dia') return porDia
    return agruparProdutividade(porDia, g).map((p) => {
      const totalVisitas = p.produtivo + p.improdutivo + p.semAcao
      return {
        dia: p.periodo,
        produtivo: p.produtivo,
        improdutivo: p.improdutivo,
        semAcao: p.semAcao,
        totalVisitas,
        totalVisitasReais: p.totalVisitasReais,
        assertividadeVisita: totalVisitas > 0 ? p.produtivo / totalVisitas : null,
        assertividadeCampo: p.assertividadeCampo,
      }
    })
  }, [d?.porDia, g])
  const nota = pendentes.length
    ? `Calculando ${pendentes.map(fmtMes).join(', ')} — a primeira vez de cada mês leva até 1 min; a tela completa sozinha.`
    : q.data
    ? `${fmtInt(q.data.meta.linhasMatriz)} combinações · consulta em ${fmtInt(q.data.meta.ms)} ms · ${
        q.data.meta.cache === 'miss' ? 'consultado agora' : `cache de ${fmtData(q.data.meta.geradoEm.slice(0, 10))}`
      }`
    : undefined

  /**
   * Técnicos com pouquíssima visita distorcem qualquer ranking de TAXA: quem fez
   * 1 visita e acertou aparece com 100%. O corte é declarado na tela, não
   * escondido — ver o rodapé do painel.
   *
   * ⚠️ SÓ NO GRÁFICO E SÓ ORDENANDO POR ASSERTIVIDADE (30/10/2026). Era a
   * decisão original (docs/04 item 8, 10/08: "o gráfico oculta, a tabela
   * mostra todos"), mas em 09/09 o corte passou a valer para a tabela também,
   * sem registro — e com um dia só no filtro ninguém chega a 10 atividades
   * (~5 por técnico por dia), então o painel inteiro ficava vazio. Ordenar por
   * produção ou por visitas perdidas é ordenar por CONTAGEM, que amostra
   * pequena não distorce: quem fez pouco só fica embaixo.
   */
  const MIN_VISITAS = 10

  /**
   * Aplica o abono e recalcula a assertividade do técnico.
   * O improdutivo abonado sai do numerador E do denominador — ele deixa de ser
   * julgado, não vira acerto.
   */
  const tecnicos = useMemo(() => {
    const lista = (d?.porTecnico ?? [])
      .map((x) => {
        const abonado = [...abonados].reduce(
          (soma, g) => soma + (x.improdutivoPorGrupo[g] ?? 0),
          0
        )
        const improdutivo = x.improdutivo - abonado
        const reais = x.produtivo + improdutivo
        return {
          ...x,
          // medido ANTES do abono: abonar não pode tirar ninguém do gráfico
          amostraPequena: x.totalVisitas < MIN_VISITAS,
          improdutivo,
          abonado,
          totalVisitas: x.produtivo + improdutivo + x.semAcao,
          totalVisitasReais: reais,
          assertividadeCampo: reais > 0 ? x.produtivo / reais : null,
        }
      })
    const sinal = decrescente ? 1 : -1
    const ordenada = [...lista].sort((a, b) => {
      if (ordem === 'assertividade') {
        return sinal * ((b.assertividadeCampo ?? 0) - (a.assertividadeCampo ?? 0))
      }
      if (ordem === 'improdutivo') return sinal * (b.improdutivo - a.improdutivo)
      return sinal * (b.produtivo - a.produtivo)
    })
    return ordenada
  }, [d?.porTecnico, ordem, decrescente, abonados])

  /**
   * O GRÁFICO fica em 15 barras — mais que isso vira ilegível. A TABELA (linha
   * 342 e adiante) usa `tecnicos` inteiro: é o "canal de alívio" que permite ao
   * gestor ver o time todo, inclusive quem está fora do gráfico, sem precisar
   * de outra tela. Ver a pergunta que motivou isso em docs/06.
   */
  const cortaAmostra = ordem === 'assertividade'
  const comAmostra = useMemo(() => tecnicos.filter((x) => !x.amostraPequena), [tecnicos])
  /** o corte esconderia TODO MUNDO (um dia só no filtro): mostra todos, com aviso */
  const semAmostra = cortaAmostra && tecnicos.length > 0 && comAmostra.length === 0
  const tecnicosGrafico = useMemo(
    () => (cortaAmostra && !semAmostra ? comAmostra : tecnicos).slice(0, 15),
    [cortaAmostra, semAmostra, comAmostra, tecnicos]
  )

  const totalAbonado = tecnicos.reduce((s, x) => s + x.abonado, 0)

  /** clicar no mesmo pedaço de novo desfaz; selecionar leva até a lista */
  const selecionar = (nova: Selecao) => {
    const mesma =
      selecao &&
      selecao.tipo === nova.tipo &&
      selecao.valor === nova.valor &&
      selecao.resultado === nova.resultado
    setSelecao(mesma ? null : nova)
    if (!mesma) {
      document
        .querySelector(`section[aria-label="${TITULO_LISTA}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const rotuloMotivo = useMemo(
    () => new Map((d?.motivos ?? []).map((m) => [m.codigo, m.rotulo])),
    [d?.motivos]
  )

  /**
   * A lista filtrada pelo clique. As regras de cada corte são as MESMAS dos
   * contadores — por isso o número de linhas fecha com o da barra:
   * - técnico: executor OU auxiliar, porque a produção dele conta a dupla;
   * - base/catálogo vazios caem em "(sem base)"/"(sem catalogo)", como no gráfico;
   * - período: o dia da visita cai no período do ponto clicado.
   */
  const visitasPendentes = qv.data?.meta.pendentes ?? []
  const todasVisitas: Visita[] = useMemo(
    () => (visitasPendentes.length ? [] : (qv.data?.data ?? [])),
    [qv.data, visitasPendentes.length]
  )
  const visitas = useMemo(() => {
    if (!selecao) return todasVisitas
    return todasVisitas.filter((v) => {
      if (selecao.resultado && v.resultado !== selecao.resultado) return false
      switch (selecao.tipo) {
        case 'motivo':
          return v.motivo === selecao.valor
        case 'tecnico':
          return v.tecnico === selecao.valor || v.auxiliar === selecao.valor
        case 'base':
          return (v.base ?? '(sem base)') === selecao.valor
        case 'catalogo':
          return (v.catalogo ?? '(sem catalogo)') === selecao.valor
        case 'periodo':
          return inicioDoPeriodo(v.dia, g) === selecao.valor
      }
    })
  }, [todasVisitas, selecao, g])

  /** fora do GRÁFICO pelo corte de amostra — a tabela sempre tem todos */
  const tecnicosOcultos = cortaAmostra && !semAmostra ? tecnicos.length - comAmostra.length : 0
  const baseGrafico = cortaAmostra && !semAmostra ? comAmostra.length : tecnicos.length

  /**
   * Catálogos residuais (1–2 visitas por engano de classificação) entram no
   * gráfico como barra de largura zero com um "100%" flutuando ao lado, que lê
   * como painel quebrado. Ficam só na tabela.
   */
  const catalogos = (d?.porCatalogo ?? []).filter((x) => x.totalVisitas >= 10)
  const catalogosOcultos = (d?.porCatalogo ?? []).length - catalogos.length

  return (
    <div className="pagina com-kpis">
      {/*
        Aviso necessário, não decorativo. A barra de filtros é global e mostra
        "Eixo da data" e "Granularidade" ativos, mas esta página não pode honrar
        nenhum dos dois: a matriz É protocolo × dia agendado. Sem este aviso, o
        leitor veria "Criação" selecionado e concluiria que o gráfico conta por
        data de criação — que é outro número.
      */}
      <p className="nota-tela" role="note">
        <strong>Nesta página o período é sempre pelo dia agendado</strong> — a
        produtividade é medida por visita, não por protocolo, então o{' '}
        <em>eixo da data</em> não se aplica aqui. A <em>granularidade</em> agrupa as duas
        séries abaixo (dia, semana ou mês); os demais filtros valem normalmente.
      </p>

      <Kpis rotulo="Indicadores de produtividade de campo">
        <StatTile
          rotulo="Assertividade de campo"
          valor={carregando ? '…' : fmtFracaoPct(t?.assertividadeCampo, 1)}
          contexto="produtivo ÷ visitas reais"
          destaque
        />
        <StatTile
          rotulo="Assertividade de visita"
          valor={carregando ? '…' : fmtFracaoPct(t?.assertividadeVisita, 1)}
          contexto="inclui “sem ação” no total"
        />
        <StatTile
          rotulo="Produtivos"
          valor={carregando ? '…' : fmtInt(t?.produtivo)}
          contexto="encerrou no dia da visita"
        />
        <StatTile
          rotulo="Visitas improdutivas"
          valor={carregando ? '…' : fmtInt(t?.improdutivo)}
          contexto="conta mesmo em dia produtivo"
          subirEhRuim
        />
        <StatTile
          rotulo="Sem ação"
          valor={carregando ? '…' : fmtInt(t?.semAcao)}
          contexto="agendado, nenhum desfecho"
          subirEhRuim
        />
        <StatTile
          rotulo="Média diária produtivos"
          valor={carregando ? '…' : fmtDec(t?.mediaReparosTime)}
          /*
            O DENOMINADOR FICA NO CARTÃO DE PROPÓSITO — é o que torna o número
            auditável sem abrir o código, e é o que separa esta medida da
            produção diária da operação (3.842 ÷ 30 = 128,07). O Power BI chama
            as duas de "Média Diária Produtivos" em visuais diferentes.

            O rótulo anterior era "Atividades por técnico/dia", e a Manutenção
            pediu a troca em 15/10/2026 pelo melhor dos motivos: "atividade"
            convida a entender que improdutivo entra na soma, e não entra — o
            numerador é só produtivo.
          */
          contexto={
            t
              ? `${fmtInt(t.produtivo)} produtivos ÷ ${fmtInt(t.diasTimeSomados)} dias-técnico`
              : undefined
          }
        />
        {/*
          Este cartão é o que torna o registro da dupla cobrável: hoje é processo
          não obrigatório, e o que não aparece em nenhuma tela não é acompanhado.
          Mede ADESÃO (registrou algo, inclusive "foi sozinho"), não cobertura do
          crédito — quem declara que foi sozinho cumpriu o processo.
        */}
        <StatTile
          rotulo="Registro da dupla"
          valor={
            carregando || !t
              ? '…'
              : fmtFracaoPct(
                  t.totalVisitas > 0 ? t.visitasComRegistro / t.totalVisitas : null,
                  1
                )
          }
          contexto={
            t
              ? `${fmtInt(t.visitasComDupla)} com auxiliar · ${fmtInt(t.visitasComRegistro - t.visitasComDupla)} declarados sozinho`
              : undefined
          }
        />
      </Kpis>

      <div className="titulo-grupo">
        <h2>Visão da empresa · visitas</h2>
        <p>
          Grão: protocolo × dia agendado. Uma visita feita em dupla é <strong>uma</strong>{' '}
          visita. É o total real da operação, e o único número desta página que pode ser
          somado.
        </p>
      </div>

      {/* desfecho e assertividade empilhados: mesmo eixo X, escalas diferentes */}
      <Painel
        titulo={`Desfecho das visitas por ${NOME_PERIODO[g]}`}
        classe="v-grafico"
        descricao={`Total da barra = visitas do ${NOME_PERIODO[g]}. A fatia vermelha é o que se perdeu.`}
        carregando={carregando}
        erro={erro}
        nota={nota}
        tabela={{
          colunas: [
            { chave: 'dia', rotulo: g === 'dia' ? 'Dia' : 'Período' },
            { chave: 'produtivo', rotulo: 'Produtivo', alinhar: 'dir' },
            { chave: 'improdutivo', rotulo: 'Improdutivo', alinhar: 'dir' },
            { chave: 'semAcao', rotulo: 'Sem ação', alinhar: 'dir' },
            { chave: 'total', rotulo: 'Total', alinhar: 'dir' },
            { chave: 'assertiv', rotulo: 'Assertiv. campo', alinhar: 'dir' },
          ],
          linhas: serieAgrupada.map((x) => ({
            dia: g === 'dia' ? fmtData(x.dia) : fmtPeriodo(x.dia, g),
            produtivo: fmtInt(x.produtivo),
            improdutivo: fmtInt(x.improdutivo),
            semAcao: fmtInt(x.semAcao),
            total: fmtInt(x.totalVisitas),
            assertiv: fmtFracaoPct(x.assertividadeCampo, 1),
          })),
        }}
      >
        {d && (
          <ComposicaoDiaria
            dados={serieAgrupada}
            granularidade={g}
            selecionado={selecao?.tipo === 'periodo' ? selecao.valor : null}
            aoClicar={(dia, resultado) =>
              selecionar({
                tipo: 'periodo',
                valor: dia,
                rotulo: g === 'dia' ? fmtData(dia) : fmtPeriodo(dia, g),
                resultado,
              })
            }
          />
        )}
      </Painel>

      <Painel
        titulo={`Assertividade de campo por ${NOME_PERIODO[g]}`}
        classe="v-tabela"
        descricao="Mesmo eixo X do painel acima — painel separado porque taxa e contagem não compartilham escala. Fora do dia, a taxa sai da soma do período, não da média das diárias."
        carregando={carregando}
        erro={erro}
        tabela={{
          colunas: [
            { chave: 'dia', rotulo: g === 'dia' ? 'Dia' : 'Período' },
            { chave: 'assertiv', rotulo: 'Assertiv. campo', alinhar: 'dir' },
            { chave: 'reais', rotulo: 'Visitas reais', alinhar: 'dir' },
          ],
          linhas: serieAgrupada.map((x) => ({
            dia: g === 'dia' ? fmtData(x.dia) : fmtPeriodo(x.dia, g),
            assertiv: fmtFracaoPct(x.assertividadeCampo, 1),
            reais: fmtInt(x.totalVisitasReais),
          })),
        }}
      >
        {d && (
          <SerieAssertividade
            dados={serieAgrupada}
            granularidade={g}
            selecionado={selecao?.tipo === 'periodo' ? selecao.valor : null}
            aoClicar={(dia) =>
              selecionar({
                tipo: 'periodo',
                valor: dia,
                rotulo: g === 'dia' ? fmtData(dia) : fmtPeriodo(dia, g),
                resultado: null,
              })
            }
          />
        )}
      </Painel>

      <div className="titulo-grupo">
        <h2>Visão do técnico · produção individual</h2>
      <p>
        Grão: visita × pessoa creditada. <strong>Os dois da dupla contam 1</strong> —
        crédito integral, executor e auxiliar. O executor é{' '}
        <strong>quem foi naquele dia</strong>, não o responsável do protocolo: um
        protocolo reagendado tem duas visitas de dois técnicos, e a improdutiva
        pertence a quem perdeu a visita. O auxiliar vem da perna <code>RAUX</code> do
        Voalle, mesmo método do BI de instalação, e <strong>também é do dia</strong>:
        visita sem dupla registrada naquele dia fica só com o executor — ninguém
        herda a improdutiva de um dia em que não esteve.{' '}
        {t && t.visitasComDupla > 0 && (
          <>
            {/*
              ⚠️ ESTA FRASE E O CARTÃO "Registro da dupla" MOSTRAM PERCENTUAIS
              DIFERENTES SOBRE O MESMO ASSUNTO, e por isso ela precisa citar o
              cartão em vez de fingir que ele não existe. Aqui é COBERTURA DO
              CRÉDITO (tem auxiliar para creditar); lá é ADESÃO AO PROCESSO
              (registrou alguma coisa, inclusive "fui sozinho"). O numerador é o
              mesmo; o cartão só soma mais um pedaço.

              Reportado pela Manutenção em 16/10/2026 — leu 15% no texto e 24,7%
              no cartão, a três cartões de distância, sem nada ligando os dois.
            */}
            No recorte, <strong>{fmtInt(t.visitasComDupla)}</strong> das{' '}
            {fmtInt(t.totalVisitas)} visitas — produtivas + improdutivas + sem ação —
            têm auxiliar identificado, {fmtFracaoPct(t.visitasComDupla / t.totalVisitas, 0)}.
            São os mesmos {fmtInt(t.visitasComDupla)} do cartão{' '}
            <strong>Registro da dupla</strong>: o{' '}
            {fmtFracaoPct(t.visitasComRegistro / t.totalVisitas, 1)} de lá é maior porque
            soma também as {fmtInt(t.visitasComRegistro - t.visitasComDupla)} visitas em
            que o técnico <em>declarou ter ido sozinho</em> — cumpriu o processo, só não
            há crédito de dupla para dar.{' '}
          </>
        )}
        <strong>Sem total geral de propósito</strong>: somar os técnicos passaria do
        número de atividades da operação. O total de cada técnico, esse sim, é o
        número dele.
      </p>
      </div>

      <Painel
        titulo="Produção por técnico"
        classe="v-cheia"
        /*
          O SUBTÍTULO PRECISA DIZER POR QUE A LISTA ESTÁ NESSA ORDEM.
          Relato da Manutenção em 16/10/2026: "o primeiro está ordenado do maior
          para o menor, os demais não sei qual a regra". As três ordenações
          sempre estiveram corretas — o que faltava era a tela anunciar o
          critério. Em "Produção" ele é visível (a barra verde), nas outras duas
          não era: assertividade está no rótulo e visitas perdidas não aparecia
          em lugar nenhum.
        */
        descricao={
          ordem === 'produtivo'
            ? `Ordenado por produção, ${decrescente ? 'maior → menor' : 'menor → maior'}. Rótulo à direita = assertividade de campo. Barra = volume e mix.`
            : ordem === 'assertividade'
              ? `Ordenado por assertividade, ${decrescente ? 'maior → menor' : 'menor → maior'} — é o próprio rótulo à direita. Barra = volume e mix.`
              : `Ordenado por visitas perdidas, ${decrescente ? 'maior → menor' : 'menor → maior'} — a fatia vermelha. O rótulo à direita traz quantas foram, e a assertividade ao lado.`
        }
        carregando={carregando}
        erro={erro}
        nota={
          <>
            {tecnicosOcultos > 0 &&
              `${tecnicosOcultos} técnico(s) com menos de ${MIN_VISITAS} atividades fora do gráfico nesta ordenação — em amostra pequena a taxa não é comparável. A tabela mostra todos. `}
            {semAmostra &&
              `Nenhum técnico chegou a ${MIN_VISITAS} atividades no período: o gráfico mostra todos, mas com tão poucas visitas a assertividade de um não é comparável com a de outro. `}
            {baseGrafico > tecnicosGrafico.length &&
              `Gráfico mostra os ${tecnicosGrafico.length} primeiros; a tabela tem os ${tecnicos.length} técnicos do recorte — use “inverter” para trazer os piores para o topo. `}
            {abonados.size > 0
              ? `Abonando ${[...abonados].join(', ')}: ${fmtInt(totalAbonado)} improdutivas saíram da conta do técnico. O total da operação não muda.`
              : 'Use “abonar” para tirar da conta do técnico os motivos que não são dele. O total da operação continua contando a visita perdida.'}
          </>
        }
        acoes={
          <>
            <Segmentado
              multiplo
              rotulo="abonar motivos que não são do técnico"
              prefixo="abonar"
              valor={abonados}
              aoMudar={(g) =>
                setAbonados((prev) => {
                  const novo = new Set(prev)
                  if (novo.has(g)) novo.delete(g)
                  else novo.add(g)
                  return novo
                })
              }
              opcoes={GRUPOS_ABONAVEIS.map((g) => ({ valor: g, rotulo: g }))}
            />
            <Segmentado
              rotulo="ordenar técnicos por"
              valor={ordem}
              aoMudar={setOrdem}
              opcoes={ORDENS.map((o) => ({ valor: o.id, rotulo: o.label }))}
            />
            <button
              type="button"
              onClick={() => setDecrescente((v) => !v)}
              aria-pressed={!decrescente}
              title={
                decrescente
                  ? 'Mostrando os maiores primeiro — clique para trazer os piores ao topo'
                  : 'Mostrando os piores primeiro — clique para voltar aos maiores'
              }
              className="btn-cab"
            >
              {decrescente ? '↓ maiores' : '↑ piores'}
            </button>
          </>
        }
        tabela={{
          colunas: [
            { chave: 'tecnico', rotulo: 'Técnico' },
            { chave: 'produtivo', rotulo: 'Produtivas', alinhar: 'dir' },
            { chave: 'improdutivo', rotulo: 'Improdutivas', alinhar: 'dir' },
            { chave: 'semAcao', rotulo: 'Sem ação', alinhar: 'dir' },
            { chave: 'aux', rotulo: 'Como auxiliar', alinhar: 'dir' },
            { chave: 'assertiv', rotulo: 'Assertiv. campo', alinhar: 'dir' },
            /*
              DIAS TRABALHADOS FICA COLADO EM Ativ./dia PORQUE É O DENOMINADOR
              DELE: produtivas ÷ dias = ativ./dia, e as três colunas lado a lado
              deixam a conta conferível na própria linha.

              "Trabalhados" é dia com atendimento registrado, produtivo ou
              não — dia em que a pessoa saiu e só perdeu visitas conta igual.
              Não é dia de escala: dia sem nenhuma visita não aparece.

              ⚠️ Somar esta coluna NÃO dá o denominador do cartão "Média diária
              produtivos". Lá o dia só conta para o TITULAR e só quando houve
              produtivo, porque o cartão reproduz a medida do Power BI; aqui
              conta o dia de quem esteve lá, inclusive como auxiliar.
            */
            { chave: 'dias', rotulo: 'Dias trabalhados', alinhar: 'dir' },
            { chave: 'media', rotulo: 'Ativ./dia', alinhar: 'dir' },
          ],
          linhas: tecnicos.map((x) => ({
            tecnico: x.tecnico,
            produtivo: fmtInt(x.produtivo),
            aux: fmtInt(x.comoAuxiliar),
            improdutivo: fmtInt(x.improdutivo),
            semAcao: fmtInt(x.semAcao),
            assertiv: fmtFracaoPct(x.assertividadeCampo, 1),
            dias: fmtInt(x.diasTrabalhados),
            media: fmtDec(x.mediaDiaria),
          })),
        }}
      >
        {d && (
          <RankingComposto
            dados={tecnicosGrafico.map((x) => ({
              rotulo: x.tecnico,
              produtivo: x.produtivo,
              improdutivo: x.improdutivo,
              semAcao: x.semAcao,
              totalVisitas: x.totalVisitas,
              assertividadeCampo: x.assertividadeCampo,
            }))}
            rotuloEixo="Técnico"
            realce={ordem === 'improdutivo' ? 'improdutivo' : 'assertividade'}
            selecionado={selecao?.tipo === 'tecnico' ? selecao.valor : null}
            aoClicar={(tecnico, resultado) =>
              selecionar({ tipo: 'tecnico', valor: tecnico, rotulo: tecnico, resultado })
            }
          />
        )}
      </Painel>

      <div className="faixa dupla">
        <Painel
          titulo="Motivos de improdutividade"
          classe="v-meia"
          descricao="Código do relato do técnico, traduzido pelo catálogo"
          carregando={carregando}
          erro={erro}
          nota="Só entra o relato com a classificação inserida (MAN.xxx / INST.xxx — IMPROD). Nota de campo sem esse código, mesmo mencionando 'improdutivo' no texto, não conta — decisão da Manutenção em 03/09/2026, para não presumir visita perdida."
          tabela={{
            colunas: [
              { chave: 'rotulo', rotulo: 'Motivo' },
              { chave: 'codigo', rotulo: 'Código' },
              { chave: 'grupo', rotulo: 'Família' },
              { chave: 'visitas', rotulo: 'Visitas', alinhar: 'dir' },
              { chave: 'share', rotulo: 'Share', alinhar: 'dir' },
            ],
            linhas: (d?.motivos ?? []).map((m) => ({
              rotulo: m.rotulo,
              codigo: m.codigo,
              grupo: m.grupo,
              visitas: fmtInt(m.visitas),
              share: fmtFracaoPct(m.share, 1),
            })),
          }}
        >
          {d && (
            <RankingSimples
              dados={d.motivos.slice(0, 12).map((m) => ({
                rotulo: m.rotulo,
                valor: m.visitas,
                share: m.share,
                detalhe: `${m.codigo} · família ${m.grupo}`,
              }))}
              selecionado={
                selecao?.tipo === 'motivo' ? (rotuloMotivo.get(selecao.valor) ?? null) : null
              }
              aoClicar={(rotulo) => {
                const m = d.motivos.find((x) => x.rotulo === rotulo)
                if (m)
                  selecionar({
                    tipo: 'motivo',
                    valor: m.codigo,
                    rotulo: `${m.rotulo} (${m.codigo})`,
                    resultado: null,
                  })
              }}
            />
          )}
        </Painel>

        <Painel
          titulo="Por base"
          classe="v-meia"
          descricao="Base real da agenda de campo, incluindo a trilha"
          carregando={carregando}
          erro={erro}
          tabela={{
            colunas: [
              { chave: 'base', rotulo: 'Base' },
              { chave: 'produtivo', rotulo: 'Produtivo', alinhar: 'dir' },
              { chave: 'improdutivo', rotulo: 'Improdutivo', alinhar: 'dir' },
              { chave: 'semAcao', rotulo: 'Sem ação', alinhar: 'dir' },
              { chave: 'assertiv', rotulo: 'Assertiv. campo', alinhar: 'dir' },
            ],
            linhas: (d?.porBase ?? []).map((b) => ({
              base: b.base,
              produtivo: fmtInt(b.produtivo),
              improdutivo: fmtInt(b.improdutivo),
              semAcao: fmtInt(b.semAcao),
              assertiv: fmtFracaoPct(b.assertividadeCampo, 1),
            })),
          }}
        >
          {d && (
            <RankingComposto
              dados={d.porBase.map((b) => ({
                rotulo: b.base,
                produtivo: b.produtivo,
                improdutivo: b.improdutivo,
                semAcao: b.semAcao,
                totalVisitas: b.totalVisitas,
                assertividadeCampo: b.assertividadeCampo,
              }))}
              rotuloEixo="Base"
              selecionado={selecao?.tipo === 'base' ? selecao.valor : null}
              aoClicar={(base, resultado) =>
                selecionar({ tipo: 'base', valor: base, rotulo: base, resultado })
              }
            />
          )}
        </Painel>
      </div>

      <Painel
        titulo="Por catálogo de serviço"
        classe="v-grafico"
        descricao="Reparo × Tecnologia — este é o corte que realmente separa a operação de campo"
        carregando={carregando}
        erro={erro}
        nota={
          <>
            O filtro de <em>equipe</em> não segmenta esta página: praticamente todo
            protocolo de campo está em “Equipe Field Service”. Quem separa a operação
            é o catálogo.
            {catalogosOcultos > 0 &&
              ` ${catalogosOcultos} catálogo(s) com menos de 10 visitas ficaram só na tabela.`}
          </>
        }
        tabela={{
          colunas: [
            { chave: 'catalogo', rotulo: 'Catálogo' },
            { chave: 'produtivo', rotulo: 'Produtivo', alinhar: 'dir' },
            { chave: 'improdutivo', rotulo: 'Improdutivo', alinhar: 'dir' },
            { chave: 'semAcao', rotulo: 'Sem ação', alinhar: 'dir' },
            { chave: 'total', rotulo: 'Total', alinhar: 'dir' },
            { chave: 'assertiv', rotulo: 'Assertiv. campo', alinhar: 'dir' },
          ],
          linhas: (d?.porCatalogo ?? []).map((x) => ({
            catalogo: x.catalogo,
            produtivo: fmtInt(x.produtivo),
            improdutivo: fmtInt(x.improdutivo),
            semAcao: fmtInt(x.semAcao),
            total: fmtInt(x.totalVisitas),
            assertiv: fmtFracaoPct(x.assertividadeCampo, 1),
          })),
        }}
      >
        {d && (
          <RankingComposto
            dados={catalogos.map((x) => ({
              rotulo: x.catalogo,
              produtivo: x.produtivo,
              improdutivo: x.improdutivo,
              semAcao: x.semAcao,
              totalVisitas: x.totalVisitas,
              assertividadeCampo: x.assertividadeCampo,
            }))}
            rotuloEixo="Catálogo"
            selecionado={selecao?.tipo === 'catalogo' ? selecao.valor : null}
            aoClicar={(catalogo, resultado) =>
              selecionar({ tipo: 'catalogo', valor: catalogo, rotulo: catalogo, resultado })
            }
          />
        )}
      </Painel>

      {/*
        AS VISITAS POR TRÁS DE CADA BARRA (pedido da Manutenção em 09/12/2026).
        Uma linha por VISITA, não por protocolo — o mesmo grão dos contadores:
        um protocolo que perdeu duas visitas aparece duas vezes, cada uma com o
        seu código e o seu técnico, e a lista filtrada tem sempre o número que
        o gráfico mostra. Sai dos mesmos meses guardados no servidor; o clique
        filtra aqui na tela.
      */}
      <Painel
        titulo={TITULO_LISTA}
        classe="v-cheia"
        soTabela
        semQuebra
        limiteTela={500}
        carregando={
          qv.isLoading || (visitasPendentes.length > 0 && (qv.data?.meta.falharam.length ?? 0) === 0)
        }
        erro={qv.error ? String(qv.error.message) : null}
        textoVazio={selecao ? 'Nenhuma visita nesta seleção.' : 'Sem visitas no recorte.'}
        descricao={
          selecao
            ? `${NOME_SELECAO[selecao.tipo]}: ${selecao.rotulo}${
                selecao.resultado ? ` · ${selecao.resultado}` : ''
              } — ${fmtInt(visitas.length)} ${visitas.length === 1 ? 'visita' : 'visitas'}`
            : `Todas as ${fmtInt(visitas.length)} visitas do recorte. Clique numa barra, num pedaço colorido ou no nome do técnico para ver só aquelas.`
        }
        acoes={
          selecao ? (
            <button
              type="button"
              className="btn-cab"
              onClick={() => setSelecao(null)}
              title="Volta a mostrar todas as visitas do recorte"
            >
              × limpar seleção
            </button>
          ) : undefined
        }
        nota={
          <>
            Uma linha por visita: protocolo que perdeu duas visitas aparece duas vezes, cada
            uma com o seu motivo e o seu técnico. Técnico inclui as visitas em que ele foi
            auxiliar, como na produção dele. Hora: improdutiva = hora do relato; produtivo =
            hora do encerramento; sem ação = horário marcado na agenda.
            {abonados.size > 0 &&
              ' O abono muda só a assertividade do técnico — a lista continua mostrando todas as visitas.'}
          </>
        }
        tabela={{
          ordenavel: true,
          colunas: [
            { chave: 'protocolo', rotulo: 'Protocolo' },
            { chave: 'dia', rotulo: 'Dia', ordenarPor: 'quando' },
            { chave: 'hora', rotulo: 'Hora', ordenarPor: 'quando' },
            { chave: 'resultado', rotulo: 'Resultado' },
            { chave: 'motivo', rotulo: 'Motivo' },
            { chave: 'tecnico', rotulo: 'Técnico' },
            { chave: 'auxiliar', rotulo: 'Auxiliar' },
            { chave: 'base', rotulo: 'Base' },
            { chave: 'catalogo', rotulo: 'Catálogo' },
            { chave: 'tipo', rotulo: 'Tipo' },
            { chave: 'status', rotulo: 'Status do protocolo' },
          ],
          linhas: visitas.map((v) => ({
            protocolo: v.protocolo,
            dia: fmtData(v.dia),
            hora: v.hora ?? '—',
            quando: `${v.dia} ${v.hora ?? ''}`,
            resultado: v.resultado,
            motivo: v.motivo ? `${v.motivo} · ${rotuloMotivo.get(v.motivo) ?? v.motivo}` : '—',
            tecnico: v.tecnico ?? '—',
            auxiliar: v.auxiliar ?? '—',
            base: v.base ?? '—',
            catalogo: v.catalogo ?? '—',
            tipo: v.tipo ?? '—',
            status: v.status ?? '—',
          })),
        }}
      />
    </div>
  )
}
