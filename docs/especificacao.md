# Especificação — mcp-dados-br

Servidor MCP que dá a qualquer assistente compatível (Claude Code, Claude Desktop, Cursor e outros) ferramentas para consultar dados públicos do Brasil e fazer contas de prazo em dias úteis, sem copiar e colar entre abas.

## Problema

No dia a dia de quem vende, atende ou cuida de prazos, as mesmas consultas se repetem:

- conferir uma empresa pelo CNPJ antes de uma reunião ou proposta (situação, atividade, porte, sócios);
- completar um endereço pelo CEP;
- saber se um domínio `.br` está livre;
- contar prazo e SLA em dias úteis, descontando feriados nacionais e do estado;
- olhar Selic, CDI e IPCA para uma conta rápida.

O assistente de IA não tem esses dados atualizados e erra conta de dias úteis. Com o MCP, ele consulta a fonte e faz a conta no código, não "de cabeça".

## Quem usa

Quem já trabalha com um assistente de IA que aceita MCP. Instala uma vez e passa a pedir em linguagem natural: "essa empresa está ativa?", "qual o prazo de 10 dias úteis a partir de hoje no RS?".

## Ferramentas

| Ferramenta | O que faz | Fonte |
|---|---|---|
| `consultar_cnpj` | Resumo da empresa: razão social, fantasia, situação, abertura, atividade principal e secundárias, porte, natureza jurídica, endereço, Simples/MEI e sócios (nome e qualificação, sem CPF) | BrasilAPI (Receita Federal) |
| `validar_cnpj` | Confere os dígitos verificadores e formata, inclusive o CNPJ alfanumérico (a partir de julho de 2026), sem acessar a internet | Manual do SERPRO/Receita |
| `consultar_cep` | Logradouro, bairro, cidade, UF, código IBGE e coordenadas quando houver | BrasilAPI |
| `feriados` | Feriados nacionais do ano e, com a UF, os estaduais | BrasilAPI |
| `dias_uteis` | Conta dias úteis entre duas datas ou soma N dias úteis a uma data, descontando fins de semana e feriados nacionais e do estado | cálculo local + `feriados` |
| `dominio_br` | Se o domínio `.br` está livre, registrado ou em liberação, e quando expira | BrasilAPI (Registro.br) |
| `taxas` | Selic, CDI e IPCA atuais | BrasilAPI (Banco Central) |

Todas são só de leitura (`readOnlyHint`).

## Decisões

- **TypeScript com o SDK v2 do MCP** (`@modelcontextprotocol/server`), a linha estável que implementa a especificação de 2026-07-28.
- **Transporte stdio:** roda na máquina de quem usa; não precisa de servidor nem de conta.
- **Sem chave de API:** só fontes públicas e gratuitas.
- **Validação antes da rede:** CNPJ, CEP, datas e UF são conferidos localmente; entrada errada volta como erro que o modelo entende e corrige, sem gastar chamada.
- **Cache em memória:** feriados por ano e UF; CNPJ e CEP por 1 hora. Evita repetir chamada na mesma conversa.
- **Tempo limite de 10 s por chamada** e mensagens de erro em português com a próxima ação.
- **Privacidade:** o CPF parcial dos sócios que a fonte devolve não sai do servidor. Nada é gravado em disco.

## Fora do escopo

- Feriados municipais (a fonte não cobre; o resultado avisa).
- Consulta de CPF ou de qualquer dado de pessoa física.
- Escrita em qualquer sistema.

## Critério de pronto

1. As 7 ferramentas respondem pelo MCP Inspector e dentro do Claude Code.
2. Testes automáticos cobrem validação do CNPJ (com o exemplo oficial `12.ABC.345/01DE-35`), dias úteis em semana de feriado e os erros da fonte.
3. README com instalação, exemplos de pedido e limites.
4. Integração contínua rodando os testes a cada push.

## Riscos

- **A BrasilAPI é mantida por voluntários, sem garantia de disponibilidade.** Erro de fonte volta claro ("tente de novo em instantes") e as ferramentas locais (`validar_cnpj`, `dias_uteis` com feriados em cache) seguem funcionando.
- **Mudança no formato da resposta da fonte.** Os campos usados ficam num só lugar (`src/brasilapi.ts`) e os testes usam respostas reais gravadas.
