import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import {
  Activity, CalendarDays, ChevronLeft, ChevronRight, TrendingUp, TrendingDown, AlertTriangle, RefreshCw,
} from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid, Legend,
} from "recharts";
import {
  buscarHistoricoAcao, hojeISO, indicePregaoAte, somarDiasISO, type PontoHistorico,
} from "../lib/historicoAcoes";

// ─── Tipos ────────────────────────────────────────────────────────────────────

interface AtivoRow {
  id: string;
  ticker: string;
  nome: string | null;
  tipo: string;
  quantidade: number;
  quantidade_original: number | null;
  preco_medio: number;
  data_compra: string;
}

interface LoteRow { ativo_id: string; quantidade: number; preco: number; data_aporte: string }
interface VendaRow { ativo_id: string | null; ticker: string; quantidade_vendida: number; data_venda: string }

type Periodo = "1m" | "3m" | "6m" | "1a" | "tudo";

const PERIODOS: { id: Periodo; label: string; dias: number | null }[] = [
  { id: "1m", label: "1M", dias: 31 },
  { id: "3m", label: "3M", dias: 92 },
  { id: "6m", label: "6M", dias: 183 },
  { id: "1a", label: "1A", dias: 366 },
  { id: "tudo", label: "Desde a compra", dias: null },
];

const CORES = ["#6366f1", "#10b981", "#f59e0b", "#3b82f6", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const fmt = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtPct = (v: number) => `${v >= 0 ? "+" : ""}${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const fmtData = (iso: string) => { const [a, m, d] = iso.split("-"); return `${d}/${m}/${a}`; };
const fmtDataCurta = (iso: string) => { const [, m, d] = iso.split("-"); return `${d}/${m}`; };
const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const diaSemana = (iso: string) => DIAS_SEMANA[new Date(iso + "T12:00:00").getDay()];
const corValor = (v: number) => (v > 0 ? "text-emerald-600" : v < 0 ? "text-rose-600" : "text-slate-500");

// Primeira compra da posição: o lote mais antigo, ou a data de compra gravada.
function primeiraCompra(ativo: AtivoRow, lotes: LoteRow[]): string {
  return lotes
    .filter(l => l.ativo_id === ativo.id)
    .reduce((min, l) => (l.data_aporte < min ? l.data_aporte : min), ativo.data_compra);
}

// Quantidade e preço médio que a posição tinha numa data: compras (lotes) até
// ali menos vendas até ali. O médio não muda com venda, só com compra.
function posicaoNaData(ativo: AtivoRow, lotes: LoteRow[], vendas: VendaRow[], data: string): { qtd: number; pm: number } {
  const lotesDoAtivo = lotes.filter(l => l.ativo_id === ativo.id);
  let comprado: number;
  let pm: number;
  if (lotesDoAtivo.length > 0) {
    const ate = lotesDoAtivo.filter(l => l.data_aporte <= data);
    comprado = ate.reduce((s, l) => s + Number(l.quantidade), 0);
    const custo = ate.reduce((s, l) => s + Number(l.quantidade) * Number(l.preco), 0);
    // Com todos os lotes já comprados, vale o médio gravado (pode ter sido
    // fixado igual ao da corretora).
    pm = ate.length === lotesDoAtivo.length
      ? Number(ativo.preco_medio)
      : (comprado > 0 ? custo / comprado : 0);
  } else {
    const jaComprou = ativo.data_compra <= data;
    comprado = jaComprou ? Number(ativo.quantidade_original ?? ativo.quantidade) : 0;
    pm = jaComprou ? Number(ativo.preco_medio) : 0;
  }
  const vendido = vendas
    .filter(v => (v.ativo_id === ativo.id || (v.ativo_id == null && v.ticker === ativo.ticker)) && v.data_venda <= data)
    .reduce((s, v) => s + Number(v.quantidade_vendida), 0);
  return { qtd: Math.max(0, comprado - vendido), pm };
}

// ─── Tela ─────────────────────────────────────────────────────────────────────

export default function AcompanhamentoAcoes() {
  const [ativos, setAtivos] = useState<AtivoRow[]>([]);
  const [lotes, setLotes] = useState<LoteRow[]>([]);
  const [vendas, setVendas] = useState<VendaRow[]>([]);
  const [historicos, setHistoricos] = useState<Record<string, PontoHistorico[]>>({});
  const [errosHistorico, setErrosHistorico] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const [dataSel, setDataSel] = useState<string | null>(null);
  const [selecao, setSelecao] = useState<string>("todas");
  const [periodo, setPeriodo] = useState<Periodo>("tudo");

  async function carregar() {
    setCarregando(true); setErro(null);
    const [rA, rL, rV] = await Promise.all([
      supabase.from("carteira_investimentos").select("id,ticker,nome,tipo,quantidade,quantidade_original,preco_medio,data_compra").order("ticker"),
      supabase.from("carteira_aportes").select("ativo_id,quantidade,preco,data_aporte"),
      supabase.from("carteira_vendas").select("ativo_id,ticker,quantidade_vendida,data_venda"),
    ]);
    if (rA.error) { setErro("Erro ao carregar a carteira: " + rA.error.message); setCarregando(false); return; }
    const lista = (rA.data || []) as AtivoRow[];
    const lts = (rL.data || []) as LoteRow[];
    setAtivos(lista); setLotes(lts); setVendas((rV.data || []) as VendaRow[]);

    // Um ano pra trás no mínimo (pra consultar qualquer dia recente), ou desde
    // a compra mais antiga; uns dias a mais pra ter o fechamento anterior.
    const tickers = [...new Set(lista.map(a => a.ticker))];
    const maisAntiga = lista.reduce((min, a) => {
      const p = primeiraCompra(a, lts);
      return p < min ? p : min;
    }, somarDiasISO(hojeISO(), -366));
    const inicio = somarDiasISO(maisAntiga, -10);

    const novos: Record<string, PontoHistorico[]> = {};
    const erros: Record<string, string> = {};
    await Promise.all(tickers.map(async t => {
      try { novos[t] = await buscarHistoricoAcao(t, inicio); }
      catch (e) { erros[t] = e instanceof Error ? e.message : "erro"; }
    }));
    setHistoricos(novos); setErrosHistorico(erros);
    setCarregando(false);
  }

  useEffect(() => { carregar(); }, []);

  // Todos os dias com pregão (união das séries), pra navegar ◀ ▶.
  const diasPregao = useMemo(() => {
    const s = new Set<string>();
    Object.values(historicos).forEach(ps => ps.forEach(p => s.add(p.data)));
    return [...s].sort();
  }, [historicos]);

  const ultimoPregao = diasPregao[diasPregao.length - 1] ?? hojeISO();
  const data = dataSel ?? ultimoPregao;

  function navegar(passo: -1 | 1) {
    const i = indicePregaoAte(diasPregao.map(d => ({ data: d, fechamento: 0 })), data);
    const alvo = passo < 0
      ? diasPregao[(diasPregao[i] === data ? i : i + 1) - 1]
      : diasPregao[i + 1];
    if (alvo) setDataSel(alvo);
  }

  // ── Fechamento numa data ───────────────────────────────────────────────────
  // Lucro/prejuízo da posição na data = (fechamento − preço médio) × quantidade
  // que você tinha ali. É o "saldo" da carteira naquele dia, não do dia só.
  const calcularLinhas = (alvo: string) => ativos.map(ativo => {
    const pontos = historicos[ativo.ticker] ?? [];
    const i = indicePregaoAte(pontos, alvo);
    const ponto = i >= 0 ? pontos[i] : null;
    const anterior = i >= 1 ? pontos[i - 1] : null;
    const ultimo = pontos[pontos.length - 1] ?? null;
    const pos = ponto ? posicaoNaData(ativo, lotes, vendas, ponto.data) : { qtd: 0, pm: 0 };
    const variacaoDia = ponto && anterior ? (ponto.fechamento / anterior.fechamento - 1) * 100 : null;
    const resultadoDia = ponto && anterior ? pos.qtd * (ponto.fechamento - anterior.fechamento) : 0;
    const rentNaData = ponto && pos.pm > 0 ? (ponto.fechamento / pos.pm - 1) * 100 : null;
    const ateHoje = ponto && ultimo ? (ultimo.fechamento / ponto.fechamento - 1) * 100 : null;
    return {
      ativo, ponto, anterior, ultimo, ...pos, variacaoDia, resultadoDia, rentNaData, ateHoje,
      valor: ponto ? pos.qtd * ponto.fechamento : 0,
      investido: pos.qtd * pos.pm,
      lucro: ponto ? pos.qtd * (ponto.fechamento - pos.pm) : 0,
    };
  });

  function totais(linhas: ReturnType<typeof calcularLinhas>) {
    const com = linhas.filter(l => l.ponto && l.qtd > 0);
    const valor = com.reduce((s, l) => s + l.valor, 0);
    const investido = com.reduce((s, l) => s + l.investido, 0);
    const lucro = com.reduce((s, l) => s + l.lucro, 0);
    const resultadoDia = com.reduce((s, l) => s + l.resultadoDia, 0);
    const baseDia = valor - resultadoDia;
    return {
      com, valor, investido, lucro, resultadoDia,
      lucroPct: investido > 0 ? (lucro / investido) * 100 : 0,
      resultadoDiaPct: baseDia > 0 ? (resultadoDia / baseDia) * 100 : 0,
    };
  }

  const linhasDia = useMemo(() => calcularLinhas(data), [ativos, lotes, vendas, historicos, data]);
  const naData = totais(linhasDia);
  const hoje = useMemo(() => totais(calcularLinhas(ultimoPregao)), [ativos, lotes, vendas, historicos, ultimoPregao]);
  const comPosicao = naData.com;
  const ehHoje = data >= ultimoPregao;

  const pregaoMostrado = comPosicao[0]?.ponto?.data ?? linhasDia.find(l => l.ponto)?.ponto?.data ?? null;
  const semPregaoNoDia = pregaoMostrado != null && pregaoMostrado !== data;

  // ── Evolução desde a compra ────────────────────────────────────────────────
  const inicioPeriodo = (() => {
    const p = PERIODOS.find(x => x.id === periodo)!;
    return p.dias == null ? "0000-00-00" : somarDiasISO(hojeISO(), -p.dias);
  })();

  const ativoSel = ativos.find(a => a.ticker === selecao) ?? null;

  const serieAtivo = useMemo(() => {
    if (!ativoSel) return [];
    const desde = primeiraCompra(ativoSel, lotes);
    return (historicos[ativoSel.ticker] ?? [])
      .filter(p => p.data >= desde && p.data >= inicioPeriodo)
      .map(p => {
        const { pm } = posicaoNaData(ativoSel, lotes, vendas, p.data);
        return { data: p.data, fechamento: p.fechamento, rent: pm > 0 ? (p.fechamento / pm - 1) * 100 : 0 };
      });
  }, [ativoSel, lotes, vendas, historicos, inicioPeriodo]);

  // Todas juntas, em % sobre o preço médio de cada data (comparável entre si).
  const serieTodas = useMemo(() => {
    const porData = new Map<string, Record<string, number | string>>();
    for (const ativo of ativos) {
      const desde = primeiraCompra(ativo, lotes);
      for (const p of historicos[ativo.ticker] ?? []) {
        if (p.data < desde || p.data < inicioPeriodo) continue;
        const { pm } = posicaoNaData(ativo, lotes, vendas, p.data);
        if (pm <= 0) continue;
        const linha = porData.get(p.data) ?? { data: p.data };
        linha[ativo.ticker] = Math.round((p.fechamento / pm - 1) * 10000) / 100;
        porData.set(p.data, linha);
      }
    }
    return [...porData.values()].sort((a, b) => String(a.data).localeCompare(String(b.data)));
  }, [ativos, lotes, vendas, historicos, inicioPeriodo]);

  const resumoAtivo = useMemo(() => {
    if (serieAtivo.length === 0) return null;
    const precos = serieAtivo.map(p => p.fechamento);
    const max = Math.max(...precos), min = Math.min(...precos);
    return {
      inicio: serieAtivo[0], fim: serieAtivo[serieAtivo.length - 1],
      max: serieAtivo.find(p => p.fechamento === max)!, min: serieAtivo.find(p => p.fechamento === min)!,
    };
  }, [serieAtivo]);

  // Clicar num dia do gráfico leva pra consulta de fechamento daquele dia.
  function aoClicarGrafico(e: any) {
    if (e?.activeLabel) setDataSel(String(e.activeLabel));
  }

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <div className="p-4 md:p-8 space-y-6 max-w-7xl mx-auto text-slate-700">

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-600 rounded-xl text-white shadow-md shadow-indigo-100"><Activity size={24} /></div>
          <div>
            <h2 className="text-2xl font-bold text-slate-800">Acompanhamento</h2>
            <p className="text-slate-400 text-xs">Fechamento de qualquer dia e evolução de cada ativo desde a compra · histórico via Yahoo Finance</p>
          </div>
        </div>
        <button onClick={carregar} disabled={carregando}
          className="flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
          <RefreshCw size={13} className={carregando ? "animate-spin" : ""} /> Atualizar
        </button>
      </div>

      {erro && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs">{erro}</div>}
      {Object.keys(errosHistorico).length > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-200 text-amber-700 rounded-xl text-xs flex items-start gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />
          <span>Não consegui o histórico de: {Object.entries(errosHistorico).map(([t, m]) => `${t} (${m})`).join(", ")}.</span>
        </div>
      )}

      {carregando && diasPregao.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-slate-400 text-sm">Buscando o histórico das cotações...</div>
      ) : ativos.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-slate-400 text-sm">Nenhum ativo na carteira ainda.</div>
      ) : (
        <>
          {/* ── FECHAMENTO DO DIA ─────────────────────────────────────────── */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm">
            <div className="p-5 border-b border-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <CalendarDays size={16} className="text-indigo-500" />
                <span className="text-sm font-bold text-slate-800">Como a carteira fechou em</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={() => navegar(-1)} title="Pregão anterior"
                  className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"><ChevronLeft size={14} /></button>
                <input type="date" value={data} max={hojeISO()} onChange={e => e.target.value && setDataSel(e.target.value)}
                  className="border border-slate-200 rounded-lg px-3 py-1.5 text-sm font-semibold" />
                <button onClick={() => navegar(1)} disabled={data >= ultimoPregao} title="Próximo pregão"
                  className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30"><ChevronRight size={14} /></button>
                <button onClick={() => setDataSel(null)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold ${dataSel == null ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                  Último pregão
                </button>
              </div>
            </div>

            {semPregaoNoDia && (
              <div className="mx-5 mt-4 p-2.5 bg-slate-50 rounded-lg text-xs text-slate-500">
                Não houve pregão em {fmtData(data)} ({diaSemana(data)}) — mostrando o fechamento de <b>{fmtData(pregaoMostrado!)}</b> ({diaSemana(pregaoMostrado!)}).
              </div>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-5">
              <div className="bg-slate-50 rounded-xl p-4">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Carteira na data</div>
                <div className="text-xl font-black text-slate-800 privado">{fmt(naData.valor)}</div>
                <div className="text-[11px] text-slate-400 privado">investido {fmt(naData.investido)}</div>
              </div>
              <div className={`rounded-xl p-4 ${naData.lucro >= 0 ? "bg-emerald-50" : "bg-rose-50"}`}>
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  {naData.lucro >= 0 ? "Lucro" : "Prejuízo"} em {fmtData(pregaoMostrado ?? data)}
                </div>
                <div className={`text-xl font-black privado ${corValor(naData.lucro)}`}>{naData.lucro >= 0 ? "+" : ""}{fmt(naData.lucro)}</div>
                <div className={`text-xs font-bold ${corValor(naData.lucroPct)}`}>{fmtPct(naData.lucroPct)} sobre o investido</div>
              </div>
              <div className="bg-slate-50 rounded-xl p-4">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Só nesse dia</div>
                <div className={`text-xl font-black privado ${corValor(naData.resultadoDia)}`}>{naData.resultadoDia >= 0 ? "+" : ""}{fmt(naData.resultadoDia)}</div>
                <div className={`text-xs font-bold ${corValor(naData.resultadoDiaPct)}`}>
                  {fmtPct(naData.resultadoDiaPct)} · {comPosicao.filter(l => (l.variacaoDia ?? 0) > 0).length} subiram, {comPosicao.filter(l => (l.variacaoDia ?? 0) < 0).length} caíram
                </div>
              </div>
              <div className={`rounded-xl p-4 border-2 ${hoje.lucro >= 0 ? "border-emerald-200" : "border-rose-200"}`}>
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  {hoje.lucro >= 0 ? "Lucro" : "Prejuízo"} hoje ({fmtData(ultimoPregao)})
                </div>
                <div className={`text-xl font-black privado ${corValor(hoje.lucro)}`}>{hoje.lucro >= 0 ? "+" : ""}{fmt(hoje.lucro)}</div>
                <div className={`text-xs font-bold ${corValor(hoje.lucroPct)}`}>{fmtPct(hoje.lucroPct)} sobre {fmt(hoje.investido)}</div>
                {!ehHoje && (
                  <div className={`text-[11px] font-bold mt-1 privado ${corValor(hoje.lucro - naData.lucro)}`}>
                    {hoje.lucro - naData.lucro >= 0 ? "melhorou " : "piorou "}{fmt(Math.abs(hoje.lucro - naData.lucro))} desde {fmtData(pregaoMostrado ?? data)}
                  </div>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-slate-400 text-[10px] font-bold uppercase tracking-wider border-y border-slate-50">
                    <th className="text-left px-5 py-3">Ativo</th>
                    <th className="text-right px-4 py-3">Fechamento</th>
                    <th className="text-right px-4 py-3">Var. dia</th>
                    <th className="text-right px-4 py-3">Qtd na data</th>
                    <th className="text-right px-4 py-3">Valor</th>
                    <th className="text-right px-4 py-3">Resultado do dia</th>
                    <th className="text-right px-4 py-3">Lucro/Prej. na data</th>
                    <th className="text-right px-5 py-3">Até hoje</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {linhasDia.map(l => (
                    <tr key={l.ativo.id} className={`hover:bg-slate-50 ${l.qtd === 0 ? "opacity-50" : ""}`}>
                      <td className="px-5 py-3">
                        <button onClick={() => setSelecao(l.ativo.ticker)} className="font-bold text-slate-800 hover:text-indigo-600" title="Ver a evolução no gráfico">
                          {l.ativo.ticker}
                        </button>
                        {l.qtd === 0 && l.ponto && <div className="text-[10px] text-slate-400">ainda não tinha na data</div>}
                        {errosHistorico[l.ativo.ticker] && <div className="text-[10px] text-rose-500">sem histórico</div>}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-slate-800">{l.ponto ? fmt(l.ponto.fechamento) : "—"}</td>
                      <td className={`px-4 py-3 text-right font-bold ${l.variacaoDia == null ? "text-slate-300" : corValor(l.variacaoDia)}`}>
                        {l.variacaoDia == null ? "—" : (
                          <span className="inline-flex items-center gap-1">
                            {l.variacaoDia >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{fmtPct(l.variacaoDia)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600">{l.qtd > 0 ? l.qtd.toLocaleString("pt-BR") : "—"}</td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-700 privado">{l.qtd > 0 ? fmt(l.valor) : "—"}</td>
                      <td className={`px-4 py-3 text-right font-bold privado ${l.qtd > 0 && l.anterior ? corValor(l.resultadoDia) : "text-slate-300"}`}>
                        {l.qtd > 0 && l.anterior ? `${l.resultadoDia >= 0 ? "+" : ""}${fmt(l.resultadoDia)}` : "—"}
                      </td>
                      <td className={`px-4 py-3 text-right font-bold ${l.qtd > 0 && l.rentNaData != null ? corValor(l.lucro) : "text-slate-300"}`}>
                        {l.qtd > 0 && l.rentNaData != null ? (
                          <>
                            <div className="privado">{l.lucro >= 0 ? "+" : ""}{fmt(l.lucro)}</div>
                            <div className="text-[10px]">{fmtPct(l.rentNaData)} · médio {fmt(l.pm)}</div>
                          </>
                        ) : "—"}
                      </td>
                      <td className={`px-5 py-3 text-right font-bold ${l.ateHoje == null ? "text-slate-300" : corValor(l.ateHoje)}`}>
                        {l.ateHoje == null ? "—" : fmtPct(l.ateHoje)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-100 font-black text-slate-800">
                    <td className="px-5 py-3 text-[10px] uppercase tracking-wider text-slate-400">Total</td>
                    <td colSpan={3}></td>
                    <td className="px-4 py-3 text-right privado">{fmt(naData.valor)}</td>
                    <td className={`px-4 py-3 text-right privado ${corValor(naData.resultadoDia)}`}>{naData.resultadoDia >= 0 ? "+" : ""}{fmt(naData.resultadoDia)}</td>
                    <td className={`px-4 py-3 text-right privado ${corValor(naData.lucro)}`}>
                      {naData.lucro >= 0 ? "+" : ""}{fmt(naData.lucro)}
                      <div className="text-[10px]">{fmtPct(naData.lucroPct)}</div>
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="px-5 py-3 text-[10px] text-slate-400">
              Lucro/prejuízo na data = (fechamento − preço médio) × quantidade que você tinha naquele dia — é o saldo da posição, não só a variação do dia. Quantidade = compras (aportes) até a data menos vendas até a data; vendas já realizadas não entram. "Até hoje" é a variação do preço desde a data.
            </p>
          </div>

          {/* ── EVOLUÇÃO DESDE A COMPRA ───────────────────────────────────── */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-slate-800 mr-1">Evolução desde a compra</span>
                <button onClick={() => setSelecao("todas")}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold ${selecao === "todas" ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                  Todas (%)
                </button>
                {ativos.map(a => (
                  <button key={a.id} onClick={() => setSelecao(a.ticker)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold ${selecao === a.ticker ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}>
                    {a.ticker}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-fit">
                {PERIODOS.map(p => (
                  <button key={p.id} onClick={() => setPeriodo(p.id)}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold ${periodo === p.id ? "bg-white text-indigo-600 shadow-sm" : "text-slate-500"}`}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {ativoSel && resumoAtivo && (
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Preço médio</div>
                  <div className="text-base font-black text-slate-800">{fmt(Number(ativoSel.preco_medio))}</div>
                  <div className="text-[10px] text-slate-400">1ª compra {fmtData(primeiraCompra(ativoSel, lotes))}</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Último fechamento</div>
                  <div className="text-base font-black text-slate-800">{fmt(resumoAtivo.fim.fechamento)}</div>
                  <div className={`text-[10px] font-bold ${corValor(resumoAtivo.fim.rent)}`}>{fmtPct(resumoAtivo.fim.rent)} sobre o médio</div>
                </div>
                <div className="bg-slate-50 rounded-xl p-3">
                  <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">No período</div>
                  <div className={`text-base font-black ${corValor(resumoAtivo.fim.fechamento - resumoAtivo.inicio.fechamento)}`}>
                    {fmtPct((resumoAtivo.fim.fechamento / resumoAtivo.inicio.fechamento - 1) * 100)}
                  </div>
                  <div className="text-[10px] text-slate-400">desde {fmtData(resumoAtivo.inicio.data)}</div>
                </div>
                <div className="bg-emerald-50 rounded-xl p-3">
                  <div className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">Máxima</div>
                  <div className="text-base font-black text-emerald-700">{fmt(resumoAtivo.max.fechamento)}</div>
                  <div className="text-[10px] text-emerald-500">{fmtData(resumoAtivo.max.data)}</div>
                </div>
                <div className="bg-rose-50 rounded-xl p-3">
                  <div className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">Mínima</div>
                  <div className="text-base font-black text-rose-700">{fmt(resumoAtivo.min.fechamento)}</div>
                  <div className="text-[10px] text-rose-500">{fmtData(resumoAtivo.min.data)}</div>
                </div>
              </div>
            )}

            <div className="h-80">
              {(ativoSel ? serieAtivo.length : serieTodas.length) === 0 ? (
                <div className="h-full flex items-center justify-center text-slate-400 text-sm">Sem dados nesse período.</div>
              ) : ativoSel ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={serieAtivo} onClick={aoClicarGrafico} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="data" tickFormatter={fmtDataCurta} tick={{ fontSize: 10, fill: "#94a3b8" }} minTickGap={24} />
                    <YAxis domain={["auto", "auto"]} tickFormatter={v => `R$${Number(v).toFixed(2)}`} tick={{ fontSize: 10, fill: "#94a3b8" }} width={64} />
                    <Tooltip content={({ active, payload }: any) => active && payload?.[0] ? (
                      <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 shadow text-xs">
                        <div className="font-bold text-slate-700">{fmtData(payload[0].payload.data)}</div>
                        <div>Fechamento: <b>{fmt(payload[0].payload.fechamento)}</b></div>
                        <div className={corValor(payload[0].payload.rent)}>Sobre o médio: <b>{fmtPct(payload[0].payload.rent)}</b></div>
                      </div>
                    ) : null} />
                    <ReferenceLine y={Number(ativoSel.preco_medio)} stroke="#f59e0b" strokeDasharray="5 4"
                      label={{ value: `P. médio ${fmt(Number(ativoSel.preco_medio))}`, position: "insideTopLeft", fontSize: 10, fill: "#d97706" }} />
                    <ReferenceLine x={data} stroke="#6366f1" strokeOpacity={0.4} />
                    <Line type="monotone" dataKey="fechamento" stroke="#6366f1" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={serieTodas} onClick={aoClicarGrafico} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="data" tickFormatter={fmtDataCurta} tick={{ fontSize: 10, fill: "#94a3b8" }} minTickGap={24} />
                    <YAxis tickFormatter={v => `${v}%`} tick={{ fontSize: 10, fill: "#94a3b8" }} width={48} />
                    <Tooltip
                      labelFormatter={(l: any) => fmtData(String(l))}
                      formatter={(v: any, nome: any) => [fmtPct(Number(v)), nome]}
                      contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine y={0} stroke="#94a3b8" />
                    <ReferenceLine x={data} stroke="#6366f1" strokeOpacity={0.4} />
                    {ativos.map((a, i) => (
                      <Line key={a.id} type="monotone" dataKey={a.ticker} stroke={CORES[i % CORES.length]}
                        strokeWidth={2} dot={false} connectNulls />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
            <p className="text-[10px] text-slate-400">
              {ativoSel
                ? "Linha tracejada = seu preço médio. Acima dela você está no lucro."
                : "Cada linha é a rentabilidade do ativo sobre o seu preço médio, desde a primeira compra — dá pra comparar quem foi melhor."}
              {" "}Clique num dia do gráfico pra ver o fechamento daquele dia na tabela acima (linha vertical azul).
            </p>
          </div>
        </>
      )}
    </div>
  );
}
