import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it } from "vitest";

import { BrasilApi } from "../src/brasilapi.js";
import { criarServidorRemoto, type OpcoesRemoto, type RegistroDePedido } from "../src/remoto.js";

const CHAVE = "chave-de-teste-com-mais-de-32-caracteres-0001";

/** Fonte que nunca deveria ser chamada nestes testes: eles só exercitam a porta de entrada. */
const fonteMuda = (async () => new Response("{}", { status: 500 })) as typeof fetch;

let servidor: Server | undefined;

async function subir(opcoes: Partial<OpcoesRemoto> = {}) {
  servidor = criarServidorRemoto({
    chave: CHAVE,
    versao: "teste",
    api: new BrasilApi({ buscar: fonteMuda }),
    ...opcoes,
  });
  await new Promise<void>((pronto) => servidor!.listen(0, "127.0.0.1", pronto));
  const { port } = servidor.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  if (!servidor) return;
  servidor.closeAllConnections();
  await new Promise<void>((fechado) => servidor!.close(() => fechado()));
  servidor = undefined;
});

const pedidoMcp = (base: string, cabecalhos: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...cabecalhos },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

describe("modo remoto (HTTP)", () => {
  it("não sobe com chave curta ou ausente", () => {
    expect(() => criarServidorRemoto({ chave: "" })).toThrow(/pelo menos 32/);
    expect(() => criarServidorRemoto({ chave: "curta" })).toThrow(/pelo menos 32/);
  });

  it("responde /saude sem chave, só com a versão", async () => {
    const base = await subir();
    const r = await fetch(`${base}/saude`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, versao: "teste" });
  });

  it("recusa caminho desconhecido com 404", async () => {
    const base = await subir();
    expect((await fetch(`${base}/outra-coisa`)).status).toBe(404);
  });

  it("recusa pedido sem chave e com chave errada com 401", async () => {
    const base = await subir();
    const semChave = await pedidoMcp(base);
    expect(semChave.status).toBe(401);
    expect(semChave.headers.get("www-authenticate")).toContain("Bearer");

    const errada = await pedidoMcp(base, { authorization: "Bearer chave-errada-com-mais-de-32-caracteres-0002" });
    expect(errada.status).toBe(401);
    // A resposta não devolve nada do que foi enviado.
    expect(await errada.text()).not.toContain("chave-errada");
  });

  it("com a chave certa, um cliente MCP lista e chama as ferramentas", async () => {
    const base = await subir();
    const cliente = new Client({ name: "teste", version: "0" });
    await cliente.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${CHAVE}` } },
      }),
    );
    try {
      const { tools } = await cliente.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(
        ["consultar_cep", "consultar_cnpj", "dias_uteis", "dominio_br", "feriados", "taxas", "validar_cnpj"],
      );
      const r = await cliente.callTool({ name: "validar_cnpj", arguments: { cnpj: "12.ABC.345/01DE-35" } });
      expect(r.isError).toBeFalsy();
      expect((r.content as { text: string }[])[0]!.text).toContain("12.ABC.345/01DE-35");
    } finally {
      await cliente.close();
    }
  });

  it("aceita a chave também em X-API-Key", async () => {
    const base = await subir();
    const r = await pedidoMcp(base, { "x-api-key": CHAVE });
    expect(r.status).not.toBe(401);
  });

  it("corta quem passa do limite por minuto, inclusive tentativas sem chave", async () => {
    let relogio = 1_000_000;
    const base = await subir({ limitePorMinuto: 3, agora: () => relogio });
    for (let i = 0; i < 3; i += 1) expect((await pedidoMcp(base)).status).toBe(401);

    const cortado = await pedidoMcp(base, { authorization: `Bearer ${CHAVE}` });
    expect(cortado.status).toBe(429);
    expect(Number(cortado.headers.get("retry-after"))).toBeGreaterThan(0);

    relogio += 61_000;
    expect((await pedidoMcp(base, { authorization: `Bearer ${CHAVE}` })).status).not.toBe(429);
  });

  it("recusa Host fora da lista quando ela é informada", async () => {
    const base = await subir({ hostsPermitidos: ["mcp.exemplo.com.br"] });
    const r = await pedidoMcp(base, { authorization: `Bearer ${CHAVE}` });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).not.toBe(401);
  });

  it("registra cada pedido sem chave nem conteúdo", async () => {
    const linhas: RegistroDePedido[] = [];
    const base = await subir({ registrar: (linha) => linhas.push(linha) });
    await pedidoMcp(base, { authorization: `Bearer ${CHAVE}` });
    await pedidoMcp(base);
    await new Promise((r) => setTimeout(r, 20));

    expect(linhas.map((l) => l.status)).toContain(401);
    expect(linhas.every((l) => l.caminho === "/mcp" && l.metodo === "POST")).toBe(true);
    expect(JSON.stringify(linhas)).not.toContain(CHAVE);
    expect(Object.keys(linhas[0]!).sort()).toEqual(["caminho", "hora", "metodo", "ms", "origem", "status"]);
  });
});
