import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

import { BrasilApi, ErroDaFonte, resumirCep, resumirCnpj, resumirDominio } from "./brasilapi.js";
import { validarCnpj } from "./cnpj.js";
import {
  anoDe,
  contarDiasUteis,
  diaDaSemana,
  hojeEmBrasilia,
  lerData,
  somarDiasUteis,
  type Feriados,
} from "./datas.js";

const UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

const ANO_MINIMO = 1900;
const ANO_MAXIMO = 2199;
const AVISO_FERIADOS =
  "Feriados municipais não entram. Carnaval e Corpus Christi vêm da fonte como feriado, mas em muitos órgãos e empresas são ponto facultativo: confira se valem para o seu caso.";
const SO_LEITURA = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const SO_LEITURA_LOCAL = { ...SO_LEITURA, openWorldHint: false };

type Resultado = { content: { type: "text"; text: string }[]; isError?: boolean };

function ok(dados: unknown): Resultado {
  return { content: [{ type: "text", text: JSON.stringify(dados, null, 2) }] };
}

function falha(mensagem: string): Resultado {
  return { content: [{ type: "text", text: mensagem }], isError: true };
}

/** Erro da fonte vira resposta de erro legível; o resto sobe como bug. */
async function protegido(acao: () => Promise<Resultado>): Promise<Resultado> {
  try {
    return await acao();
  } catch (erro) {
    if (erro instanceof ErroDaFonte) return falha(erro.message);
    throw erro;
  }
}

const esquemaUf = z
  .enum(UFS)
  .optional()
  .describe("Sigla do estado (ex.: RS). Com ela entram também os feriados estaduais.");

export interface OpcoesServidor {
  api?: BrasilApi;
  versao?: string;
  hoje?: () => string;
}

export function criarServidor(opcoes: OpcoesServidor = {}): McpServer {
  const versao = opcoes.versao ?? "dev";
  const api = opcoes.api ?? new BrasilApi({ versao });
  const hoje = opcoes.hoje ?? (() => hojeEmBrasilia());
  const servidor = new McpServer({ name: "mcp-dados-br", version: versao });

  async function feriadosDosAnos(primeiro: number, ultimo: number, uf?: string): Promise<Feriados> {
    const mapa = new Map<string, string>();
    for (let ano = primeiro; ano <= ultimo; ano++) {
      for (const f of await api.feriados(ano, uf)) {
        const existente = mapa.get(f.date);
        mapa.set(f.date, existente ? `${existente} / ${f.name}` : f.name);
      }
    }
    return mapa;
  }

  servidor.registerTool(
    "consultar_cnpj",
    {
      title: "Consultar CNPJ",
      description:
        "Busca na base pública da Receita Federal os dados de uma empresa pelo CNPJ: razão social, nome fantasia, situação cadastral, data de abertura, atividades (CNAE), porte, natureza jurídica, endereço, Simples/MEI e quadro de sócios (nome e qualificação). Aceita CNPJ com ou sem pontuação, inclusive o alfanumérico.",
      inputSchema: z.object({
        cnpj: z.string().describe("CNPJ com ou sem pontuação, ex.: 33.000.167/0001-01 ou 12ABC34501DE35"),
      }),
      annotations: SO_LEITURA,
    },
    async ({ cnpj }) =>
      protegido(async () => {
        const validacao = validarCnpj(cnpj);
        if (!validacao.valido) return falha(`CNPJ inválido: ${validacao.motivo}`);
        try {
          const dados = await api.cnpj(validacao.cnpj);
          return ok({
            cnpj: validacao.formatado,
            ...resumirCnpj(dados),
            fonte: "Receita Federal, via BrasilAPI",
            consultado_em: hoje(),
          });
        } catch (erro) {
          if (erro instanceof ErroDaFonte && erro.status === 404) {
            return falha(
              `O CNPJ ${validacao.formatado} é válido, mas não foi encontrado na base pública. Pode ser uma inscrição muito recente, ainda fora da base aberta da Receita.`,
            );
          }
          throw erro;
        }
      }),
  );

  servidor.registerTool(
    "validar_cnpj",
    {
      title: "Validar CNPJ",
      description:
        "Confere os dígitos verificadores de um CNPJ, numérico ou alfanumérico (formato emitido a partir de julho de 2026), e devolve o número formatado. Não acessa a internet. Use antes de gravar um CNPJ ou quando só precisa saber se ele é válido.",
      inputSchema: z.object({
        cnpj: z.string().describe("CNPJ com ou sem pontuação"),
      }),
      annotations: SO_LEITURA_LOCAL,
    },
    async ({ cnpj }) => ok(validarCnpj(cnpj)),
  );

  servidor.registerTool(
    "consultar_cep",
    {
      title: "Consultar CEP",
      description:
        "Devolve logradouro, bairro, cidade, UF, código IBGE do município e, quando houver, latitude e longitude de um CEP.",
      inputSchema: z.object({
        cep: z.string().describe("CEP com ou sem hífen, ex.: 90010-000"),
      }),
      annotations: SO_LEITURA,
    },
    async ({ cep }) =>
      protegido(async () => {
        const limpo = cep.replace(/\D/g, "");
        if (limpo.length !== 8) return falha(`O CEP precisa ter 8 números; veio com ${limpo.length}.`);
        try {
          return ok({ ...resumirCep(await api.cep(limpo)), fonte: "BrasilAPI" });
        } catch (erro) {
          if (erro instanceof ErroDaFonte && erro.status === 404) {
            return falha(`O CEP ${limpo.slice(0, 5)}-${limpo.slice(5)} não foi encontrado em nenhuma das bases consultadas.`);
          }
          throw erro;
        }
      }),
  );

  servidor.registerTool(
    "feriados",
    {
      title: "Feriados do ano",
      description:
        "Lista os feriados nacionais de um ano e, se informada a UF, também os estaduais. Feriados municipais não estão incluídos.",
      inputSchema: z.object({
        ano: z
          .number()
          .int()
          .min(ANO_MINIMO)
          .max(ANO_MAXIMO)
          .optional()
          .describe("Ano com 4 dígitos. Se omitido, o ano corrente."),
        uf: esquemaUf,
      }),
      annotations: SO_LEITURA,
    },
    async ({ ano, uf }) =>
      protegido(async () => {
        const alvo = ano ?? anoDe(hoje());
        const lista = await api.feriados(alvo, uf);
        return ok({
          ano: alvo,
          uf: uf ?? null,
          feriados: lista.map((f) => ({
            data: f.date,
            dia_da_semana: diaDaSemana(f.date),
            nome: f.name,
            tipo: f.type === "state" ? "estadual" : "nacional",
          })),
          aviso: AVISO_FERIADOS,
        });
      }),
  );

  servidor.registerTool(
    "dias_uteis",
    {
      title: "Dias úteis",
      description:
        "Faz contas de prazo em dias úteis, descontando sábados, domingos e feriados nacionais (e estaduais, com a UF). Dois usos: (1) informe `fim` para contar quantos dias úteis há entre `inicio` e `fim`; (2) informe `dias` para saber em que data cai o prazo de N dias úteis a partir de `inicio`. Regra de prazo: o dia de início não conta, o último dia conta. Feriados municipais não são considerados.",
      inputSchema: z.object({
        inicio: z
          .string()
          .optional()
          .describe("Data inicial em AAAA-MM-DD ou DD/MM/AAAA. Se omitida, hoje (horário de Brasília)."),
        fim: z.string().optional().describe("Data final, para contar os dias úteis do período."),
        dias: z
          .number()
          .int()
          .min(1)
          .max(2000)
          .optional()
          .describe("Quantidade de dias úteis a somar a partir do início."),
        uf: esquemaUf,
      }),
      annotations: SO_LEITURA,
    },
    async ({ inicio, fim, dias, uf }) =>
      protegido(async () => {
        if ((fim === undefined) === (dias === undefined)) {
          return falha("Informe `fim` (para contar dias úteis) ou `dias` (para achar a data final), um dos dois.");
        }

        const dataInicio = inicio === undefined ? hoje() : lerData(inicio);
        if (!dataInicio) return falha(`Data inicial inválida: "${inicio}". Use AAAA-MM-DD ou DD/MM/AAAA.`);

        const aviso = uf
          ? `Considera feriados nacionais e estaduais. ${AVISO_FERIADOS}`
          : `Considera só feriados nacionais; informe a UF para incluir os estaduais. ${AVISO_FERIADOS}`;

        if (fim !== undefined) {
          const dataFim = lerData(fim);
          if (!dataFim) return falha(`Data final inválida: "${fim}". Use AAAA-MM-DD ou DD/MM/AAAA.`);
          if (dataFim < dataInicio) return falha("A data final vem antes da inicial.");
          if (anoDe(dataInicio) < ANO_MINIMO || anoDe(dataFim) > ANO_MAXIMO) {
            return falha(`Só há feriados de ${ANO_MINIMO} a ${ANO_MAXIMO}.`);
          }
          const feriados = await feriadosDosAnos(anoDe(dataInicio), anoDe(dataFim), uf);
          return ok({ ...contarDiasUteis(dataInicio, dataFim, feriados), uf: uf ?? null, aviso });
        }

        const quantidade = dias!;
        const primeiroAno = anoDe(dataInicio);
        if (primeiroAno < ANO_MINIMO || primeiroAno > ANO_MAXIMO) {
          return falha(`Só há feriados de ${ANO_MINIMO} a ${ANO_MAXIMO}.`);
        }
        // Busca só os anos que o prazo atravessa: calcula, e se a data final
        // cair num ano ainda sem feriados carregados, carrega e refaz.
        let ultimoAno = primeiroAno;
        for (;;) {
          const feriados = await feriadosDosAnos(primeiroAno, ultimoAno, uf);
          const soma = somarDiasUteis(dataInicio, quantidade, feriados);
          const anoFinal = anoDe(soma.data_final);
          if (anoFinal <= ultimoAno) return ok({ ...soma, uf: uf ?? null, aviso });
          if (anoFinal > ANO_MAXIMO) return falha(`O prazo passa de ${ANO_MAXIMO}, além dos feriados disponíveis.`);
          ultimoAno = anoFinal;
        }
      }),
  );

  servidor.registerTool(
    "dominio_br",
    {
      title: "Domínio .br",
      description:
        "Consulta no Registro.br se um domínio .br está livre, registrado ou em liberação, e quando expira. Sem extensão, consulta .com.br.",
      inputSchema: z.object({
        dominio: z.string().describe("Domínio, ex.: minhaempresa.com.br ou minhaempresa"),
      }),
      annotations: SO_LEITURA,
    },
    async ({ dominio }) =>
      protegido(async () => {
        let alvo = dominio.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
        if (!alvo.includes(".")) alvo = `${alvo}.com.br`;
        if (!/^[a-z0-9à-ÿ-]+(\.[a-z0-9-]+)*\.br$/.test(alvo)) {
          return falha(`"${dominio}" não é um domínio .br válido. Exemplo: minhaempresa.com.br`);
        }
        return ok({ ...resumirDominio(await api.dominio(alvo)), fonte: "Registro.br, via BrasilAPI" });
      }),
  );

  servidor.registerTool(
    "taxas",
    {
      title: "Selic, CDI e IPCA",
      description:
        "Valores atuais da Selic (meta, % ao ano), do CDI (% ao ano) e do IPCA (acumulado em 12 meses, %), do Banco Central.",
      annotations: SO_LEITURA,
    },
    async () =>
      protegido(async () => {
        const lista = await api.taxas();
        const valor = (nome: string) => lista.find((t) => t.nome.toUpperCase() === nome)?.valor ?? null;
        return ok({
          selic_meta_ao_ano: valor("SELIC"),
          cdi_ao_ano: valor("CDI"),
          ipca_12_meses: valor("IPCA"),
          fonte: "Banco Central, via BrasilAPI",
          consultado_em: hoje(),
        });
      }),
  );

  return servidor;
}
