// Dias úteis bancários (o CDI só rende neles): exclui fim de semana e os
// feriados nacionais do calendário da ANBIMA.

import { dataLocalISO } from './consorcioSaldo';

function domingoDePascoa(ano: number): Date {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(ano, mes - 1, dia, 12);
}

const feriadosPorAno = new Map<number, Set<string>>();

function feriados(ano: number): Set<string> {
  const salvo = feriadosPorAno.get(ano);
  if (salvo) return salvo;
  const pascoa = domingoDePascoa(ano);
  // Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi
  const moveis = [-48, -47, -2, 60].map(n => {
    const d = new Date(pascoa);
    d.setDate(d.getDate() + n);
    return dataLocalISO(d);
  });
  const fixos = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'];
  const lista = new Set([...moveis, ...fixos.map(f => `${ano}-${f}`)]);
  feriadosPorAno.set(ano, lista);
  return lista;
}

// Conta os dias úteis de `inicio` (incluso) até `fim` (excluso), 'YYYY-MM-DD'.
export function contarDiasUteis(inicio: string, fim: string): number {
  let total = 0;
  const d = new Date(inicio + 'T12:00:00');
  for (let dia = dataLocalISO(d); dia < fim; dia = dataLocalISO(d)) {
    const semana = d.getDay();
    if (semana !== 0 && semana !== 6 && !feriados(d.getFullYear()).has(dia)) total++;
    d.setDate(d.getDate() + 1);
  }
  return total;
}
