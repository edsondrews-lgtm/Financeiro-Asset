// Histórico de CDI (Banco Central, série 4389) e cálculo de juros compostos
// sobre uma lista de aportes/retiradas com data. Usado tanto pela tela de
// Caixinhas (histórico detalhado por caixinha) quanto pelo Painel Geral
// (recalcular o total sem precisar montar a tela de Caixinhas).

import { dataLocalISO } from './consorcioSaldo';
import { contarDiasUteis } from './diasUteis';

export type CdiMap = Map<string, number>;

export function fmtDataBCB(d: Date): string {
  const dd   = String(d.getDate()).padStart(2, '0');
  const mm   = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function cdiAnualParaDiario(valorAnual: number): number {
  if (valorAnual <= 0) return 0;
  if (valorAnual < 1) return valorAnual;
  return (Math.pow(1 + valorAnual / 100, 1 / 252) - 1) * 100;
}

export async function buscarHistoricoCDI(dataInicio: Date): Promise<CdiMap> {
  const hoje = new Date();
  // Recua pelo menos 15 dias: numa aplicação feita hoje (ou em feriado) ainda
  // não há taxa publicada desde a data dela, e a previsão precisa da última.
  const limite = new Date(hoje); limite.setDate(limite.getDate() - 15);
  if (dataInicio > limite) dataInicio = limite;
  const url  = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.4389/dados?formato=json`
            + `&dataInicial=${fmtDataBCB(dataInicio)}&dataFinal=${fmtDataBCB(hoje)}`;
  const res  = await fetch(url);
  if (!res.ok) throw new Error(`BCB ${res.status}`);
  const dados = await res.json() as { data: string; valor: string }[];
  const map: CdiMap = new Map();
  for (const d of dados) {
    const [dd, mm, yyyy] = d.data.split('/');
    const valorDiario = cdiAnualParaDiario(parseFloat(d.valor));
    map.set(`${yyyy}-${mm}-${dd}`, valorDiario);
  }
  return map;
}

export function diasCorridos(data: string): number {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dep  = new Date(data + 'T12:00:00');
  return Math.max(0, Math.floor((hoje.getTime() - dep.getTime()) / 86400000));
}

// Taxa mais recente publicada (%/dia) e a data dela.
export function ultimaTaxaCDI(cdiMap: CdiMap): { data: string; taxa: number } | null {
  const ultimo = [...cdiMap.entries()].sort(([a], [b]) => b.localeCompare(a))[0];
  return ultimo ? { data: ultimo[0], taxa: ultimo[1] } : null;
}

export interface LancamentoCDI {
  data_aporte: string;
  valor_adicionado: number;
}

export interface LinhaRendimento<T extends LancamentoCDI = LancamentoCDI> {
  aporte: T;
  dias: number;
  valorInicial: number;
  rendimento: number;
  valorFinal: number;
}

// `percentualCdi` = quanto do CDI a caixinha paga (100 = CDI cheio) e
// `vencimento` = dia em que ela para de render (aplicações como LCI/LCA).
export function calcularJurosCompostos<T extends LancamentoCDI>(
  aportes: T[],
  taxaFallbackPct: number,
  cdiMap: CdiMap = new Map(),
  percentualCdi = 100,
  vencimento: string | null = null,
): { linhas: LinhaRendimento<T>[]; saldoProjetado: number; totalDepositado: number; totalRendimento: number } {
  const hojeStr = dataLocalISO();
  const fim     = vencimento && vencimento < hojeStr ? vencimento : hojeStr;
  const fracao  = percentualCdi / 100;

  const sorted = [...cdiMap.entries()]
    .filter(([d]) => d < fim)
    .sort(([a], [b]) => a.localeCompare(b));

  const cumLog: { date: string; log: number }[] = [];
  let running = 0;
  for (const [date, taxa] of sorted) {
    running += Math.log1p((taxa / 100) * fracao);
    cumLog.push({ date, log: running });
  }
  const totalLog = running;
  const usaCDI   = cdiMap.size > 0;

  function logAntesDe(dateStr: string): number {
    let lo = 0, hi = cumLog.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cumLog[mid].date < dateStr) lo = mid + 1; else hi = mid; }
    return lo === 0 ? 0 : cumLog[lo - 1].log;
  }

  const linhas: LinhaRendimento<T>[] = aportes
    .filter(a => a.valor_adicionado !== 0)
    .map(a => {
      const n    = Math.max(0, diasCorridos(a.data_aporte) - (fim < hojeStr ? diasCorridos(fim) : 0));
      const fator = usaCDI
        ? Math.exp(totalLog - logAntesDe(a.data_aporte))
        : Math.pow(1 + (taxaFallbackPct / 100) * fracao, n);
      const vf        = a.valor_adicionado * fator;
      const rendimento = vf - a.valor_adicionado;
      return { aporte: a, dias: n, valorInicial: a.valor_adicionado, rendimento, valorFinal: vf };
    });

  const totalDepositado = linhas.reduce((s, l) => s + l.valorInicial, 0);
  const saldoProjetado  = linhas.reduce((s, l) => s + l.valorFinal, 0);
  return { linhas, saldoProjetado, totalDepositado, totalRendimento: saldoProjetado - totalDepositado };
}

// Previsão de quanto a aplicação vale no vencimento: parte do saldo de hoje e
// compõe a última taxa publicada nos dias úteis que ainda faltam. Supõe o CDI
// parado no nível atual — se a Selic mudar, a previsão muda junto.
export function preverNoVencimento(
  saldoHoje: number,
  dataAplicacao: string,
  vencimento: string,
  cdiMap: CdiMap,
  percentualCdi: number,
): number | null {
  const ultima = ultimaTaxaCDI(cdiMap);
  if (!ultima) return null;
  const hojeStr = dataLocalISO();
  // Dias já contados no saldo: publicados e anteriores a hoje.
  const ultimoContado = [...cdiMap.keys()].filter(d => d < hojeStr).sort().pop();
  let inicio = dataAplicacao;
  if (ultimoContado && ultimoContado >= dataAplicacao) {
    const seguinte = new Date(ultimoContado + 'T12:00:00');
    seguinte.setDate(seguinte.getDate() + 1);
    inicio = dataLocalISO(seguinte);
  }
  const dias = contarDiasUteis(inicio, vencimento);
  return saldoHoje * Math.pow(1 + (ultima.taxa / 100) * (percentualCdi / 100), dias);
}
