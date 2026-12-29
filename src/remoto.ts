import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";

import { createMcpHandler, hostHeaderValidationResponse } from "@modelcontextprotocol/server";

import { BrasilApi } from "./brasilapi.js";
import { criarServidor } from "./servidor.js";

/** Tamanho mínimo da chave: abaixo disso ela cabe num ataque de tentativa e erro. */
export const TAMANHO_MINIMO_DA_CHAVE = 32;

const CAMINHO_MCP = "/mcp";
const CAMINHO_SAUDE = "/saude";
const JANELA_MS = 60_000;

export interface OpcoesRemoto {
  /** Chave que o cliente manda em `Authorization: Bearer` ou `X-API-Key`. Obrigatória. */
  chave: string;
  versao?: string;
  api?: BrasilApi;
  hoje?: () => string;
  /** Pedidos por minuto aceitos de cada endereço, contando os recusados. Padrão: 60. */
  limitePorMinuto?: number;
  /** Nomes de host aceitos no cabeçalho Host. Vazio ou ausente: aceita qualquer um. */
  hostsPermitidos?: string[];
  /** Maior corpo de pedido aceito, em bytes. Padrão: 256 KiB. */
  tamanhoMaximoDoCorpo?: number;
  /** Recebe um registro por pedido, sem chave e sem conteúdo. Padrão: não registra. */
  registrar?: (linha: RegistroDePedido) => void;
  /** Relógio, para teste. */
  agora?: () => number;
}

export interface RegistroDePedido {
  hora: string;
  metodo: string;
  caminho: string;
  status: number;
  ms: number;
  origem: string;
}

function resumo(valor: string): Buffer {
  return createHash("sha256").update(valor).digest();
}

/** Compara em tempo constante: o tempo de resposta não revela quantos caracteres bateram. */
function chaveConfere(recebida: string | undefined, esperada: Buffer): boolean {
  if (!recebida) return false;
  return timingSafeEqual(resumo(recebida), esperada);
}

function chaveDoPedido(pedido: IncomingMessage): string | undefined {
  const autorizacao = pedido.headers.authorization;
  if (autorizacao) {
    const [tipo, valor] = autorizacao.split(" ");
    if (tipo?.toLowerCase() === "bearer" && valor) return valor.trim();
  }
  const cabecalho = pedido.headers["x-api-key"];
  return Array.isArray(cabecalho) ? cabecalho[0] : cabecalho;
}

function ehLocal(endereco: string): boolean {
  return endereco === "127.0.0.1" || endereco === "::1" || endereco === "::ffff:127.0.0.1";
}

/**
 * Endereço de quem pediu. Atrás de um túnel (Tailscale Funnel, Cloudflare Tunnel) a conexão
 * chega de 127.0.0.1 e o endereço real vem em X-Forwarded-For; fora disso o cabeçalho é
 * ignorado, porque qualquer um pode forjá-lo.
 */
function origemDe(pedido: IncomingMessage): string {
  const direto = pedido.socket.remoteAddress ?? "desconhecido";
  if (!ehLocal(direto)) return direto;
  const encaminhado = pedido.headers["x-forwarded-for"];
  const primeiro = (Array.isArray(encaminhado) ? encaminhado[0] : encaminhado)?.split(",")[0]?.trim();
  return primeiro || direto;
}

/** Janela fixa de um minuto por origem. Guarda só contadores, limpos quando a janela vence. */
function criarLimite(porMinuto: number, agora: () => number) {
  const janelas = new Map<string, { inicio: number; total: number }>();
  return (origem: string): number => {
    const instante = agora();
    if (janelas.size > 5_000) {
      for (const [chave, janela] of janelas) if (instante - janela.inicio >= JANELA_MS) janelas.delete(chave);
    }
    const janela = janelas.get(origem);
    if (!janela || instante - janela.inicio >= JANELA_MS) {
      janelas.set(origem, { inicio: instante, total: 1 });
      return 0;
    }
    janela.total += 1;
    if (janela.total <= porMinuto) return 0;
    return Math.max(1, Math.ceil((janela.inicio + JANELA_MS - instante) / 1000));
  };
}

function responderJson(resposta: ServerResponse, status: number, corpo: unknown, cabecalhos: Record<string, string> = {}) {
  const texto = JSON.stringify(corpo);
  resposta.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(texto),
    "cache-control": "no-store",
    ...cabecalhos,
  });
  resposta.end(texto);
}

function paraPedidoWeb(pedido: IncomingMessage, cancelamento: AbortSignal): Request {
  const cabecalhos = new Headers();
  for (const [nome, valor] of Object.entries(pedido.headers)) {
    if (valor === undefined) continue;
    if (Array.isArray(valor)) for (const item of valor) cabecalhos.append(nome, item);
    else cabecalhos.set(nome, valor);
  }
  const temCorpo = pedido.method !== "GET" && pedido.method !== "HEAD";
  return new Request(`http://${pedido.headers.host ?? "localhost"}${pedido.url ?? "/"}`, {
    method: pedido.method,
    headers: cabecalhos,
    signal: cancelamento,
    ...(temCorpo ? { body: Readable.toWeb(pedido) as ReadableStream<Uint8Array>, duplex: "half" } : {}),
  } as RequestInit);
}

async function enviarRespostaWeb(origem: Response, resposta: ServerResponse): Promise<void> {
  const cabecalhos: Record<string, string> = {};
  origem.headers.forEach((valor, nome) => {
    cabecalhos[nome] = valor;
  });
  resposta.writeHead(origem.status, cabecalhos);
  if (!origem.body) {
    resposta.end();
    return;
  }
  await new Promise<void>((resolver, rejeitar) => {
    const fluxo = Readable.fromWeb(origem.body as Parameters<typeof Readable.fromWeb>[0]);
    fluxo.on("error", rejeitar);
    resposta.on("close", resolver);
    fluxo.pipe(resposta);
  });
}

/**
 * Servidor HTTP do modo remoto: o mesmo conjunto de ferramentas do modo local, atendido em
 * `/mcp` (Streamable HTTP) e protegido por chave. Não escuta sozinho: chame `.listen()`.
 */
export function criarServidorRemoto(opcoes: OpcoesRemoto): Server {
  const chave = opcoes.chave?.trim() ?? "";
  if (chave.length < TAMANHO_MINIMO_DA_CHAVE) {
    throw new Error(`A chave do modo remoto precisa de pelo menos ${TAMANHO_MINIMO_DA_CHAVE} caracteres.`);
  }
  const chaveEsperada = resumo(chave);
  const versao = opcoes.versao ?? "dev";
  const agora = opcoes.agora ?? Date.now;
  const excedeu = criarLimite(opcoes.limitePorMinuto ?? 60, agora);
  const hosts = (opcoes.hostsPermitidos ?? []).map((host) => host.trim().toLowerCase()).filter(Boolean);
  // Uma fonte só para todos os pedidos: cada pedido cria um servidor MCP novo, e o cache mora na fonte.
  const api = opcoes.api ?? new BrasilApi();
  const mcp = createMcpHandler(
    () => criarServidor({ api, versao, ...(opcoes.hoje ? { hoje: opcoes.hoje } : {}) }),
    { maxRequestBodySize: opcoes.tamanhoMaximoDoCorpo ?? 256 * 1024 },
  );

  async function atender(pedido: IncomingMessage, resposta: ServerResponse): Promise<void> {
    const caminho = (pedido.url ?? "/").split("?")[0] ?? "/";

    if (caminho === CAMINHO_SAUDE && (pedido.method === "GET" || pedido.method === "HEAD")) {
      return responderJson(resposta, 200, { ok: true, versao });
    }
    if (caminho !== CAMINHO_MCP) {
      return responderJson(resposta, 404, { erro: "Caminho não encontrado. O servidor MCP atende em /mcp." });
    }

    const espera = excedeu(origemDe(pedido));
    if (espera > 0) {
      return responderJson(
        resposta,
        429,
        { erro: `Muitos pedidos. Tente de novo em ${espera} s.` },
        { "retry-after": String(espera) },
      );
    }

    if (!chaveConfere(chaveDoPedido(pedido), chaveEsperada)) {
      return responderJson(
        resposta,
        401,
        { erro: "Chave ausente ou inválida. Envie em Authorization: Bearer <chave>." },
        { "www-authenticate": 'Bearer realm="mcp-dados-br"' },
      );
    }

    const cancelamento = new AbortController();
    resposta.on("close", () => {
      if (!resposta.writableEnded) cancelamento.abort();
    });
    const pedidoWeb = paraPedidoWeb(pedido, cancelamento.signal);
    const recusado = hosts.length > 0 ? hostHeaderValidationResponse(pedidoWeb, hosts) : undefined;
    await enviarRespostaWeb(recusado ?? (await mcp.fetch(pedidoWeb)), resposta);
  }

  const servidor = createServer((pedido, resposta) => {
    const inicio = agora();
    resposta.on("finish", () => {
      opcoes.registrar?.({
        hora: new Date(inicio).toISOString(),
        metodo: pedido.method ?? "?",
        caminho: (pedido.url ?? "/").split("?")[0] ?? "/",
        status: resposta.statusCode,
        ms: agora() - inicio,
        origem: origemDe(pedido),
      });
    });
    atender(pedido, resposta).catch((erro: unknown) => {
      console.error("mcp-dados-br: erro ao atender pedido:", erro instanceof Error ? erro.message : erro);
      if (!resposta.headersSent) responderJson(resposta, 500, { erro: "Erro interno." });
      else resposta.destroy();
    });
  });
  servidor.on("close", () => {
    void mcp.close();
  });
  return servidor;
}
