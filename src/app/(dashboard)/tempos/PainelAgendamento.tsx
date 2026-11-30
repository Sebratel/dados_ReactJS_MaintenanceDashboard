'use client'

import type { UseQueryResult } from '@tanstack/react-query'
import type { Envelope } from '@/lib/useIndicador'
import type { CodigoAgendamento, LinhaAgendamento, ResultadoAgendamento } from '@/server/indicadores/agendamento'
import { LIMIAR_ESPERA_HORAS as LIM } from '@/config/regras-negocio'
import { Painel } from '@/components/Painel'
import { StatTile } from '@/components/kpi/StatTile'
import { Kpis } from '@/components/kpi/Kpis'
import { RoscaMotivo, VolumeMttrMotivo, type FatiaMotivo } from '@/components/charts/MotivoAgendamento'
import { fmtDataHora, fmtFracaoPct, fmtHoras, fmtInt } from '@/lib/formato'

const fmtMes = (mes: string) => `${mes.slice(5, 7)}/${mes.slice(0, 4)}`
const fmtData = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/**
 * MOTIVO DO AGENDAMENTO × MTTR — pedido da Manutenção em 27/11/2026.
 *
 * Mora no bloco de DESEMPENHO (eixo encerramento) porque o MTTR cheio daqui é
 * o mesmo número do cartão "MTTR — reparo total": mesmo universo, mesmos
 * filtros. O ajustado tira só o reparo "a pedido do cliente" agendado para
 * `LIMIAR_ESPERA_HORAS` ou mais (24 h; no BI eram 12 h). Regras e decisões em
 * `server/indicadores/agendamento.ts`.
 *
 * O clique numa barra é filtro LOCAL (`agendamento` na URL): abre a lista de
 * protocolos daquele motivo e não mexe nos outros painéis da tela.
 */
export function PainelAgendamento({
  consulta,
  detalhe,
  emFoco,
  aoAlternar,
}: {
  consulta: UseQueryResult<Envelope<ResultadoAgendamento['data'], ResultadoAgendamento['meta']>>
  detalhe: UseQueryResult<Envelope<LinhaAgendamento[], { pendentes: string[] }>>
  emFoco: CodigoAgendamento | null
  aoAlternar: (codigo: CodigoAgendamento) => void
}) {
  const d = consulta.data?.data
  const pendentes = consulta.data?.meta.pendentes ?? []
  // primeiro cálculo de um mês roda em segundo plano (~20–40 s): enquanto nada
  // do recorte chegou, mostra "carregando" em vez de zeros
  const carregando = consulta.isLoading || (pendentes.length > 0 && (consulta.data?.data.protocolos ?? 0) === 0)
  const naoAplicavel = d ? !d.aplicavel : false
  const rotuloFoco = emFoco ? d?.porClasse.find((c) => c.codigo === emFoco)?.classe ?? null : null

  const notaPeriodo = d?.de ? `Encerrados a partir de ${fmtData(d.de)}` : null
  const falharam = consulta.data?.meta.falharam ?? []
  const notaPendente = falharam.length
    ? `O ERP não respondeu a tempo para ${falharam.map(fmtMes).join(', ')} — nova tentativa em até 10 min; esses meses estão fora da conta.`
    : pendentes.length
      ? `Calculando ${pendentes.map(fmtMes).join(', ')} — os números completam sozinhos em instantes.`
      : null

  // os gráficos mostram só os motivos de REPARO, como o BI: preventiva não tem
  // motivo de agendamento e, no meio, viraria a maior fatia sem dizer nada.
  // Ela continua na visão Tabela e no MTTR cheio.
  const fatias: FatiaMotivo[] = (d?.porClasse ?? [])
    .filter((c) => c.codigo !== 'prev' && c.protocolos > 0)
    .map((c) => ({ rotulo: c.classe, protocolos: c.protocolos, mttrHoras: c.mttrHoras }))
  const totalFatias = fatias.reduce((s, f) => s + f.protocolos, 0)
  const prev = d?.porClasse.find((c) => c.codigo === 'prev')
  const notaPreventivas =
    prev && prev.protocolos > 0
      ? `${fmtInt(prev.protocolos)} preventivas fora do gráfico (sem motivo; MTTR ${fmtHoras(prev.mttrHoras)}) — na visão Tabela`
      : notaPeriodo
  const clicarMotivo = (rotulo: string) => {
    const c = d?.porClasse.find((x) => x.classe === rotulo)
    if (c) aoAlternar(c.codigo)
  }

  return (
    <>
      <Kpis rotulo="Motivo do agendamento">
        <StatTile
          rotulo="MTTR ajustado"
          valor={carregando ? '…' : fmtHoras(d?.mttrAjustado)}
          contexto={
            d
              ? `sem os ${fmtInt(d.excluidosDoAjustado)} a pedido do cliente agendados p/ ≥ ${LIM} h · cheio ${fmtHoras(d.mttrCheio)}`
              : `sem os a pedido do cliente agendados p/ ≥ ${LIM} h`
          }
          subirEhRuim
          destaque
        />
        <StatTile
          rotulo="Agendado a pedido do cliente"
          valor={carregando ? '…' : fmtFracaoPct(d?.pctPedido, 1)}
          contexto="dos reparos com motivo informado"
        />
        <StatTile
          rotulo="Reparos encerrados"
          valor={carregando ? '…' : fmtInt(d?.protocolos)}
          contexto={notaPeriodo ?? 'base do MTTR cheio e do ajustado'}
        />
      </Kpis>

      <div className="faixa dupla">
        <Painel
          titulo="Reparos × MTTR por motivo do agendamento"
          classe="v-grafico"
          descricao="Quem marcou a data: a equipe (conforme agenda) ou o cliente (a pedido). Clique para ver os protocolos."
          carregando={carregando}
          erro={consulta.error ? String(consulta.error.message) : null}
          vazio={naoAplicavel || undefined}
          textoVazio="O motivo do agendamento só existe a partir de outubro/2026 (checklist de abertura). Escolha um período a partir de 01/10/2026."
          nota={notaPendente ?? notaPreventivas ?? undefined}
          tabela={{
            colunas: [
              { chave: 'classe', rotulo: 'Motivo' },
              { chave: 'protocolos', rotulo: 'Reparos', alinhar: 'dir' },
              { chave: 'share', rotulo: 'Share', alinhar: 'dir' },
              { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir' },
              { chave: 'abaixo', rotulo: `Agend. < ${LIM} h`, alinhar: 'dir', dicaCabecalho: `Visita marcada para menos de ${LIM} h depois de gerado o agendamento` },
              { chave: 'acima', rotulo: `Agend. ≥ ${LIM} h`, alinhar: 'dir', dicaCabecalho: `Visita marcada para ${LIM} h ou mais depois de gerado o agendamento` },
              { chave: 'mttrAcima', rotulo: `MTTR ≥ ${LIM} h`, alinhar: 'dir' },
            ],
            linhas: (d?.porClasse ?? []).map((c) => ({
              classe: c.classe,
              protocolos: fmtInt(c.protocolos),
              share: fmtFracaoPct(c.share, 1),
              mttr: fmtHoras(c.mttrHoras),
              abaixo: c.codigo === 'prev' ? '—' : fmtInt(c.abaixoLimiar),
              acima: c.codigo === 'prev' ? '—' : fmtInt(c.acimaLimiar),
              mttrAcima: c.codigo === 'prev' ? '—' : fmtHoras(c.mttrAcimaLimiar),
            })),
          }}
        >
          {d && d.aplicavel && (
            <VolumeMttrMotivo dados={fatias} selecionado={rotuloFoco} aoClicar={clicarMotivo} />
          )}
        </Painel>

        <Painel
          titulo="Participação no total de reparos"
          classe="v-grafico"
          descricao="Motivo do checklist de abertura; sem checklist, da máscara do relato. Sem as preventivas."
          carregando={carregando}
          erro={consulta.error ? String(consulta.error.message) : null}
          vazio={naoAplicavel || undefined}
          textoVazio="Sem dado antes de 01/10/2026."
          nota={notaPeriodo ?? undefined}
          tabela={{
            colunas: [
              { chave: 'classe', rotulo: 'Motivo' },
              { chave: 'protocolos', rotulo: 'Reparos', alinhar: 'dir' },
              { chave: 'share', rotulo: 'Participação', alinhar: 'dir' },
            ],
            linhas: fatias.map((f) => ({
              classe: f.rotulo,
              protocolos: fmtInt(f.protocolos),
              share: fmtFracaoPct(totalFatias ? f.protocolos / totalFatias : null, 1),
            })),
          }}
        >
          {d && d.aplicavel && <RoscaMotivo dados={fatias} selecionado={rotuloFoco} aoClicar={clicarMotivo} />}
        </Painel>
      </div>

      <Painel
        titulo={rotuloFoco ? `Protocolos · ${rotuloFoco}` : 'Protocolos do motivo'}
        classe="v-tabela"
        soTabela
        semQuebra
        descricao={
          emFoco
            ? 'Do maior MTTR ao menor. "Espera" é o tempo entre gerar o agendamento e a data marcada para a visita. Clique de novo no motivo para limpar.'
            : undefined
        }
        vazio={!emFoco || undefined}
        textoVazio="Clique num motivo (barra ou fatia da rosca) para ver os protocolos."
        carregando={Boolean(emFoco) && (detalhe.isLoading || carregando)}
        erro={detalhe.error ? String(detalhe.error.message) : null}
        acoes={
          emFoco ? (
            <button type="button" className="btn-cab" onClick={() => aoAlternar(emFoco)}>
              Limpar ✕
            </button>
          ) : undefined
        }
        nota={
          emFoco && detalhe.data
            ? `${fmtInt(detalhe.data.data.length)} protocolos — o mesmo número do gráfico`
            : undefined
        }
        tabela={{
          ordenavel: true,
          colunas: [
            { chave: 'protocolo', rotulo: 'Protocolo' },
            { chave: 'criado', rotulo: 'Aberto em', ordenarPor: '_criado' },
            { chave: 'encerrado', rotulo: 'Encerrado em', ordenarPor: '_encerrado' },
            { chave: 'mttr', rotulo: 'MTTR', alinhar: 'dir', ordenarPor: '_mttr' },
            { chave: 'espera', rotulo: 'Espera', alinhar: 'dir', ordenarPor: '_espera', dicaCabecalho: 'Da geração do agendamento até a data marcada para a visita' },
            { chave: 'motivo', rotulo: 'Detalhe' },
            { chave: 'fonte', rotulo: 'Fonte' },
            { chave: 'tipo', rotulo: 'Tipo' },
            { chave: 'cidade', rotulo: 'Cidade' },
            { chave: 'bairro', rotulo: 'Bairro' },
          ],
          linhas: emFoco
            ? (detalhe.data?.data ?? []).map((p) => ({
                _criado: p.criado,
                _encerrado: p.encerrado,
                _mttr: p.mttrHoras,
                _espera: p.esperaHoras ?? -1,
                protocolo: p.protocolo,
                criado: fmtDataHora(p.criado),
                encerrado: fmtDataHora(p.encerrado),
                mttr: fmtHoras(p.mttrHoras),
                espera: p.esperaHoras === null ? '—' : fmtHoras(p.esperaHoras),
                motivo: p.motivo ?? '—',
                fonte: p.fonte ?? '—',
                tipo: p.tipo ?? '—',
                cidade: p.cidade ?? '—',
                bairro: p.bairro ?? '—',
              }))
            : [],
        }}
      />
    </>
  )
}
