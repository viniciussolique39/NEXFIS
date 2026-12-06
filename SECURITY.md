# Política de segurança

O NEXFIS lida com documentos fiscais e com dados pessoais de compradores. Levamos falhas de segurança a sério.

## Como relatar uma falha

**Não abra uma issue pública.** Use a opção **"Report a vulnerability"** na aba **Security** deste repositório, que é o canal privado do GitHub.

Inclua no relato:

- a versão do NEXFIS, que aparece em Configurações ou em `/api/health`;
- o modo de instalação: Windows ou Linux/WSL2;
- os passos para reproduzir a falha e o impacto que você identificou.

Você recebe uma resposta em até 7 dias. Depois que a correção for publicada, a falha é divulgada e você recebe o crédito, se quiser.

## Versões que recebem correções

Somente a versão mais recente publicada em Releases.

## Escopo

Estão no escopo:

- o servidor (`sistema/`);
- a interface web;
- o instalador do Windows;
- os scripts de `linux/` e `seguranca/`.

Também contam falhas nas bibliotecas de terceiros que afetem o NEXFIS. Problemas que dependem de acesso de administrador à máquina, ou de desligar as proteções padrão, ficam fora do escopo.
