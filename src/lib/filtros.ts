import { z } from 'zod'

/**
 * Eixo da data — decisão explícita, não escondida.
 *
 * No Power BI isso vive dentro de `USERELATIONSHIP` em cada medida, e é a causa
 * mais comum de número divergente entre páginas: "protocolos de julho" significa
 * coisa diferente se você conta por criação ou por encerramento. Aqui é filtro
 * de primeira classe, visível na tela.
 */
export const EIXOS_DATA = {
  criacao: { label: 'Criação', coluna: 'a.created' },
  encerramento: { label: 'Encerramento', coluna: 'a.conclusion_date' },
  /**
   * `s.ultima_agenda` = o ÚLTIMO horário agendado que a fonte preservou. Mesma
   * escolha do Power BI, que fazia `ROW_NUMBER() … ORDER BY start_date DESC`.
   *
   * Exige o LATERAL da agenda no FROM — `partesNecessarias` cuida disso ao ver
   * `eixo === 'agenda'`. Já foi `s.start_date`, coluna que não existe em lugar
   * nenhum: `colunaEixo` a substituía em silêncio, então o valor errado ficava
   * escrito aqui sem nunca quebrar nada. Corrigido para o que roda de verdade.
   */
  agenda: { label: 'Agenda', coluna: 's.ultima_agenda' },
} as const

export type EixoData = keyof typeof EIXOS_DATA

export const GRANULARIDADES = {
  dia: { label: 'Dia', truncPg: 'day' },
  semana: { label: 'Semana', truncPg: 'week' },
  mes: { label: 'Mês', truncPg: 'month' },
} as const

export type Granularidade = keyof typeof GRANULARIDADES

export const DIMENSOES = {
  cidade: { label: 'Cidade', sql: 'p.city' },
  bairro: { label: 'Bairro', sql: 'p.neighborhood' },
  /**
   * Base operacional REAL, vinda de `region_title` da view de produtividade
   * (✅Base São Leopoldo / ✅Base Canoas, em trilha de Manutenção ou Ativação).
   * Mais confiável que a derivação por cidade do Power BI, que só aproximava.
   */
  base: { label: 'Base (real)', sql: 's.regiao_agenda' },
  /** Técnico que executou em campo, vindo de `resource_name` da view. */
  // "Executor", e não "Instalador": é o técnico de MANUTENÇÃO que fechou o
  // protocolo. O rótulo antigo vinha da mesma confusão com a operação de
  // Instalação, e a coluna equivalente em Protocolos já dizia Executor.
  instalador: { label: 'Executor (campo)', sql: 's.instalador' },
  equipe: { label: 'Equipe', sql: 't.title' },
  tecnico: { label: 'Responsável', sql: 'resp.name' },
  catalogo: { label: 'Catálogo', sql: 'cs.title' },
  tipo: { label: 'Tipo de protocolo', sql: 'it.title' },
  status: { label: 'Status', sql: 'st.title' },
  contexto: { label: 'Contexto', sql: 'sc.title' },
  problema: { label: 'Problema', sql: 'sp.title' },
  solucao: { label: 'Solução', sql: 'ss.title' },
  categoria1: { label: 'Categoria 1', sql: 'cat1.title' },
  categoria2: { label: 'Categoria 2', sql: 'cat2.title' },
  categoria3: { label: 'Categoria 3', sql: 'cat3.title' },
  /**
   * Turno e dia da semana são ORDINAIS, não nominais: trocar a ordem muda o
   * significado. Ordená-los por volume destrói a leitura do padrão diário /
   * semanal. Por isso mantêm a sequência natural e usam rampa de um hue.
   */
  turno: { label: 'Turno', sql: 'turno', ordinal: true },
  diaSemana: { label: 'Dia da semana', sql: 'dia_semana', ordinal: true },
} as const

export type Dimensao = keyof typeof DIMENSOES

export function ehDimensaoOrdinal(d: Dimensao): boolean {
  return 'ordinal' in DIMENSOES[d] && DIMENSOES[d].ordinal === true
}

const dataISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD')

/** Lista de strings vinda da URL como `a~b~c` (til evita conflito com vírgula em nomes). */
const listaTexto = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined
    const arr = Array.isArray(v) ? v : v.split('~')
    const limpo = arr.map((s) => s.trim()).filter(Boolean)
    return limpo.length ? limpo : undefined
  })

/**
 * Ponte entre o codigo curto de `classeRec` na URL e o rotulo exibido.
 *
 * MORA AQUI, E NAO EM `server/indicadores/recorrencia.ts`, por empacotamento:
 * a tela de Recorrencia e componente de cliente e precisa dos dois sentidos do
 * mapa. Importa-lo do modulo do indicador faria o bundle do navegador apontar
 * para o arquivo que carrega o driver do `pg` -- mesmo motivo pelo qual `Papel`
 * vive em `config/telas.ts` e nao em `server/auth/acesso.ts`.
 */
export const CLASSE_REC_POR_CODIGO = {
  r30: 'Recorrente 30',
  r60: 'Recorrente 60',
  r90: 'Recorrente 90',
  nao: 'Não recorrente',
} as const

export type CodigoClasseRec = keyof typeof CLASSE_REC_POR_CODIGO

/**
 * As classes de recorrência são ACUMULADAS na contagem (decisão da Manutenção,
 * 26/11/2026): todo Recorrente 60 também voltou em 30 dias, então conta no 30;
 * todo Recorrente 90 conta no 60 e no 30. Assim "Recorrente 30" = total de
 * recorrentes do mês = taxa de recorrência (nov/26: 113 de 1.645 = 6,87%,
 * contra 103 = 6,26% na contagem exclusiva que vigorou até então).
 *
 * A classe de cada LINHA continua sendo a mais alta que ela cumpre (é o que
 * a coluna "Classe" da tabela mostra); esta função diz se a linha entra no
 * cartão, na barra e no clique de `alvo`. "Não recorrente" segue exclusivo.
 */
const NIVEL_RECORRENCIA: Record<string, number> = {
  'Recorrente 30': 1,
  'Recorrente 60': 2,
  'Recorrente 90': 3,
}
export function cumpreClasseRec(classeDaLinha: string, alvo: string): boolean {
  if (alvo === 'Não recorrente') return classeDaLinha === alvo
  return (NIVEL_RECORRENCIA[classeDaLinha] ?? 0) >= (NIVEL_RECORRENCIA[alvo] ?? 99)
}

export const FiltrosSchema = z.object({
  de: dataISO,
  ate: dataISO,
  /**
   * Base operacional da agenda de campo. É o corte MAIS importante da operação:
   * São Leopoldo e Canoas são SUPERVISÕES DIFERENTES e cada uma acompanha o
   * próprio resultado. Vem de `region_title` da view de field service, não da
   * derivação por cidade — a derivação só aproximava.
   */
  base: listaTexto,
  eixo: z.enum(['criacao', 'encerramento', 'agenda']).default('criacao'),
  granularidade: z.enum(['dia', 'semana', 'mes']).default('dia'),
  cidade: listaTexto,
  /**
   * Bairro do solicitante. Entrou em 15/10/2026 junto com o cross-filter da
   * tela de Recorrência: clicar numa barra precisa virar filtro de verdade, e
   * filtro que só funciona numa tela é o defeito que já corrigimos na
   * Preventiva. Por isso ele vale em todas — `montarWhere` e `opcoes` incluídos.
   */
  bairro: listaTexto,
  /**
   * Classe de recorrência do login no mês — filtro LOCAL da tela de
   * Recorrência, como `reincidencia` e `retorno` são de Protocolos.
   *
   * Fica fora da barra global pelo mesmo motivo deles: nas outras telas não
   * haveria o que filtrar, e filtro que não faz nada é pior que filtro
   * ausente. Aqui o controle é o próprio gráfico: clicar na barra aplica,
   * clicar de novo remove, e o painel diz o recorte ativo.
   *
   * Código curto na URL em vez do rótulo: 'Não recorrente' com acento e
   * espaço vira %C3%A3o%20 no link que a pessoa copia para o colega.
   */
  classeRec: z.enum(['r30', 'r60', 'r90', 'nao']).optional(),
  /**
   * Célula do mapa de calor de Tempos em foco: `<dia>-<turno>`, dia 0 (DOM) a
   * 6 (SÁB) e turno 1 a 4 (a ordem de `TURNOS`). Filtro LOCAL, como
   * `classeRec`: só o detalhe do mapa o lê, e a tela o tira dos filtros dos
   * outros painéis para que clicar numa célula não recalcule a página inteira
   * (pedido da Manutenção em 25/11/2026: "clicar no tempo e ver os protocolos").
   */
  celula: z.string().regex(/^[0-6]-[1-4]$/).optional(),
  /**
   * Motivo do agendamento em foco no painel de Tempos (pedido de 27/11/2026).
   * Filtro LOCAL, como `celula`: só a lista de protocolos do painel o lê.
   * Códigos de `CLASSES_AGENDAMENTO` (server/indicadores/agendamento.ts).
   */
  agendamento: z.enum(['conforme', 'pedido', 'sem', 'prev']).optional(),
  equipe: listaTexto,
  tecnico: listaTexto,
  catalogo: listaTexto,
  tipo: listaTexto,
  status: listaTexto,
  categoria2: listaTexto,
  /**
   * REINCIDÊNCIA pós-preventiva — só o relatório analítico usa.
   *
   * Fica fora da barra global de propósito: nas outras telas não haveria o que
   * filtrar, e filtro que não faz nada é pior que filtro ausente (item 30).
   * O controle vive na própria página de Protocolos.
   *
   * 'r30' | 'r60' | 'r90' = a preventiva voltou naquela janela (pode ter voltado
   * em mais de uma; o corte é "atingiu esta"). 'sim' = qualquer janela.
   * 'nao' = preventiva que não voltou.
   */
  reincidencia: z.enum(['r30', 'r60', 'r90', 'sim', 'nao']).optional(),
  /**
   * Corte por RETORNO DE REPARO — o mesmo conjunto da aba Ofensores, aqui
   * nominal. 'v30'/'v60'/'v90' = quanto tempo depois do atendimento ANTERIOR
   * da mesma instalação este reparo entrou.
   */
  retorno: z.enum(['v30', 'v60', 'v90', 'sim', 'nao']).optional(),
  /**
   * O TÉCNICO DO ATENDIMENTO ANTERIOR — o "ofensor".
   *
   * ⚠️ NÃO CONFUNDIR COM `tecnico`, E A DISTINÇÃO É O MOTIVO DE ELE EXISTIR.
   * `tecnico` recorta pelo reparo ATUAL: "dos reparos que o X atendeu, quantos
   * eram retorno". `tecnicoOfensor` recorta pela ponta de trás: "quantos
   * retornos o X causou" — que é a pergunta que a tela de Ofensores faz.
   *
   * Reportado pela Manutenção em 19/10/2026: o painel mostrava 23 para o
   * Alisson e, ao filtrar `Técnico = Alisson`, o número caía para 7. Os dois
   * estavam certos — 7 são os reparos DELE que voltaram e cujo anterior também
   * era dele —, mas num painel cujo assunto inteiro é o atendimento anterior,
   * o filtro incidir sobre o reparo atual surpreende, e quem não lê o
   * comentário no código lê o número errado sem perceber.
   *
   * Vale em Ofensores e em Protocolos, e é o que fecha o drill-down: 23 lá,
   * 23 linhas na aba Auditoria.
   *
   * Fica FORA da barra global (`CAMPOS_MULTI`) porque nas outras telas não há
   * atendimento anterior para recortar — mesma razão de `reincidencia` e
   * `retorno`. String simples e não lista: o controle é o clique numa barra, e
   * nome de pessoa com `~` quebraria o separador de `listaTexto`.
   */
  tecnicoOfensor: z.string().min(1).optional(),
  /** dimensão de agrupamento, para o endpoint de ranking */
  dim: z
    .enum(Object.keys(DIMENSOES) as [Dimensao, ...Dimensao[]])
    .default('cidade'),
  limite: z.coerce.number().int().min(1).max(200).default(12),
})

export type Filtros = z.infer<typeof FiltrosSchema>

/** Padrão: mês corrente, por data de criação, granularidade diária. */
export function filtrosPadrao(hoje = new Date()): Filtros {
  const ano = hoje.getFullYear()
  const mes = hoje.getMonth()
  const pad = (n: number) => String(n).padStart(2, '0')
  const primeiro = `${ano}-${pad(mes + 1)}-01`
  const ultimo = `${ano}-${pad(mes + 1)}-${pad(new Date(ano, mes + 1, 0).getDate())}`
  return FiltrosSchema.parse({ de: primeiro, ate: ultimo })
}

/**
 * Le os filtros da URL. **NUNCA LANCA.**
 *
 * ⚠️ POR QUE NAO PODE LANCAR: `parsearFiltros` roda na `BarraFiltros`, que vive
 * no layout do dashboard. Uma excecao aqui nao derruba uma tela -- derruba
 * TODAS, com um ZodError cru na cara de quem so queria ajustar uma data.
 *
 * Aconteceu em 15/10/2026: a Manutencao editou o periodo na barra de enderecos
 * e a URL ficou `?de=2026-08-01&ate=` -- com o `ate` PRESENTE E VAZIO. O
 * operador `??` so cai no padrao para `undefined` e `null`, entao a string
 * vazia passava direto para o schema, falhava no regex de data e estourava.
 *
 * Duas camadas de defesa, nesta ordem:
 *
 * 1. **Vazio e ausente.** Parametro presente sem valor some antes do parse, e
 *    ai o `??` funciona como sempre se esperou que funcionasse.
 * 2. **Invalido cai no padrao, campo a campo.** Se mesmo assim algo nao passar
 *    (`?de=ontem`, `?limite=abc`), o zod diz QUAIS caminhos falharam; descarta-
 *    se so esses e tenta de novo. `?de=2026-08-01&ate=lixo` preserva o `de` e
 *    devolve o `ate` padrao, em vez de jogar o recorte inteiro fora.
 *
 * O aviso no console fica: degradar em silencio esconderia um defeito nosso que
 * esteja montando URL errada. A tela segue de pe; o rastro continua.
 */
export function parsearFiltros(sp: URLSearchParams | Record<string, string | string[] | undefined>): Filtros {
  const cru =
    sp instanceof URLSearchParams ? Object.fromEntries(sp.entries()) : sp
  const base = filtrosPadrao()

  const obj: Record<string, string | string[] | undefined> = {}
  for (const [k, v] of Object.entries(cru)) {
    if (v === undefined || v === null) continue
    if (typeof v === 'string' && v.trim() === '') continue
    obj[k] = v
  }

  const candidato: Record<string, unknown> = {
    de: obj.de ?? base.de,
    ate: obj.ate ?? base.ate,
    eixo: obj.eixo ?? base.eixo,
    granularidade: obj.granularidade ?? base.granularidade,
    base: obj.base,
    cidade: obj.cidade,
    bairro: obj.bairro,
    classeRec: obj.classeRec,
    celula: obj.celula,
    agendamento: obj.agendamento,
    equipe: obj.equipe,
    tecnico: obj.tecnico,
    catalogo: obj.catalogo,
    tipo: obj.tipo,
    status: obj.status,
    categoria2: obj.categoria2,
    reincidencia: obj.reincidencia,
    retorno: obj.retorno,
    tecnicoOfensor: obj.tecnicoOfensor,
    dim: obj.dim ?? base.dim,
    limite: obj.limite ?? base.limite,
  }

  const r = FiltrosSchema.safeParse(candidato)
  if (r.success) return r.data

  const invalidos = new Set(
    r.error.issues.map((i) => i.path[0]).filter((c): c is string => typeof c === 'string')
  )
  console.warn(
    `[filtros] valor invalido na URL em ${[...invalidos].join(', ')} — usando o padrao nesses campos.`
  )

  const limpo: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(candidato)) if (!invalidos.has(k)) limpo[k] = v
  // os obrigatorios voltam ao padrao se foram justamente eles que falharam
  const r2 = FiltrosSchema.safeParse({
    ...limpo,
    de: limpo.de ?? base.de,
    ate: limpo.ate ?? base.ate,
    eixo: limpo.eixo ?? base.eixo,
    granularidade: limpo.granularidade ?? base.granularidade,
    dim: limpo.dim ?? base.dim,
    limite: limpo.limite ?? base.limite,
  })
  return garantirOrdem(r2.success ? r2.data : base, base)
}

/**
 * `de` depois de `ate` devolve recorte VAZIO, e vazio em silencio e pior que
 * erro: a tela carrega inteira, com todos os paineis em zero, e nada diz que o
 * periodo esta invertido.
 *
 * Acontece quando so UM dos dois sobrevive ao saneamento acima --
 * `?de=ontem&ate=2026-08-31` salva o `ate` de agosto e devolve o `de` padrao de
 * outubro. Nao da para adivinhar qual deles a pessoa quis, entao os dois voltam
 * ao padrao: um mes inteiro e coerente vale mais que meia intencao preservada.
 */
function garantirOrdem(f: Filtros, base: Filtros): Filtros {
  if (f.de <= f.ate) return f
  console.warn(
    `[filtros] periodo invertido na URL (${f.de} ate ${f.ate}) — voltando ao padrao.`
  )
  return { ...f, de: base.de, ate: base.ate }
}

export function filtrosParaQuery(f: Partial<Filtros>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null) continue
    q.set(k, Array.isArray(v) ? v.join('~') : String(v))
  }
  return q.toString()
}

/** Presets de período para a barra de filtros. */
export function presetsPeriodo(hoje = new Date()) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const menos = (n: number) => {
    const d = new Date(hoje)
    d.setDate(d.getDate() - n)
    return d
  }
  const inicioMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  const inicioMesAnterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)
  const fimMesAnterior = new Date(hoje.getFullYear(), hoje.getMonth(), 0)
  const inicioAno = new Date(hoje.getFullYear(), 0, 1)
  return [
    { id: 'hoje', label: 'Hoje', de: iso(hoje), ate: iso(hoje), granularidade: 'dia' as const },
    { id: '7d', label: 'Últimos 7 dias', de: iso(menos(6)), ate: iso(hoje), granularidade: 'dia' as const },
    { id: '30d', label: 'Últimos 30 dias', de: iso(menos(29)), ate: iso(hoje), granularidade: 'dia' as const },
    { id: 'mes', label: 'Mês corrente', de: iso(inicioMes), ate: iso(hoje), granularidade: 'dia' as const },
    { id: 'mesAnterior', label: 'Mês anterior', de: iso(inicioMesAnterior), ate: iso(fimMesAnterior), granularidade: 'dia' as const },
    { id: '90d', label: 'Últimos 90 dias', de: iso(menos(89)), ate: iso(hoje), granularidade: 'semana' as const },
    { id: 'ano', label: 'Ano corrente', de: iso(inicioAno), ate: iso(hoje), granularidade: 'mes' as const },
  ]
}

/**
 * Idade, em dias, da preventiva MAIS VELHA que o recorte pode conter: de `de`
 * até hoje. Não usa `ate` de propósito — uma preventiva aberta em 01/05
 * continuou envelhecendo depois do fim do recorte, e é a idade REAL dela que
 * decide se já deu tempo de reincidir.
 *
 * POR QUE ISTO EXISTE (14/09/2026). Os cartões "31–60 dias" e "61–90 dias"
 * marcavam 0,0% num recorte de 14 dias, e isso lia como "conferimos e não
 * houve". A verdade era outra: a preventiva mais velha tinha 13 dias, então
 * nenhuma delas PODIA ter chegado aos 31. São afirmações diferentes, e a tela
 * estava fazendo a errada.
 *
 * Que o cálculo bate está medido: em agosto/2026 a mais velha tem 44 dias, e o
 * cartão de 31–60 mostra um fio de 0,3% — a janela abriu por pouco. O de 61–90
 * segue em zero, porque 61 dias ainda não passaram. Maio, plenamente maduro,
 * distribui nos três (4,9% / 2,8% / 3,5%).
 *
 * A conta é de tela, não de banco: quem classifica é o `current_date` do
 * Postgres, e este `hoje` é o do navegador. Um dia de diferença na virada da
 * meia-noite não muda nada aqui — a pergunta é se passaram 31 dias ou 13.
 */
export function idadeMaximaDias(de: string, hoje = new Date()): number | null {
  const inicio = Date.parse(`${de}T00:00:00Z`)
  if (!Number.isFinite(inicio)) return null
  // `hoje` normalizado em UTC pelos componentes LOCAIS: comparar com Date.now()
  // cru faria a conta pular um dia dependendo da hora, no fuso de São Paulo.
  const pad = (n: number) => String(n).padStart(2, '0')
  const agora = Date.parse(
    `${hoje.getFullYear()}-${pad(hoje.getMonth() + 1)}-${pad(hoje.getDate())}T00:00:00Z`
  )
  if (!Number.isFinite(agora)) return null
  return Math.max(0, Math.round((agora - inicio) / 86_400_000))
}
