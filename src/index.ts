#!/usr/bin/env node
import { createRequire } from "node:module";

import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { criarServidor } from "./servidor.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

serveStdio(() => criarServidor({ versao: version }));

// stdout é o canal do protocolo; aviso de vida vai para stderr.
console.error(`mcp-dados-br ${version} pronto (stdio).`);
