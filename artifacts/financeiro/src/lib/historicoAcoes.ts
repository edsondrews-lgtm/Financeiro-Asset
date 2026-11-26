// Histórico diário de fechamento das ações/FIIs, servido por /api/historico
// (Yahoo Finance via função do Vercel). Guarda em memória durante a sessão:
// o fechamento de um dia passado não muda.

export interface PontoHistorico {
  data: string;       // YYYY-MM-DD do pregão
  fechamento: number;
}

const cache = new Map<string, Promise<PontoHistorico[]>>();

export function buscarHistoricoAcao(ticker: string, inicio: string): Promise<PontoHistorico[]> {
  const chave = `${ticker}|${inicio}`;
  let pedido = cache.get(chave);
  if (!pedido) {
    pedido = fetch(`/api/historico?ticker=${encodeURIComponent(ticker)}&inicio=${inicio}`)
      .then(async r => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        return j.pontos as PontoHistorico[];
      });
    // Falhou: tira do cache pra a próxima tentativa buscar de novo.
    pedido.catch(() => cache.delete(chave));
    cache.set(chave, pedido);
  }
  return pedido;
}

export function hojeISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function somarDiasISO(iso: string, dias: number): string {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Índice do último pregão com data <= `data` (pontos em ordem crescente), ou -1.
export function indicePregaoAte(pontos: PontoHistorico[], data: string): number {
  let lo = 0, hi = pontos.length;
  while (lo < hi) {
    const meio = (lo + hi) >> 1;
    if (pontos[meio].data <= data) lo = meio + 1; else hi = meio;
  }
  return lo - 1;
}
