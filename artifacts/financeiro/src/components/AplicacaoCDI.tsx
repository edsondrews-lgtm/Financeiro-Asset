// Aplicação com vencimento (LCI, LCA...) que rende um % do CDI. Fica guardada
// como uma caixinha com `vencimento` e um único aporte (valor + data).

import { useState } from 'react'
import { Landmark, Edit2, Trash2, X } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { type CdiMap, calcularJurosCompostos, preverNoVencimento, ultimaTaxaCDI } from '../lib/cdi'
import { dataLocalISO } from '../lib/consorcioSaldo'
import { fmt } from '../lib/constants'

interface Aplicacao {
  id: string
  nome: string
  valor_atual: number
  percentual_cdi: number
  vencimento: string
  descricao: string | null
}

interface AporteAplicacao {
  id: string
  valor_adicionado: number
  data_aporte: string
}

const fmtDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('pt-BR')
const fmtPct = (v: number, casas = 2) => v.toLocaleString('pt-BR', { maximumFractionDigits: casas })
// Aceita "100.000,00", "100.000" (ponto de milhar) e "89.5".
const lerNumero = (s: string) => {
  const t = s.trim()
  return Number(t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t)
}
const diasEntre = (a: string, b: string) =>
  Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)

function somarMeses(data: string, meses: number): string {
  const [a, m, d] = data.split('-').map(Number)
  const ultimoDia = new Date(a, m - 1 + meses + 1, 0, 12).getDate()
  return dataLocalISO(new Date(a, m - 1 + meses, Math.min(d, ultimoDia), 12))
}

const campo = 'w-full border border-slate-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-emerald-400'
const rotulo = 'block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5'

export function FormAplicacao({ aplicacao, aporte, onSalvo, onFechar }: {
  aplicacao?: Aplicacao
  aporte?: AporteAplicacao
  onSalvo: () => void
  onFechar: () => void
}) {
  const [form, setForm] = useState({
    nome: aplicacao?.nome ?? '',
    valor: aporte ? String(aporte.valor_adicionado).replace('.', ',') : '',
    percentual: aplicacao ? String(aplicacao.percentual_cdi).replace('.', ',') : '',
    data: aporte?.data_aporte ?? dataLocalISO(),
    vencimento: aplicacao?.vencimento ?? '',
    descricao: aplicacao?.descricao ?? '',
  })
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const mudar = (parte: Partial<typeof form>) => setForm(f => ({ ...f, ...parte }))

  async function gravar(valor: number, percentual: number): Promise<string | null> {
    const dados = {
      nome: form.nome.trim(),
      valor_atual: valor,
      percentual_cdi: percentual,
      vencimento: form.vencimento,
      descricao: form.descricao.trim() || null,
    }
    const lancamento = { valor_adicionado: valor, valor_anterior: 0, valor_apos: valor, data_aporte: form.data }

    let id = aplicacao?.id
    if (id) {
      const { error } = await supabase.from('caixinhas').update(dados).eq('id', id)
      if (error) return error.message
    } else {
      const { data, error } = await supabase.from('caixinhas')
        .insert({ ...dados, taxa_rendimento_mensal: 0.0325 }).select('id').single()
      if (error) return error.message
      id = data.id as string
    }

    const { error } = aporte
      ? await supabase.from('caixinhas_aportes').update(lancamento).eq('id', aporte.id)
      : await supabase.from('caixinhas_aportes').insert({ ...lancamento, caixinha_id: id, observacao: 'Aplicação' })
    if (error) {
      // Sem o lançamento a aplicação nova ficaria pela metade.
      if (!aplicacao) await supabase.from('caixinhas').delete().eq('id', id)
      return error.message
    }
    return null
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault()
    const valor = lerNumero(form.valor)
    const percentual = lerNumero(form.percentual)
    if (!form.nome.trim()) { setErro('Informe um nome.'); return }
    if (!(valor > 0)) { setErro('Informe o valor aplicado.'); return }
    if (!(percentual > 0 && percentual <= 300)) { setErro('Informe o % do CDI, por exemplo 89,5.'); return }
    if (!form.data || !form.vencimento || form.vencimento <= form.data) {
      setErro('O vencimento precisa ser depois da data da aplicação.'); return
    }
    setSalvando(true); setErro(null)
    const falha = await gravar(valor, percentual)
    setSalvando(false)
    if (falha) {
      setErro(/percentual_cdi|vencimento/.test(falha)
        ? 'Falta atualizar o banco de dados: rode a migration 022 no Supabase e tente de novo.'
        : 'Erro ao salvar: ' + falha)
      return
    }
    onSalvo()
  }

  return (
    <form onSubmit={salvar} className="space-y-4">
      <div>
        <h3 className="text-sm font-bold text-slate-700">{aplicacao ? 'Editar aplicação' : 'Nova aplicação'}</h3>
        <p className="text-xs text-slate-400 mt-0.5">Para LCI, LCA e outras isentas de imposto que rendem um % do CDI até o vencimento.</p>
      </div>
      {erro && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs">{erro}</div>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <label htmlFor="apl-nome" className={rotulo}>Nome *</label>
          <input id="apl-nome" value={form.nome} onChange={e => mudar({ nome: e.target.value })} placeholder="Ex: LCA 1 ano" className={campo} />
        </div>
        <div>
          <label htmlFor="apl-valor" className={rotulo}>Valor aplicado (R$) *</label>
          <input id="apl-valor" inputMode="decimal" value={form.valor} onChange={e => mudar({ valor: e.target.value })} placeholder="Ex: 5000,00" className={campo} />
        </div>
        <div>
          <label htmlFor="apl-pct" className={rotulo}>% do CDI *</label>
          <input id="apl-pct" inputMode="decimal" value={form.percentual} onChange={e => mudar({ percentual: e.target.value })} placeholder="Ex: 90" className={campo} />
        </div>
        <div>
          <label htmlFor="apl-data" className={rotulo}>Data da aplicação *</label>
          <input id="apl-data" type="date" value={form.data} onChange={e => mudar({ data: e.target.value })} className={campo} />
        </div>
        <div>
          <label htmlFor="apl-venc" className={rotulo}>Vencimento *</label>
          <input id="apl-venc" type="date" value={form.vencimento} onChange={e => mudar({ vencimento: e.target.value })} className={campo} />
          <div className="flex gap-2 mt-2">
            {[{ t: '6 meses', m: 6 }, { t: '1 ano', m: 12 }, { t: '2 anos', m: 24 }].map(p => (
              <button key={p.m} type="button" disabled={!form.data} onClick={() => mudar({ vencimento: somarMeses(form.data, p.m) })}
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg text-xs font-bold">{p.t}</button>
            ))}
          </div>
        </div>
        <div className="md:col-span-2">
          <label htmlFor="apl-desc" className={rotulo}>Descrição</label>
          <input id="apl-desc" value={form.descricao} onChange={e => mudar({ descricao: e.target.value })} placeholder="Ex: banco ou número do contrato" className={campo} />
        </div>
      </div>

      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onFechar} className="px-4 py-2 text-xs font-bold text-slate-500 hover:text-slate-700">Cancelar</button>
        <button type="submit" disabled={salvando}
          className="px-6 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold disabled:opacity-50">
          {salvando ? 'Salvando...' : 'Salvar'}
        </button>
      </div>
    </form>
  )
}

export function CardAplicacao({ aplicacao, aportes, cdiMap, taxaFallback, carregandoCdi, onAtualizar }: {
  aplicacao: Aplicacao
  aportes: AporteAplicacao[]
  cdiMap: CdiMap
  taxaFallback: number
  carregandoCdi: boolean
  onAtualizar: () => void
}) {
  const [editando, setEditando] = useState(false)
  const [excluindo, setExcluindo] = useState(false)

  const aporte = aportes[0]
  const { vencimento, percentual_cdi } = aplicacao
  const { saldoProjetado, totalDepositado, totalRendimento } =
    calcularJurosCompostos(aportes, taxaFallback, cdiMap, percentual_cdi, vencimento)
  const saldo = aporte ? saldoProjetado : aplicacao.valor_atual

  const hoje = dataLocalISO()
  const venceu = hoje >= vencimento
  const faltam = diasEntre(hoje, vencimento)
  const previsto = aporte && !venceu ? preverNoVencimento(saldo, aporte.data_aporte, vencimento, cdiMap, percentual_cdi) : null
  const prazoTotal = aporte ? diasEntre(aporte.data_aporte, vencimento) : 0
  const progresso = venceu ? 100 : prazoTotal > 0 ? Math.min(100, Math.max(0, ((prazoTotal - faltam) / prazoTotal) * 100)) : 0
  const ultima = ultimaTaxaCDI(cdiMap)
  const cdiAnual = ultima ? (Math.pow(1 + ultima.taxa / 100, 252) - 1) * 100 : null

  async function excluir() {
    if (!confirm(`Excluir a aplicação "${aplicacao.nome}"? Esta ação não pode ser desfeita.`)) return
    setExcluindo(true)
    const { error } = await supabase.from('caixinhas').delete().eq('id', aplicacao.id)
    setExcluindo(false)
    if (error) { alert('Erro ao excluir: ' + error.message); return }
    onAtualizar()
  }

  return (
    <div className="bg-white border border-slate-100 rounded-2xl shadow-sm p-5 space-y-4 hover:shadow-md transition-shadow">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-emerald-100 text-emerald-600 rounded-xl"><Landmark size={18} /></div>
          <h3 className="text-sm font-bold text-slate-800 leading-tight">{aplicacao.nome}</h3>
        </div>
        <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full whitespace-nowrap">
          {fmtPct(percentual_cdi)}% do CDI
        </span>
      </div>

      <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-xl p-4 space-y-1">
        <div className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">{venceu ? 'Valor no vencimento' : 'Valor hoje'}</div>
        <div className="text-3xl font-black text-white privado">{fmt(saldo)}</div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="bg-blue-50 border border-blue-100 rounded-xl p-3">
          <div className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">Aplicado</div>
          <div className="text-base font-black text-blue-700 mt-0.5 privado">{fmt(aporte ? totalDepositado : aplicacao.valor_atual)}</div>
          {aporte && <div className="text-[10px] text-blue-500 mt-0.5">em {fmtDate(aporte.data_aporte)}</div>}
        </div>
        <div className="bg-emerald-50 border border-emerald-100 rounded-xl p-3">
          <div className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Já rendeu</div>
          <div className="text-base font-black text-emerald-700 mt-0.5 privado">+{fmt(totalRendimento)}</div>
          <div className="text-[10px] text-emerald-600 mt-0.5">{ultima ? 'pelo CDI oficial' : 'taxa aproximada'}</div>
        </div>
      </div>

      {!venceu && (
        <div className="bg-slate-50 rounded-xl p-3">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Previsão no vencimento</div>
          {previsto !== null ? (
            <>
              <div className="text-lg font-black text-slate-800 mt-0.5 privado">{fmt(previsto)}</div>
              <div className="text-xs font-bold text-emerald-600 privado">+{fmt(previsto - totalDepositado)} de rendimento</div>
              {cdiAnual !== null && (
                <div className="text-[10px] text-slate-500 mt-1">Se o CDI continuar em {fmtPct(cdiAnual)}% ao ano. Muda se a Selic mudar.</div>
              )}
            </>
          ) : (
            <div className="text-xs text-slate-500 mt-1">
              {carregandoCdi ? 'Buscando o CDI no Banco Central...' : 'Sem o CDI do Banco Central agora. Tente mais tarde.'}
            </div>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
          <div className="h-2 rounded-full bg-emerald-500" style={{ width: `${progresso}%` }} />
        </div>
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>{venceu ? 'Venceu' : 'Vence'} em {fmtDate(vencimento)}</span>
          {!venceu && <span className="font-bold">faltam {faltam} dia{faltam !== 1 ? 's' : ''}</span>}
        </div>
      </div>

      {venceu && (
        <div className="p-2.5 bg-amber-50 border border-amber-100 rounded-xl text-xs text-amber-700">
          Parou de render no vencimento. Quando o dinheiro sair daqui, exclua esta aplicação.
        </div>
      )}
      {aplicacao.descricao && <p className="text-xs text-slate-400 italic">{aplicacao.descricao}</p>}

      <div className="grid grid-cols-2 gap-2 pt-1">
        <button onClick={() => setEditando(true)}
          className="flex items-center justify-center gap-1.5 py-2 bg-amber-500 hover:bg-amber-400 text-white rounded-xl text-xs font-bold transition-all">
          <Edit2 size={14} /> Editar
        </button>
        <button onClick={excluir} disabled={excluindo}
          className="flex items-center justify-center gap-1.5 py-2 bg-rose-500 hover:bg-rose-400 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50">
          <Trash2 size={14} /> Excluir
        </button>
      </div>

      {editando && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto relative">
            <button onClick={() => setEditando(false)} aria-label="Fechar" className="absolute right-4 top-4 p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"><X size={16} /></button>
            <FormAplicacao aplicacao={aplicacao} aporte={aporte}
              onSalvo={() => { setEditando(false); onAtualizar() }} onFechar={() => setEditando(false)} />
          </div>
        </div>
      )}
    </div>
  )
}
