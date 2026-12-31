# Cockpit

Mod para o Claude Code: um painel lateral que mostra o que o Claude está fazendo e uma barra acima do campo de escrever. Em português.

**Painel:** mascote animado, plano em andamento, subagentes (modelo, esforço, progresso e tokens), contexto, limites de uso, contadores e linha do tempo.

**Barra:** pergunta rápida, busca de skills e comandos, prompts prontos, pedido ao "juiz", compactar e abrir o servidor de teste.

## Instalar

```
/plugin install cockpit --marketplace MatMachado26/claude-cockpit
```

Feito e testado no Claude Code 2.1.358 (app para Windows). Mods são um recurso recente e podem mudar entre versões.

## O que o mod faz na sua máquina

- **Lê:** eventos da sessão (ferramentas, subagentes, uso), a lista de comandos, o rascunho do campo (ao levar um texto para ele) e o `.claude/launch.json` do projeto (ao procurar o servidor).
- **Pergunta rápida:** usa o modelo com a conversa atual e **gasta tokens**. Só quando você envia a pergunta.
- **Servidor de teste:** só aceita `localhost`, `127.0.0.1` ou `[::1]`. Testa o endereço com uma requisição `HEAD` e abre o navegador (`rundll32`, `open` ou `xdg-open`), sem passar por shell, e só após um clique.
- **Compactar:** pede confirmação.
- Não envia mensagens sozinho e não manda dados para servidores externos além das chamadas ao modelo feitas pelo próprio Claude Code.

## Créditos

Inspirado no [claude-flightdeck](https://github.com/scasella/claude-flightdeck), de Stephen Casella (licença MIT, incluída em `LICENSE`).

Projeto pessoal, sem vínculo com a Anthropic. "Claude" e o mascote do Claude Code pertencem à Anthropic.
