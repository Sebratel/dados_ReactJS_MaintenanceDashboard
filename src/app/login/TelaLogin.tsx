'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup } from 'firebase/auth'
import { obterAuth, type ConfigFirebase } from '@/lib/firebaseCliente'
import { gravarSessao, gravarSessaoDetalhada } from '@/lib/clienteHttp'
import { Icone } from '@/components/Icone'

/**
 * Tela de entrada — a da casca Sebratel (skill padrao-frontend-dashboards),
 * igual em todos os dashboards: cena de marca à esquerda, card à direita,
 * etiqueta do sistema, aviso de domínio, botão do Google e barra de rodapé.
 * Os estilos são os de `casca.css`, compartilhados; daqui só saem os textos.
 *
 * O que NÃO veio do comercial é o MOTOR: lá o login é Google Identity Services,
 * aqui é Firebase Authentication — ver o cabeçalho de `middleware.ts` para o
 * porquê. Copiar a tela não significa copiar o mecanismo.
 *
 * Até 22/10/2026 a cena era vermelha (#D80010), com a premissa de que a paleta
 * deste relatório era outra. O `.pbip` de origem mostra o mesmo vinho do
 * comercial — ver o cabeçalho de globals.css.
 *
 * Três estados: `verificando` (o SDK ainda está dizendo se já há sessão
 * guardada), `pronto` e `entrando`. O erro convive com todos eles, porque a
 * pessoa precisa ver a mensagem E o botão para tentar de novo.
 */

type Estado = 'verificando' | 'pronto' | 'entrando'

/** Mensagem de por que a pessoa está vendo esta tela, e não o dashboard. */
const MOTIVOS: Record<string, string> = {
  'dominio-nao-autorizado': 'Essa conta não é da Sebratel. Entre com sua conta corporativa.',
  'email-nao-verificado': 'Essa conta Google está sem e-mail verificado.',
  'projeto-errado': 'Esse login é de outro sistema. Entre novamente por aqui.',
  'assinatura-invalida': 'Não consegui validar seu login anterior. Entre novamente.',
  'token-malformado': 'Não consegui validar seu login anterior. Entre novamente.',
  derrubada: 'Sua sessão foi encerrada por um administrador. Entre novamente.',
  'sessao-derrubada': 'Sua sessão foi encerrada por um administrador. Entre novamente.',
}

/**
 * Por que a entrada pelo HUBBI falhou — `motivo` de `POST /api/auth/hub`.
 * O que não estiver aqui cai na mensagem geral.
 */
const MOTIVOS_HUB: Record<string, string> = {
  'hub-reuso': 'Este link de acesso já foi usado. Abra o painel de novo pelo HUBBI.',
  'hub-vencido': 'O link de acesso venceu. Abra o painel de novo pelo HUBBI.',
  'hub-domínio': 'Só contas @sebratel.com.br entram por aqui.',
  'hub-app errado': 'Este cartão do HUBBI não é deste painel.',
}

/** Entrada pelo HUBBI, como o servidor a vê (lida do ambiente em runtime). */
export type HubLogin = { ligado: boolean; hubOnly: boolean; url: string }

/** Estes dois não são erro: são explicação, e têm aviso próprio no card. */
const SAIDAS = new Set(['expirada', 'token-vencido', 'saiu'])

/**
 * Só caminho interno vira destino. Aceitar o que vier na query permitiria
 * mandar alguém de um endereço legítimo da Sebratel para fora, logo depois de
 * um login bem-sucedido — que é quando a pessoa está mais disposta a confiar na
 * página que aparece. `//` no início é URL relativa a protocolo: `//site.com`
 * sai do domínio sem precisar escrever `https:`.
 */
function destinoSeguro(bruto: string | null): string {
  if (!bruto || !bruto.startsWith('/') || bruto.startsWith('//')) return '/'
  return bruto
}

/** Mensagem útil a partir do código do Firebase — o texto cru dele não serve. */
function mensagemDoErro(e: unknown): string {
  const codigo = typeof e === 'object' && e && 'code' in e ? String(e.code) : ''
  switch (codigo) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'A janela do Google foi fechada antes de concluir. Tente de novo.'
    case 'auth/popup-blocked':
      return 'O navegador bloqueou a janela do Google. Libere o pop-up para este endereço e tente de novo.'
    case 'auth/unauthorized-domain':
      // Erro de configuração, não de quem está tentando entrar — e só aparece
      // no primeiro clique real, nunca no build. Daí a instrução explícita.
      return 'Este endereço não está autorizado no projeto Firebase. Adicione-o em Authentication → Settings → Authorized domains.'
    case 'auth/network-request-failed':
      return 'Não consegui falar com o Google. Verifique a conexão com a rede corporativa e tente de novo.'
    case 'auth/operation-not-allowed':
      return 'O acesso com Google está desativado no projeto Firebase. Ative em Authentication → Sign-in method.'
    default:
      return e instanceof Error && e.message ? e.message : 'Não consegui concluir o login.'
  }
}

export function TelaLogin({
  config,
  dominio,
  hub,
}: {
  config: ConfigFirebase | null
  dominio: string
  hub: HubLogin
}) {
  const params = useSearchParams()
  const router = useRouter()
  const destino = destinoSeguro(params.get('destino'))
  const motivo = params.get('motivo')

  /**
   * Token do HUBBI (`?sso_token=`), lido UMA vez: logo abaixo ele sai da URL,
   * e a releitura da query viria vazia.
   */
  const [tokenHub] = useState(() => (hub.ligado ? params.get('sso_token') : null))
  const [trocandoHub, setTrocandoHub] = useState(Boolean(tokenHub))
  const [erroHub, setErroHub] = useState<string | null>(null)
  // o StrictMode do React roda o efeito duas vezes em dev; o token é de uso
  // único, e a segunda troca seria recusada como reuso
  const trocou = useRef(false)

  /**
   * Troca o token do HUBBI pela sessão e volta à tela pedida.
   *
   * A volta é `router.replace` — navegação INTERNA do Next — e não
   * `location.assign`, de propósito: com HUB_ONLY, navegação de topo
   * (`Sec-Fetch-Dest: document`) é barrada no middleware, para o cookie não
   * abrir o dashboard numa aba solta. É o que deixa o HUBBI abrir o painel numa
   * aba nova (link http) e ainda assim entrar.
   */
  useEffect(() => {
    if (!tokenHub || trocou.current) return
    trocou.current = true

    // tira o token da URL (histórico, favoritos, quem olha por cima do ombro)
    const url = new URL(location.href)
    url.searchParams.delete('sso_token')
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)

    void fetch('/api/auth/hub', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: tokenHub }),
    })
      .then(async (r) => {
        if (r.ok) {
          router.replace(destino)
          return
        }
        const corpo = (await r.json().catch(() => null)) as { motivo?: string } | null
        setErroHub(
          (corpo?.motivo && MOTIVOS_HUB[corpo.motivo]) ??
            'Não consegui validar o acesso pelo HUBBI. Abra o painel de novo por lá.'
        )
        setTrocandoHub(false)
      })
      .catch(() => {
        setErroHub('Não consegui falar com o servidor. Abra o painel de novo pelo HUBBI.')
        setTrocandoHub(false)
      })
  }, [tokenHub, destino, router])

  const [estado, setEstado] = useState<Estado>(
    config && !hub.hubOnly && !tokenHub ? 'verificando' : 'pronto'
  )
  const [erro, setErro] = useState<string | null>(
    motivo && MOTIVOS[motivo] ? MOTIVOS[motivo] : null
  )
  const expirou = motivo === 'expirada' || motivo === 'token-vencido'
  const saiu = motivo === 'saiu'

  /**
   * Sessão do Firebase guardada no navegador, cookie vencido.
   *
   * É o caso de quem volta no dia seguinte: o cookie dura o que o token dura
   * (~1 h), mas o SDK ainda consegue um token novo sozinho. Sem esta passagem, a
   * pessoa veria o popup do Google todo dia de manhã, sem necessidade.
   */
  useEffect(() => {
    // HUB_ONLY: o Google nem é consultado (o servidor recusaria de todo jeito).
    // Com token do HUBBI na mão, quem abre a sessão é a troca acima.
    if (!config || hub.hubOnly || tokenHub) return

    const auth = obterAuth(config)
    return onAuthStateChanged(
      auth,
      (user) => {
        if (!user) {
          setEstado('pronto')
          return
        }
        void gravarSessaoDetalhada(user)
          .then(({ ok, motivo }) => {
            if (ok) {
              location.assign(destino)
              return
            }
            // Token bom para o Firebase e recusado por nós: tipicamente conta
            // pessoal — ou sessão derrubada na Configurações, que só volta com
            // um login novo. Encerrar aqui evita o laço de tentar a mesma.
            void auth.signOut()
            setErro(
              motivo === 'sessao-derrubada'
                ? MOTIVOS['sessao-derrubada']!
                : `Entre com uma conta @${dominio}.`
            )
            setEstado('pronto')
          })
          .catch(() => {
            setErro('Não consegui abrir a sessão no servidor. Tente novamente.')
            setEstado('pronto')
          })
      },
      () => setEstado('pronto')
    )
  }, [config, destino, dominio, hub.hubOnly, tokenHub])

  const entrar = useCallback(async () => {
    if (!config) return
    setErro(null)
    setEstado('entrando')
    try {
      const auth = obterAuth(config)
      const provider = new GoogleAuthProvider()
      /**
       * `hd` filtra o seletor de contas do Google para o domínio da empresa.
       * É CONFORTO, NÃO CONTROLE: quem decide acesso é o servidor, em
       * `firebaseToken.ts`. Serve para a pessoa não escolher a conta pessoal e
       * só descobrir que não pode depois de passar pelo login inteiro.
       */
      provider.setCustomParameters({ hd: dominio })
      const cred = await signInWithPopup(auth, provider)

      const ok = await gravarSessao(cred.user)
      if (!ok) {
        await auth.signOut()
        setErro(`Entre com uma conta @${dominio}.`)
        setEstado('pronto')
        return
      }
      location.assign(destino)
    } catch (e) {
      setErro(mensagemDoErro(e))
      setEstado('pronto')
    }
  }, [config, destino, dominio])

  /**
   * HUB_ONLY: nenhum botão de login, só o caminho para o HUBBI. Também durante
   * a troca do token, mesmo sem HUB_ONLY, para não piscar o botão do Google.
   */
  const modoHub = hub.hubOnly || trocandoHub
  const avisoHub =
    erroHub ??
    (expirou
      ? 'Sua sessão expirou. Abra o painel de novo pelo HUBBI.'
      : saiu
        ? 'Você saiu do dashboard. Abra de novo pelo HUBBI quando precisar.'
        : motivo === 'derrubada' || motivo === 'sessao-derrubada'
          ? 'Sua sessão foi encerrada por um administrador. Abra de novo pelo HUBBI.'
          : null)

  return (
    <div className="login">
      <div className="login-arte" aria-hidden="true">
        <div className="brilho brilho-1" />
        <div className="brilho brilho-2" />
        {/*
          A malha não é decoração genérica: são traços de fibra atravessando a
          cena, que é o que este sistema mede. São as mesmas curvas da tela do
          comercial, na mesma paleta.
        */}
        <svg className="malha" viewBox="0 0 1200 780" preserveAspectRatio="xMidYMid slice">
          <path
            d="M0,520 Q280,380 520,460 T920,400 T1200,360"
            fill="none"
            stroke="rgba(217,179,0,0.55)"
            strokeWidth="1.25"
          />
          <path
            d="M80,620 Q420,520 720,560 T1180,480"
            fill="none"
            stroke="rgba(230,108,55,0.4)"
            strokeWidth="1"
          />
          <path
            d="M200,180 Q520,280 780,200 T1120,240"
            fill="none"
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="0.9"
          />
        </svg>
      </div>

      <div className="login-conteudo">
        <section className="login-marca">
          <div className="login-marca-topo">
            <img src="/logo-circular-sebratel.png" alt="" width={46} height={46} />
            <span>Operação Sebratel</span>
          </div>
          <h2>
            A manutenção de fibra <span>em tempo real.</span>
          </h2>
          <p>
            MTTR, produtividade de campo, recorrência e preventivos lidos direto do ERP
            Voalle, com cada consulta guardada de 1 a 30 minutos.
          </p>
        </section>

        <section className="login-card-wrap">
          <div className={`login-card${erro ? ' tremer' : ''}`}>
            <header>
              <span className="etiqueta">MAN · Manutenção FTTX</span>
              <h1>{modoHub ? 'Acesse pelo HUBBI' : 'Acessar o dashboard'}</h1>
              <p>
                {modoHub
                  ? 'Este painel abre só dentro do HUBBI, com a sua conta corporativa.'
                  : 'Entre com a sua conta Google corporativa. As telas liberadas dependem da sua permissão.'}
              </p>
            </header>

            {modoHub ? (
              trocandoHub ? (
                <div className="login-expirou" role="status">
                  <span className="spin">
                    <Icone nome="atualizar" tamanho={15} />
                  </span>
                  <span>Abrindo pelo HUBBI…</span>
                </div>
              ) : (
                <>
                  {avisoHub && (
                    <div className="login-expirou" role="alert">
                      <Icone nome="relogio" tamanho={15} />
                      <span>{avisoHub}</span>
                    </div>
                  )}
                  {/* `_top`: dentro do iframe, abre o HUBBI na janela inteira em
                      vez de um HUBBI dentro do próprio HUBBI */}
                  <a
                    className="botao-google"
                    href={hub.url}
                    target="_top"
                    rel="noopener"
                    style={{ textDecoration: 'none', justifyContent: 'center' }}
                  >
                    Abrir o HUBBI
                  </a>
                </>
              )
            ) : (
              <>
              {expirou && !erro && (
                <div className="login-expirou">
                  <Icone nome="relogio" tamanho={15} />
                  <span>
                    Sua sessão expirou e você foi desconectado. Entre novamente para continuar.
                  </span>
                </div>
              )}

              {saiu && !erro && (
                <div className="login-expirou">
                  <Icone nome="relogio" tamanho={15} />
                  <span>Você saiu do dashboard. Entre novamente quando precisar.</span>
                </div>
              )}

              <div className="login-aviso">
                <div className="icone">
                  <Icone nome="cadeado" tamanho={17} />
                </div>
                <div>
                  <p>
                    Domínio liberado: <b>@{dominio}</b>
                  </p>
                  <span>Não é a sua conta? Saia do Google antes de entrar.</span>
                </div>
              </div>

              {(erro ?? erroHub) && (
                <div className="banner error" role="alert">
                  <Icone nome="alerta" tamanho={14} />
                  <span>{erro ?? erroHub}</span>
                </div>
              )}

              {config === null && (
                <div className="banner">
                  O servidor está sem <code>FIREBASE_API_KEY</code>,{' '}
                  <code>FIREBASE_AUTH_DOMAIN</code>, <code>FIREBASE_PROJECT_ID</code> ou{' '}
                  <code>FIREBASE_APP_ID</code>. Configure no ambiente e recrie o container
                  para habilitar o login.
                </div>
              )}

              <button
                type="button"
                className="botao-google"
                onClick={() => void entrar()}
                disabled={estado !== 'pronto' || config === null}
              >
                <span className="marca">
                  {estado === 'pronto' ? (
                    <MarcaGoogle />
                  ) : (
                    <span className="spin">
                      <Icone nome="atualizar" tamanho={16} />
                    </span>
                  )}
                </span>
                {estado === 'verificando'
                  ? 'Verificando sessão…'
                  : estado === 'entrando'
                    ? 'Autenticando…'
                    : 'Entrar com Google'}
              </button>
              </>
            )}

            <p className="login-rodape">
              Problemas para acessar? Fale com{' '}
              <a href="mailto:intel@sebratel.com.br">intel@sebratel.com.br</a>
            </p>
          </div>
        </section>
      </div>

      <footer className="login-barra">
        <Icone nome="cadeado" tamanho={13} /> Ambiente seguro e monitorado · Inteligência de
        Dados Sebratel
      </footer>
    </div>
  )
}

/** As quatro cores oficiais do Google — marca de terceiro, não vira token. */
function MarcaGoogle() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.25 1.3-1 2.4-2.1 3.1l3.4 2.6c2-1.8 3.1-4.5 3.1-7.7 0-.75-.07-1.5-.2-2.2H12z"
      />
      <path
        fill="#34A853"
        d="M5.8 14.1l-.9.7-2.5 1.9C4.2 20.8 7.9 23 12 23c3 0 5.5-1 7.3-2.7l-3.4-2.6c-.9.6-2.1 1-3.9 1-3 0-5.5-2-6.4-4.7z"
      />
      <path fill="#FBBC05" d="M5.5 9.3 2.9 7.1C1.1 10.4 1.1 14.3 2.9 17.6l2.6-2c-.4-1.2-.4-2.5 0-3.7z" />
      <path
        fill="#4285F4"
        d="M12 5.8c1.7 0 3.2.6 4.4 1.8l3.3-3.3C16.5 2.1 14.4 1 12 1 7.9 1 4.2 3.2 2.9 7.1l2.6 2C6.5 7.4 9.1 5.8 12 5.8z"
      />
    </svg>
  )
}
