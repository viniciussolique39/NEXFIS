# NEXFIS Updater — Atualizações pelo GitHub

O Updater consulta a **última Release publicada** de `viniciussolique39/NEXFIS`, procura um asset `.nexpkg` e compara a tag `vX.Y.Z` com a versão de `sistema/package.json`.

## Primeira publicação (necessária antes de aparecer atualização)

1. Gere **fora do repositório** um par Ed25519 (chave pública e chave privada). Nunca publique a chave privada.
2. Instale a chave pública PEM em `C:\NEXFIS\updater\chave-publica.pem` nos computadores clientes.
3. Prepare uma pasta de arquivos modificados, preservando o prefixo `sistema/`; **não inclua** banco, dados, logs, credenciais ou `node_modules`.
4. No ambiente de publicação, configure a variável `NEXFIS_SIGNING_KEY_PEM` com a chave privada Ed25519. Execute `node updater/criar-pacote.js 1.0.16 1.0.17 ./arquivos ./NEXFIS-v1.0.17.nexpkg`.
5. Publique uma Release no GitHub com a tag `v1.0.17` e anexe `NEXFIS-v1.0.17.nexpkg`. A Release deve estar publicada, não como draft/prerelease.
6. No aplicativo, clique **Buscar atualizações**, **Baixar atualização**, depois **Aplicar atualização**.

## Segurança

- A atualização é recusada se não houver chave pública, se a assinatura Ed25519 ou o hash SHA-256 falhar, ou se a versão de origem não corresponder à instalada.
- O serviço Windows é interrompido antes do backup dos arquivos alterados. A recuperação restaura os arquivos modificados em caso de falha.
- O banco de dados e o histórico fiscal não fazem parte do pacote.
- O Updater não atualiza a si mesmo; publique um novo EXE quando necessário.
- Testes automatizados usam `NEXFIS_TEST_MODE=1` **somente em ambiente isolado**; não habilite essa variável em produção.

## Limitações de homologação

O workflow compila o EXE no Windows e executa testes do núcleo em sandbox. A instalação e o serviço reais no Windows ainda exigem testes controlados antes do uso em produção. A Release e a chave pública de produção não são criadas automaticamente, pois precisam de custódia segura da chave privada.
