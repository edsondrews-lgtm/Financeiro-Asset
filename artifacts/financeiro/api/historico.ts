// Histórico de fechamentos diários de uma ação/FII da B3, via Yahoo Finance.
// A brapi (usada pras cotações ao vivo) só libera 3 meses de histórico no
// plano grátis, e o Yahoo não aceita chamada direto do navegador (CORS) — por
// isso passa por esta função no Vercel. Em dev, o vite.config.ts reusa
// `processarHistorico` num middleware, pra mesma URL funcionar local.
//
// GET /api/historico?ticker=BBAS3&inicio=2025-08-01
//   → { ticker, pontos: [{ data: "2025-08-01", fechamento: 18.42 }, ...] }

export interface PontoHistorico {
  data: string;       // YYYY-MM-DD do pregão (horário de Brasília)
  fechamento: number; // preço de fechamento do dia
}

// O query1 às vezes devolve 429 pra IPs de nuvem; o query2 é o mesmo serviço.
const HOSTS_YAHOO = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

export async function buscarHistoricoYahoo(ticker: string, inicio: string): Promise<PontoHistorico[]> {
  const period1 = Math.floor(Date.parse(inicio + "T00:00:00Z") / 1000);
  const period2 = Math.floor(Date.now() / 1000);
  let ultimoErro = "sem resposta";

  for (const host of HOSTS_YAHOO) {
    const url = `https://${host}/v8/finance/chart/${ticker}.SA?period1=${period1}&period2=${period2}&interval=1d`;
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!r.ok) { ultimoErro = `Yahoo ${r.status}`; continue; }

    const j: any = await r.json();
    const res = j?.chart?.result?.[0];
    if (!res?.timestamp) throw new Error(j?.chart?.error?.description || `sem histórico para ${ticker}`);

    // timestamp é a abertura do pregão em UTC; o gmtoffset traz pro dia local.
    const offset = Number(res.meta?.gmtoffset ?? -10800);
    const fechamentos: (number | null)[] = res.indicators?.quote?.[0]?.close ?? [];
    const porData = new Map<string, number>();
    res.timestamp.forEach((ts: number, i: number) => {
      const f = fechamentos[i];
      if (f == null || !Number.isFinite(f)) return;
      const data = new Date((ts + offset) * 1000).toISOString().slice(0, 10);
      porData.set(data, Math.round(f * 100) / 100);
    });
    return [...porData.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([data, fechamento]) => ({ data, fechamento }));
  }
  throw new Error(ultimoErro);
}

export async function processarHistorico(tickerBruto: unknown, inicioBruto: unknown): Promise<{ status: number; body: unknown }> {
  const ticker = String(tickerBruto ?? "").toUpperCase().trim();
  const inicio = String(inicioBruto ?? "").trim();
  if (!/^[A-Z0-9]{4,7}$/.test(ticker) || !/^\d{4}-\d{2}-\d{2}$/.test(inicio)) {
    return { status: 400, body: { error: "Informe ticker (ex: BBAS3) e inicio (AAAA-MM-DD)." } };
  }
  try {
    return { status: 200, body: { ticker, pontos: await buscarHistoricoYahoo(ticker, inicio) } };
  } catch (e) {
    return { status: 502, body: { error: e instanceof Error ? e.message : "falha ao buscar o histórico" } };
  }
}

export default async function handler(req: any, res: any) {
  const { status, body } = await processarHistorico(req.query?.ticker, req.query?.inicio);
  // Fechamento de dias passados não muda: cache de 15 min na borda do Vercel.
  if (status === 200) res.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=3600");
  res.status(status).json(body);
}
