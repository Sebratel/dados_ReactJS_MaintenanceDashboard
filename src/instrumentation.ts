/**
 * Roda uma vez quando o servidor sobe. Hoje só avisa, no log do container, como
 * ficou a entrada pelo HUBBI — para que um HUB_ONLY ignorado por falta de
 * segredo não passe despercebido (o painel continuaria abrindo pelo Google).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { lerConfigHub } = await import('@/server/auth/hubSso')
  const hub = lerConfigHub()
  if (hub.hubOnlyIgnorado) {
    console.warn('[auth] HUB_ONLY=true IGNORADO: falta HUB_SSO_SECRET ou HUB_APP_ID.')
  } else if (hub.hubOnly) {
    console.info('[auth] HUB_ONLY ativo: só entra quem vem do HUBBI — sem exceção de admin.')
  } else if (hub.ligado) {
    console.info('[auth] entrada pelo HUBBI ligada (o login com Google continua valendo).')
  }
  if (hub.ligado && hub.segredo.length < 32) {
    console.warn('[auth] HUB_SSO_SECRET com menos de 32 caracteres: o HUBBI não emite token com ele.')
  }
}
