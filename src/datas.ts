/**
 * Contas de calendário em dias úteis.
 *
 * Toda conta é feita em datas puras (AAAA-MM-DD, em UTC), sem hora, para não
 * sofrer com fuso e horário de verão. "Hoje" é sempre a data de Brasília.
 *
 * Regra de contagem, a mesma de prazos processuais e de SLA: o dia de início
 * não conta; conta-se a partir do dia seguinte, e o último dia entra.
 */

export type Feriados = ReadonlyMap<string, string>;

const DIAS_DA_SEMANA = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

const UM_DIA = 86_400_000;

function paraUtc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function paraIso(data: Date): string {
  return data.toISOString().slice(0, 10);
}

/**
 * Aceita AAAA-MM-DD ou DD/MM/AAAA e devolve AAAA-MM-DD.
 * Devolve null para data inexistente (31/02, por exemplo).
 */
export function lerData(entrada: string): string | null {
  const texto = entrada.trim();
  let ano: number, mes: number, dia: number;

  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (m) {
    [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else {
    m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
    if (!m) return null;
    [dia, mes, ano] = [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  const data = new Date(Date.UTC(ano, mes - 1, dia));
  if (data.getUTCFullYear() !== ano || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== dia) {
    return null;
  }
  return paraIso(data);
}

/** Data de hoje no fuso de Brasília. */
export function hojeEmBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}

export function diaDaSemana(iso: string): string {
  return DIAS_DA_SEMANA[paraUtc(iso).getUTCDay()]!;
}

export function somarDias(iso: string, dias: number): string {
  return paraIso(new Date(paraUtc(iso).getTime() + dias * UM_DIA));
}

export function ehFimDeSemana(iso: string): boolean {
  const dia = paraUtc(iso).getUTCDay();
  return dia === 0 || dia === 6;
}

export function ehDiaUtil(iso: string, feriados: Feriados): boolean {
  return !ehFimDeSemana(iso) && !feriados.has(iso);
}

export function anoDe(iso: string): number {
  return Number(iso.slice(0, 4));
}

export interface FeriadoNoPeriodo {
  data: string;
  nome: string;
  dia_da_semana: string;
}

export interface Contagem {
  inicio: string;
  fim: string;
  dias_corridos: number;
  dias_uteis: number;
  feriados_em_dia_de_semana: FeriadoNoPeriodo[];
}

/** Dias úteis entre duas datas: o início não conta, o fim conta. */
export function contarDiasUteis(inicio: string, fim: string, feriados: Feriados): Contagem {
  const corridos = Math.round((paraUtc(fim).getTime() - paraUtc(inicio).getTime()) / UM_DIA);
  if (corridos < 0) {
    throw new RangeError("A data final vem antes da inicial.");
  }

  let uteis = 0;
  const noPeriodo: FeriadoNoPeriodo[] = [];
  for (let i = 1; i <= corridos; i++) {
    const dia = somarDias(inicio, i);
    if (ehFimDeSemana(dia)) continue;
    const feriado = feriados.get(dia);
    if (feriado) {
      noPeriodo.push({ data: dia, nome: feriado, dia_da_semana: diaDaSemana(dia) });
    } else {
      uteis++;
    }
  }

  return { inicio, fim, dias_corridos: corridos, dias_uteis: uteis, feriados_em_dia_de_semana: noPeriodo };
}

export interface Soma {
  inicio: string;
  dias_uteis: number;
  data_final: string;
  dia_da_semana: string;
  dias_corridos: number;
  feriados_em_dia_de_semana: FeriadoNoPeriodo[];
}

/** Avança N dias úteis a partir do dia seguinte ao início. */
export function somarDiasUteis(inicio: string, quantidade: number, feriados: Feriados): Soma {
  let atual = inicio;
  let contados = 0;
  const pulados: FeriadoNoPeriodo[] = [];

  while (contados < quantidade) {
    atual = somarDias(atual, 1);
    if (ehFimDeSemana(atual)) continue;
    const feriado = feriados.get(atual);
    if (feriado) {
      pulados.push({ data: atual, nome: feriado, dia_da_semana: diaDaSemana(atual) });
      continue;
    }
    contados++;
  }

  return {
    inicio,
    dias_uteis: quantidade,
    data_final: atual,
    dia_da_semana: diaDaSemana(atual),
    dias_corridos: Math.round((paraUtc(atual).getTime() - paraUtc(inicio).getTime()) / UM_DIA),
    feriados_em_dia_de_semana: pulados,
  };
}
