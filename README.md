# mcp-dados-br

[![CI](https://github.com/rafaellc3/mcp-dados-br/actions/workflows/ci.yml/badge.svg)](https://github.com/rafaellc3/mcp-dados-br/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)

Servidor [MCP](https://modelcontextprotocol.io) que dá ao seu assistente de IA (Claude Code, Claude Desktop, Cursor e outros) acesso a dados públicos do Brasil e contas de prazo em dias úteis. Você pede em português e ele consulta a fonte, em vez de responder "de cabeça":

> "A empresa 33.000.167/0001-01 está ativa? Qual a atividade principal?"
>
> "Tenho 15 dias úteis a partir de 16/12 no RS. Quando vence?"
>
> "O domínio minhaempresa.com.br está livre?"

*[English summary below.](#english)*

## Ferramentas

| Ferramenta | Para que serve | Fonte |
|---|---|---|
| `consultar_cnpj` | Razão social, situação, abertura, atividades (CNAE), porte, endereço, Simples/MEI e sócios | Receita Federal |
| `validar_cnpj` | Confere os dígitos e formata, **inclusive o CNPJ alfanumérico** (emitido desde julho de 2026). Funciona sem internet | Manual oficial da Receita/SERPRO |
| `consultar_cep` | Logradouro, bairro, cidade, UF, código IBGE e coordenadas | Correios e bases abertas |
| `feriados` | Feriados nacionais e, com a UF, os estaduais | BrasilAPI |
| `dias_uteis` | Conta dias úteis entre duas datas ou acha a data final de um prazo de N dias úteis | Cálculo local + feriados |
| `dominio_br` | Se um domínio `.br` está livre ou registrado, e quando expira | Registro.br |
| `taxas` | Selic (meta), CDI e IPCA em 12 meses | Banco Central |

Todas são só de leitura e não precisam de chave: as consultas passam pela [BrasilAPI](https://brasilapi.com.br), projeto aberto que reúne fontes públicas.

## Como funciona

```mermaid
sequenceDiagram
    participant Você
    participant IA as Assistente de IA
    participant MCP as mcp-dados-br
    participant API as BrasilAPI

    Você->>IA: "15 dias úteis a partir de 16/12 no RS?"
    IA->>MCP: dias_uteis(inicio=16/12/2026, dias=15, uf=RS)
    MCP->>MCP: valida a data
    MCP->>API: feriados 2026 (RS)
    API-->>MCP: lista de feriados
    MCP->>MCP: conta e vê que o prazo passa para 2027
    MCP->>API: feriados 2027 (RS)
    MCP-->>IA: 08/01/2027, sexta-feira; pulou Natal e Ano-Novo
    IA-->>Você: "Vence na sexta, 08/01/2027."
```

O servidor roda na sua máquina (transporte stdio), aberto pelo próprio assistente. Nada é gravado em disco.

## Instalação

Precisa de Node.js 20 ou mais novo.

```bash
git clone https://github.com/rafaellc3/mcp-dados-br.git
cd mcp-dados-br
npm install
npm run build
```

**Claude Code:**

```bash
claude mcp add dados-br -- node /caminho/para/mcp-dados-br/dist/index.js
```

**Claude Desktop** (`claude_desktop_config.json`), Cursor e outros clientes que usam o mesmo formato:

```json
{
  "mcpServers": {
    "dados-br": {
      "command": "node",
      "args": ["/caminho/para/mcp-dados-br/dist/index.js"]
    }
  }
}
```

Para testar as ferramentas sem assistente, use o MCP Inspector: `npm run inspector`.

## Decisões e cuidados

- **CNPJ alfanumérico.** A partir de julho de 2026 a Receita emite CNPJ com letras nas 12 primeiras posições. A validação segue o [manual oficial](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj): cada caractere vale o código ASCII menos 48, com pesos de 2 a 9 e módulo 11. O teste usa o exemplo do próprio manual (`12.ABC.345/01DE-35`).
- **Validar antes de consultar.** CNPJ, CEP, datas e UF são conferidos no servidor. Entrada errada volta como erro explicado, que o modelo entende e corrige, sem gastar chamada na fonte.
- **Regra de prazo.** O dia de início não conta e o último dia conta, como em prazo processual e SLA. A resposta lista os feriados que caíram em dia de semana, para você conferir.
- **Feriados.** Entram os nacionais e, com a UF, os estaduais; os municipais não, porque a fonte não tem. A fonte trata Carnaval e Corpus Christi como feriado, e a resposta avisa que em muitos lugares são ponto facultativo.
- **Privacidade.** A base aberta da Receita traz CPF parcial e faixa etária dos sócios. O servidor descarta os dois e entrega só nome, qualificação e data de entrada.
- **Fonte instável.** A BrasilAPI é mantida por voluntários. Há tempo limite de 10 s, cache em memória (CNPJ por 1 h, CEP e feriados por 24 h) e mensagem clara quando a fonte cai. `validar_cnpj` não depende dela.
- **Ano de feriados.** Na soma de dias úteis, o servidor só busca os anos que o prazo realmente atravessa.

## Desenvolvimento

```bash
npm test          # testes (vitest), com respostas reais da fonte gravadas em test/respostas
npm run typecheck
npm run build
```

Os testes do servidor sobem cliente e servidor MCP em memória e chamam as ferramentas como um assistente faria. Nas respostas gravadas, os nomes de sócios foram trocados por nomes fictícios.

A especificação está em [`docs/especificacao.md`](docs/especificacao.md).

## English

`mcp-dados-br` is an MCP server that gives AI assistants access to Brazilian public data: company lookup by CNPJ (including the new alphanumeric CNPJ format introduced in July 2026, validated per the official Receita Federal algorithm), postal codes (CEP), national and state holidays, business-day deadline math, `.br` domain availability, and the Selic, CDI and IPCA rates. Built with the MCP TypeScript SDK v2 over stdio. It needs no API keys and keeps no data on disk. Tool names and outputs are in Portuguese, since the data and its users are Brazilian.

## Licença

MIT. Os dados pertencem às respectivas fontes públicas.
