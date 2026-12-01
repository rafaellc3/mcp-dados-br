/**
 * Cliente da BrasilAPI (https://brasilapi.com.br), projeto aberto que reúne
 * fontes públicas: Receita Federal, Correios e similares, Registro.br e Banco
 * Central. Todo campo usado da resposta passa por aqui, para que uma mudança
 * na fonte quebre um lugar só.
 */

const BASE = "https://brasilapi.com.br/api";
const TEMPO_LIMITE_MS = 10_000;
const UMA_HORA_MS = 3_600_000;

export class ErroDaFonte extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ErroDaFonte";
  }
}

type Buscar = typeof fetch;

interface ItemCache {
  expira: number;
  valor: unknown;
}

export interface OpcoesCliente {
  buscar?: Buscar;
  agora?: () => number;
  versao?: string;
}

export class BrasilApi {
  private readonly buscar: Buscar;
  private readonly agora: () => number;
  private readonly agente: string;
  private readonly cache = new Map<string, ItemCache>();

  constructor(opcoes: OpcoesCliente = {}) {
    this.buscar = opcoes.buscar ?? fetch;
    this.agora = opcoes.agora ?? Date.now;
    this.agente = `mcp-dados-br/${opcoes.versao ?? "dev"}`;
  }

  private async obter<T>(caminho: string, validadeMs: number): Promise<T> {
    const guardado = this.cache.get(caminho);
    if (guardado && guardado.expira > this.agora()) {
      return guardado.valor as T;
    }

    let resposta: Response;
    try {
      resposta = await this.buscar(`${BASE}${caminho}`, {
        headers: { accept: "application/json", "user-agent": this.agente },
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
    } catch (erro) {
      const tempoEsgotado = erro instanceof Error && erro.name === "TimeoutError";
      throw new ErroDaFonte(
        tempoEsgotado
          ? "A BrasilAPI não respondeu em 10 segundos. Tente de novo em instantes."
          : "Não foi possível falar com a BrasilAPI (rede indisponível?). Tente de novo em instantes.",
      );
    }

    if (!resposta.ok) {
      let mensagem = "";
      try {
        const corpo = (await resposta.json()) as { message?: unknown };
        if (typeof corpo.message === "string") mensagem = corpo.message;
      } catch {
        // corpo sem JSON: fica a mensagem padrão
      }
      if (resposta.status >= 500) {
        throw new ErroDaFonte(
          `A BrasilAPI está com problema no momento (${resposta.status}). Tente de novo em instantes.`,
          resposta.status,
        );
      }
      throw new ErroDaFonte(mensagem || `A BrasilAPI recusou a consulta (${resposta.status}).`, resposta.status);
    }

    const valor = (await resposta.json()) as T;
    this.cache.set(caminho, { expira: this.agora() + validadeMs, valor });
    return valor;
  }

  cnpj(cnpj: string) {
    return this.obter<RespostaCnpj>(`/cnpj/v1/${encodeURIComponent(cnpj)}`, UMA_HORA_MS);
  }

  cep(cep: string) {
    return this.obter<RespostaCep>(`/cep/v2/${encodeURIComponent(cep)}`, 24 * UMA_HORA_MS);
  }

  feriados(ano: number, uf?: string) {
    const consulta = uf ? `?uf=${encodeURIComponent(uf)}` : "";
    return this.obter<RespostaFeriado[]>(`/feriados/v1/${ano}${consulta}`, 24 * UMA_HORA_MS);
  }

  dominio(dominio: string) {
    return this.obter<RespostaDominio>(`/registrobr/v1/${encodeURIComponent(dominio)}`, 5 * 60_000);
  }

  taxas() {
    return this.obter<RespostaTaxa[]>(`/taxas/v1`, UMA_HORA_MS);
  }
}

// ---------------------------------------------------------------------------
// Formatos de resposta (só os campos usados)

export interface RespostaCnpj {
  cnpj: string;
  razao_social: string;
  nome_fantasia: string | null;
  descricao_situacao_cadastral: string | null;
  data_situacao_cadastral: string | null;
  descricao_motivo_situacao_cadastral: string | null;
  data_inicio_atividade: string | null;
  natureza_juridica: string | null;
  porte: string | null;
  capital_social: number | null;
  cnae_fiscal: number | null;
  cnae_fiscal_descricao: string | null;
  cnaes_secundarios: { codigo: number; descricao: string }[] | null;
  descricao_identificador_matriz_filial: string | null;
  descricao_tipo_de_logradouro: string | null;
  logradouro: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  municipio: string | null;
  uf: string | null;
  cep: string | null;
  ddd_telefone_1: string | null;
  email: string | null;
  opcao_pelo_simples: boolean | null;
  opcao_pelo_mei: boolean | null;
  qsa: { nome_socio: string; qualificacao_socio: string; data_entrada_sociedade: string | null }[] | null;
}

export interface RespostaCep {
  cep: string;
  state: string;
  city: string;
  neighborhood: string | null;
  street: string | null;
  service: string;
  ibge?: { city?: string; state?: string };
  location?: { coordinates?: { latitude?: string; longitude?: string } };
}

export interface RespostaFeriado {
  date: string;
  name: string;
  type: string;
  state?: string;
}

export interface RespostaDominio {
  status: string;
  fqdn: string;
  hosts?: string[];
  "expires-at"?: string;
  suggestions?: string[];
}

export interface RespostaTaxa {
  nome: string;
  valor: number;
}

// ---------------------------------------------------------------------------
// Resumos entregues ao modelo

function texto(valor: string | null | undefined): string | null {
  const limpo = valor?.trim();
  return limpo ? limpo : null;
}

export function resumirCnpj(d: RespostaCnpj) {
  const logradouro = [texto(d.descricao_tipo_de_logradouro), texto(d.logradouro)].filter(Boolean).join(" ");
  return {
    razao_social: d.razao_social,
    nome_fantasia: texto(d.nome_fantasia),
    situacao: texto(d.descricao_situacao_cadastral),
    situacao_desde: d.data_situacao_cadastral,
    motivo_situacao:
      d.descricao_motivo_situacao_cadastral && d.descricao_motivo_situacao_cadastral !== "SEM MOTIVO"
        ? d.descricao_motivo_situacao_cadastral
        : null,
    abertura: d.data_inicio_atividade,
    matriz_ou_filial: texto(d.descricao_identificador_matriz_filial),
    natureza_juridica: texto(d.natureza_juridica),
    porte: texto(d.porte),
    capital_social: d.capital_social,
    atividade_principal: d.cnae_fiscal
      ? { cnae: String(d.cnae_fiscal), descricao: d.cnae_fiscal_descricao ?? "" }
      : null,
    atividades_secundarias: (d.cnaes_secundarios ?? [])
      .filter((c) => c.codigo)
      .map((c) => ({ cnae: String(c.codigo), descricao: c.descricao })),
    endereco: {
      logradouro: logradouro || null,
      numero: texto(d.numero),
      complemento: texto(d.complemento),
      bairro: texto(d.bairro),
      municipio: texto(d.municipio),
      uf: texto(d.uf),
      cep: texto(d.cep),
    },
    telefone: texto(d.ddd_telefone_1),
    email: texto(d.email),
    simples_nacional: d.opcao_pelo_simples,
    mei: d.opcao_pelo_mei,
    // O CPF parcial e a faixa etária dos sócios ficam de fora de propósito.
    socios: (d.qsa ?? []).map((s) => ({
      nome: s.nome_socio,
      qualificacao: s.qualificacao_socio,
      desde: s.data_entrada_sociedade,
    })),
  };
}

export function resumirCep(d: RespostaCep) {
  const coordenadas = d.location?.coordinates;
  return {
    cep: d.cep,
    logradouro: texto(d.street),
    bairro: texto(d.neighborhood),
    cidade: d.city,
    uf: d.state,
    codigo_ibge: d.ibge?.city ?? null,
    coordenadas:
      coordenadas?.latitude && coordenadas.longitude
        ? { latitude: Number(coordenadas.latitude), longitude: Number(coordenadas.longitude) }
        : null,
  };
}

const SITUACAO_DOMINIO: Record<string, string> = {
  AVAILABLE: "livre",
  AVAILABLE_WITH_TICKET: "livre, mas já há pedido de registro em andamento",
  REGISTERED: "registrado",
  UNAVAILABLE: "indisponível",
  INVALID_QUERY: "consulta inválida",
  RELEASE_WAITING: "aguardando liberação",
  RELEASE_IN_PROGRESS: "em processo de liberação",
  RELEASE_IN_PROGRESS_WITH_TICKETS: "em processo de liberação, com pedidos",
  DOMAIN_PROCESS_RELEASE: "em processo de liberação",
  ERROR: "erro na consulta",
};

export function resumirDominio(d: RespostaDominio) {
  return {
    dominio: d.fqdn,
    situacao: SITUACAO_DOMINIO[d.status] ?? d.status.toLowerCase(),
    disponivel: d.status === "AVAILABLE",
    expira_em: d["expires-at"]?.slice(0, 10) ?? null,
    servidores_dns: d.hosts ?? [],
  };
}
