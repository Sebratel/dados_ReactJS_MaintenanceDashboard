'use client'

import { useEffect, useRef, useState } from 'react'
import { Icone } from '@/components/Icone'
import { semEmoji } from '@/lib/formato'
import {
  CHAVES_FILTRO_SALVO,
  listasDoFiltro,
  mesmoFiltro,
  resumoFiltro,
  type ChaveFiltroSalvo,
} from '@/lib/filtroSalvo'
import { useFiltroSalvo } from './FiltroSalvo'

/**
 * O botão "Meu filtro" da barra: salvar o recorte atual como padrão pessoal,
 * reaplicar o salvo e removê-lo. O período nunca entra (ver lib/filtroSalvo).
 *
 * O destaque do botão (`ativo`, como um filtro aplicado) é o selo "em uso":
 * sem ele, quem abre com o padrão aplicado esquece que está filtrado e lê o
 * número de 6 cidades como se fosse a operação inteira.
 */
export function MeuFiltro({
  atual,
  salvoNestaTela,
  rotulos,
  aoAplicar,
}: {
  /** os filtros de dimensão que estão na URL agora */
  atual: string
  /** o salvo como esta tela o enxerga (Preventivos poda tipos de reparo) */
  salvoNestaTela: string | null
  rotulos: Record<ChaveFiltroSalvo, string>
  aoAplicar: (patch: Record<string, string[] | undefined>) => void
}) {
  const { salvo, setSalvo } = useFiltroSalvo()
  const [aberto, setAberto] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [falha, setFalha] = useState<string | null>(null)
  const caixa = useRef<HTMLDivElement>(null)

  const emUso = salvoNestaTela !== null && atual !== '' && mesmoFiltro(atual, salvoNestaTela)
  const atualIgualSalvo = salvo !== null && mesmoFiltro(atual, salvo)

  useEffect(() => {
    if (!aberto) return
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false)
    const fora = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('keydown', tecla)
    document.addEventListener('mousedown', fora)
    return () => {
      document.removeEventListener('keydown', tecla)
      document.removeEventListener('mousedown', fora)
    }
  }, [aberto])

  async function chamar(metodo: 'PUT' | 'DELETE') {
    setOcupado(true)
    setFalha(null)
    try {
      const r = await fetch('/api/filtro-salvo', {
        method: metodo,
        headers: { 'content-type': 'application/json' },
        body: metodo === 'PUT' ? JSON.stringify({ filtro: atual }) : undefined,
      })
      const corpo = (await r.json().catch(() => ({}))) as { filtro?: string | null; erro?: string }
      if (!r.ok) throw new Error(corpo.erro ?? `falha ${r.status}`)
      setSalvo(corpo.filtro ?? null)
      setAberto(false)
    } catch (e) {
      setFalha(e instanceof Error ? e.message : String(e))
    } finally {
      setOcupado(false)
    }
  }

  function aplicarSalvo() {
    if (!salvo) return
    const l = listasDoFiltro(salvo)
    aoAplicar(Object.fromEntries(CHAVES_FILTRO_SALVO.map((c) => [c, l[c].length ? l[c] : undefined])))
    setAberto(false)
  }

  const linhas = salvo ? resumoFiltro(salvo, rotulos) : []

  return (
    <div className={`filtro${emUso ? ' ativo' : ''}`} ref={caixa}>
      <button
        type="button"
        onClick={() => {
          setFalha(null)
          setAberto((a) => !a)
        }}
        aria-expanded={aberto}
        aria-haspopup="dialog"
        title={emUso ? 'Você está usando o seu filtro salvo' : 'Salvar ou aplicar o seu filtro padrão'}
      >
        <span className="nome">Meu filtro</span>
        {emUso && <span className="valor">em uso</span>}
        <Icone nome="baixo" tamanho={11} />
      </button>

      {aberto && (
        <div className="pop direita" role="dialog" aria-label="Meu filtro">
          <span className="pop-titulo">Seu filtro salvo</span>
          {linhas.length ? (
            <ul className="meu-filtro-resumo">
              {linhas.map((l) => (
                <li key={l}>{semEmoji(l)}</li>
              ))}
            </ul>
          ) : (
            <p className="pop-vazio">Nenhum filtro salvo.</p>
          )}

          <div className="pop-secao">
            <button
              type="button"
              className="opcao"
              onClick={() => chamar('PUT')}
              disabled={ocupado || atual === '' || atualIgualSalvo}
            >
              <span className="marca"><Icone nome="ok" tamanho={13} /></span>
              {salvo ? 'Substituir pelos filtros atuais' : 'Salvar os filtros atuais'}
            </button>
            {salvo && !emUso && (
              <button type="button" className="opcao" onClick={aplicarSalvo} disabled={ocupado}>
                <span className="marca"><Icone nome="direita" tamanho={13} /></span>
                Aplicar meu filtro
              </button>
            )}
            {salvo && (
              <button type="button" className="opcao" onClick={() => chamar('DELETE')} disabled={ocupado}>
                <span className="marca"><Icone nome="fechar" tamanho={12} /></span>
                Remover meu filtro
              </button>
            )}
            {falha && <span className="pop-erro">{falha}</span>}
          </div>

          <p className="pop-nota">
            Entra sozinho quando você abre o dashboard sem filtro no link. O período não é salvo:
            vale sempre o mês corrente. Só você vê o seu.
          </p>
        </div>
      )}
    </div>
  )
}
