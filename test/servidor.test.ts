import { readFileSync } from "node:fs";

import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BrasilApi } from "../src/brasilapi.js";
import { criarServidor } from "../src/servidor.js";

const resposta = (arquivo: string) =>
  readFileSync(new URL(`./respostas/${arquivo}`, import.meta.url), "utf8");

/** Fonte falsa: devolve respostas reais gravadas e anota cada chamada. */
function fonteFalsa() {
  const chamadas: string[] = [];
  const rotas: Record<string, { status: number; corpo: string }> = {
    "/cnpj/v1/33000167000101": { status: 200, corpo: resposta("cnpj.json") },
    "/cnpj/v1/12ABC34501DE35": {
      status: 404,
      corpo: JSON.stringify({ message: "CNPJ 12.ABC.345/01DE-35 não encontrado.", type: "not_found" }),
    },
    "/cep/v2/90010000": { status: 200, corpo: resposta("cep.json") },
    "/feriados/v1/2026?uf=RS": { status: 200, corpo: resposta("feriados-2026-rs.json") },
    "/feriados/v1/2027?uf=RS": { status: 200, corpo: resposta("feriados-2027-rs.json") },
    "/registrobr/v1/google.com.br": { status: 200, corpo: resposta("dominio-registrado.json") },
    "/registrobr/v1/xq7-mcp-dados-teste-livre.com.br": { status: 200, corpo: resposta("dominio-livre.json") },
    "/taxas/v1": { status: 200, corpo: resposta("taxas.json") },
    "/cep/v2/99999999": { status: 502, corpo: "Bad Gateway" },
  };
  const buscar = (async (url: string | URL | Request) => {
    const caminho = String(url).replace("https://brasilapi.com.br/api", "");
    chamadas.push(caminho);
    const rota = rotas[caminho];
    if (!rota) return new Response(JSON.stringify({ message: "rota sem resposta gravada" }), { status: 404 });
    return new Response(rota.corpo, { status: rota.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { buscar, chamadas };
}

let cliente: Client;
let fonte: ReturnType<typeof fonteFalsa>;

beforeEach(async () => {
  fonte = fonteFalsa();
  const servidor = criarServidor({
    api: new BrasilApi({ buscar: fonte.buscar }),
    versao: "teste",
    hoje: () => "2026-12-01",
  });
  const [ladoCliente, ladoServidor] = InMemoryTransport.createLinkedPair();
  await servidor.connect(ladoServidor);
  cliente = new Client({ name: "teste", version: "0" });
  await cliente.connect(ladoCliente);
});

afterEach(async () => {
  await cliente.close();
});

async function chamar(name: string, args: Record<string, unknown> = {}) {
  const r = await cliente.callTool({ name, arguments: args });
  const texto = (r.content as { type: string; text: string }[])[0]!.text;
  return { erro: Boolean(r.isError), texto, dados: r.isError ? null : JSON.parse(texto) };
}

describe("servidor MCP", () => {
  it("publica as 7 ferramentas, todas só de leitura", async () => {
    const { tools } = await cliente.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["consultar_cep", "consultar_cnpj", "dias_uteis", "dominio_br", "feriados", "taxas", "validar_cnpj"],
    );
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("consultar_cnpj resume a empresa e não expõe CPF nem faixa etária dos sócios", async () => {
    const r = await chamar("consultar_cnpj", { cnpj: "33.000.167/0001-01" });
    expect(r.erro).toBe(false);
    expect(r.dados).toMatchObject({
      cnpj: "33.000.167/0001-01",
      razao_social: "PETROLEO BRASILEIRO S A PETROBRAS",
      situacao: "ATIVA",
      atividade_principal: { cnae: "600001" },
      endereco: { municipio: "RIO DE JANEIRO", uf: "RJ" },
    });
    expect(r.dados.socios[0]).toEqual({ nome: "MARIA EXEMPLO DA SILVA", qualificacao: "Diretor", desde: "2025-07-29" });
    expect(r.texto).not.toContain("***");
    expect(r.texto).not.toContain("faixa_etaria");
  });

  it("consultar_cnpj recusa CNPJ inválido sem chamar a fonte", async () => {
    const r = await chamar("consultar_cnpj", { cnpj: "33.000.167/0001-02" });
    expect(r.erro).toBe(true);
    expect(r.texto).toContain("Dígitos verificadores não conferem");
    expect(fonte.chamadas).toEqual([]);
  });

  it("consultar_cnpj explica quando o CNPJ é válido mas não está na base", async () => {
    const r = await chamar("consultar_cnpj", { cnpj: "12.ABC.345/01DE-35" });
    expect(r.erro).toBe(true);
    expect(r.texto).toContain("é válido, mas não foi encontrado");
  });

  it("consultar_cep usa cache na segunda chamada", async () => {
    const primeira = await chamar("consultar_cep", { cep: "90010-000" });
    await chamar("consultar_cep", { cep: "90010000" });
    expect(primeira.dados).toMatchObject({ cidade: "Porto Alegre", uf: "RS", codigo_ibge: "4314902" });
    expect(fonte.chamadas.filter((c) => c.startsWith("/cep"))).toHaveLength(1);
  });

  it("consultar_cep traduz falha da fonte em mensagem legível", async () => {
    const r = await chamar("consultar_cep", { cep: "99999-999" });
    expect(r.erro).toBe(true);
    expect(r.texto).toContain("Tente de novo em instantes");
  });

  it("feriados com UF inclui o estadual", async () => {
    const r = await chamar("feriados", { ano: 2026, uf: "RS" });
    const farroupilha = r.dados.feriados.find((f: { data: string }) => f.data === "2026-09-20");
    expect(farroupilha).toEqual({
      data: "2026-09-20",
      dia_da_semana: "domingo",
      nome: "Revolução Farroupilha",
      tipo: "estadual",
    });
  });

  it("dias_uteis soma prazo atravessando o ano e carrega os dois anos de feriados", async () => {
    const r = await chamar("dias_uteis", { inicio: "23/12/2026", dias: 10, uf: "RS" });
    expect(r.dados.data_final).toBe("2027-01-08");
    expect(fonte.chamadas).toContain("/feriados/v1/2027?uf=RS");
  });

  it("dias_uteis conta o período e usa hoje quando o início falta", async () => {
    const r = await chamar("dias_uteis", { fim: "2026-12-31", uf: "RS" });
    expect(r.dados).toMatchObject({ inicio: "2026-12-01", fim: "2026-12-31", dias_uteis: 21 });
  });

  it("dias_uteis exige fim ou dias, não os dois", async () => {
    expect((await chamar("dias_uteis", { uf: "RS" })).erro).toBe(true);
    expect((await chamar("dias_uteis", { fim: "2026-12-31", dias: 3, uf: "RS" })).erro).toBe(true);
  });

  it("dominio_br completa .com.br e diz se está livre", async () => {
    const livre = await chamar("dominio_br", { dominio: "xq7-mcp-dados-teste-livre" });
    expect(livre.dados).toMatchObject({ situacao: "livre", disponivel: true });
    const ocupado = await chamar("dominio_br", { dominio: "https://www.google.com.br/" });
    expect(ocupado.dados).toMatchObject({ dominio: "google.com.br", disponivel: false, situacao: "registrado" });
  });

  it("taxas devolve Selic, CDI e IPCA com nomes claros", async () => {
    const r = await chamar("taxas");
    expect(Object.keys(r.dados)).toEqual(["selic_meta_ao_ano", "cdi_ao_ano", "ipca_12_meses", "fonte", "consultado_em"]);
    expect(typeof r.dados.selic_meta_ao_ano).toBe("number");
  });
});
