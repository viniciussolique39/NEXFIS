# Como contribuir

Obrigado pelo interesse em melhorar o NEXFIS!

1. **Antes de começar, abra uma issue.** Descreva o problema ou a ideia, para combinarmos a abordagem antes de você escrever o código.
2. **Escreva um teste.** Toda correção ou funcionalidade nova vem acompanhada de um teste em `sistema/test/`. Rode `npm test` dentro de `sistema/`.
3. **Formate o código.** Rode `npx prettier --write` nos arquivos alterados. A configuração do projeto fica em `sistema/.prettierrc.json`.
4. **Não use dados reais.** Nos testes e nos exemplos, use apenas notas fictícias (por exemplo, o CNPJ 11.222.333/0001-81). Nunca envie XMLs, relatórios ou bancos de clientes.
5. **Licença das contribuições.** Ao enviar uma contribuição, você concorda que ela seja distribuída sob a licença AGPL-3.0 do projeto.

Falhas de segurança não devem ser abertas como issue. Siga o [SECURITY.md](SECURITY.md).
