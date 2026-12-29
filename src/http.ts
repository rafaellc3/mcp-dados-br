#!/usr/bin/env node
import { createRequire } from "node:module";

import { criarServidorRemoto, TAMANHO_MINIMO_DA_CHAVE } from "./remoto.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

function numero(nome: string, padrao: number): number {
  const bruto = process.env[nome];
  if (bruto === undefined || bruto === "") return padrao;
  const valor = Number(bruto);
  if (!Number.isInteger(valor) || valor <= 0) {
    console.error(`mcp-dados-br: ${nome} precisa ser um número inteiro positivo.`);
    process.exit(1);
  }
  return valor;
}

const chave = process.env.MCP_DADOS_BR_CHAVE ?? "";
if (chave.trim().length < TAMANHO_MINIMO_DA_CHAVE) {
  console.error(
    `mcp-dados-br: defina MCP_DADOS_BR_CHAVE com pelo menos ${TAMANHO_MINIMO_DA_CHAVE} caracteres. ` +
      "Sem chave o modo remoto não sobe. Para gerar uma: openssl rand -hex 32",
  );
  process.exit(1);
}

const porta = numero("MCP_DADOS_BR_PORTA", 8787);
// Só a própria máquina por padrão: o endereço público fica por conta de um túnel na frente.
const endereco = process.env.MCP_DADOS_BR_ENDERECO || "127.0.0.1";
const hostsPermitidos = (process.env.MCP_DADOS_BR_HOSTS ?? "").split(",").filter((host) => host.trim());

const servidor = criarServidorRemoto({
  chave,
  versao: version,
  limitePorMinuto: numero("MCP_DADOS_BR_LIMITE_POR_MINUTO", 60),
  hostsPermitidos,
  registrar: (linha) => console.error(JSON.stringify(linha)),
});

servidor.listen(porta, endereco, () => {
  console.error(`mcp-dados-br ${version} pronto (http) em http://${endereco}:${porta}/mcp`);
});

for (const sinal of ["SIGINT", "SIGTERM"] as const) {
  process.on(sinal, () => {
    servidor.close(() => process.exit(0));
    servidor.closeAllConnections();
  });
}
