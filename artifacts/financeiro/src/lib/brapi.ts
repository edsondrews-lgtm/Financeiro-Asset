// Cotações em tempo real via brapi.dev. Usado pela Carteira de Investimentos
// e pelo Painel Geral (recalcular o valor de mercado sem precisar montar a
// tela de Carteira).

const BRAPI_TOKEN = "qLEc2hpsiVZxUfoyMPzq4P";

export interface CotacaoBrapi {
  symbol: string;
  regularMarketPrice: number;
  regularMarketChangePercent?: number;
  longName?: string;
  shortName?: string;
}

export async function buscarCotacoesBrapi(tickers: string[]): Promise<Record<string, CotacaoBrapi>> {
  if (tickers.length === 0) return {};
  // Uma requisição por ticker (múltiplos tickers causam 400 na brapi) e uma de
  // cada vez: o plano grátis devolve 429 pra requisições simultâneas, e era
  // isso que fazia a maioria das cotações aparecer como "erro".
  const cotacoes: Record<string, CotacaoBrapi> = {};
  for (const t of tickers) {
    let r = await fetch(`https://brapi.dev/api/quote/${t}?token=${BRAPI_TOKEN}`);
    if (r.status === 429) {
      await new Promise(ok => setTimeout(ok, 600));
      r = await fetch(`https://brapi.dev/api/quote/${t}?token=${BRAPI_TOKEN}`);
    }
    const json: any = await r.json().catch(() => ({}));
    if (json.results) json.results.forEach((c: any) => { cotacoes[c.symbol] = c; });
  }
  return cotacoes;
}
