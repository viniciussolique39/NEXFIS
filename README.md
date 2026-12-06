# NEXFIS

**Validação e auditoria de notas fiscais eletrônicas, local e gratuita.**

O NEXFIS confere lotes de XML de NF-e e NFC-e contra o relatório de vendas da empresa (CSV ou PDF) e aponta, nota por nota, o que bate, o que diverge, o que falta e o que precisa ser conferido. Ele roda no próprio computador: as notas não são enviadas para nenhum servidor.

Foi pensado para escritórios de contabilidade, para microempreendedores e para núcleos de apoio contábil e fiscal (NAF) de universidades.

![Nova validação: os XMLs e o relatório de vendas entram, o resultado sai em segundos](documentacao/imagens/validacao.gif)

*Lote fictício: as empresas e as notas das imagens não existem.*

## O que ele faz

- **Conciliação:** pareia cada XML com a linha do relatório pelo número e série e compara os valores em centavos.
- **Resultados:** OK, divergente, faltante (a nota não aparece no relatório), linha do relatório sem XML, cancelada e "conferir".
- **Notas que vão para "conferir":**
  - chave de acesso com dígito verificador errado;
  - chave incompatível com o próprio XML;
  - CNPJ do emitente inválido;
  - nota de homologação;
  - número duplicado;
  - pareamento ambíguo.
- **Eventos fiscais:** reconhece cancelamentos, cartas de correção e inutilizações, e aponta lacunas na numeração.
- **Lotes grandes:** aceita ZIP, RAR e 7z de até 150 MB, cerca de 30 mil NFC-e por lote.
- **Organização por empresa:** guarda os XMLs e relatórios originais, organizados por CNPJ e mês de emissão.
- **Visão geral:** resumo por período (30 dias, 3 ou 12 meses), comparação com o período anterior e, em cada número, a lista das notas por trás dele, com busca e exportação em CSV.
- **Avisos:** sininho no portal e notificação no celular quando uma validação termina; administradores também recebem alertas de segurança.
- **Histórico e relatórios:** guarda as validações, gera relatório em PDF e Excel e registra todas as ações numa trilha de auditoria à prova de alteração.

### Telas

| Visão geral | Notas por trás de cada número |
| --- | --- |
| ![Visão geral com o resumo das conferências](documentacao/imagens/visao-geral.png) | ![Lista das notas para revisar, com busca e CSV](documentacao/imagens/lista-notas.png) |

![Resultado de uma validação, com a conferência financeira](documentacao/imagens/resultado.png)

## Segurança e privacidade

- **Acesso:**
  - login com perfis de administrador, operador e auditor;
  - senhas guardadas só como hash scrypt;
  - bloqueio após tentativas erradas.
- **Arquivos enviados:** cada compactado ou PDF é aberto numa thread isolada, com limite de memória e de tempo. Há proteção contra "zip bomb" e contra ataques de XML.
- **Serviço:**
  - por padrão, atende só o próprio computador (`127.0.0.1`);
  - no Windows, roda numa conta virtual sem privilégios;
  - no Linux, roda isolado pelo systemd.
- **LGPD:**
  - o CPF do comprador é mascarado;
  - as validações são guardadas pelo prazo de guarda de 11 anos e podem ser expurgadas depois;
  - o aviso de privacidade fica em `/privacidade.html`.

Encontrou uma falha de segurança? Veja [SECURITY.md](SECURITY.md).

## Instalação

### Windows (recomendado)

Baixe o `NEXFIS-Instalador-<versão>.exe` na página de [Releases](../../releases) e confira o SHA-256 no arquivo `SHA256-<versão>.txt`. Depois execute o instalador como administrador.

Ele instala o serviço do Windows, aplica as proteções e abre o sistema em <http://localhost:4100>. No primeiro acesso, você cria o administrador.

Não é preciso ter Node.js nem internet na máquina onde o NEXFIS será instalado.

### Linux no Windows (WSL2), para quem quer mais isolamento

Siga as instruções de [`linux/LEIA-ME.txt`](linux/LEIA-ME.txt). Esse modo exige virtualização habilitada e inclui backup diário criptografado (AES-256) para o OneDrive e para um pendrive.

### App do celular (Android), na rede de casa

O app abre o portal no celular pelo Wi-Fi de casa, sem expor o NEXFIS à internet. Ele também:

- lê o QR Code do cupom e mostra a situação da nota, inclusive vários cupons em sequência;
- recebe XMLs e relatórios compartilhados de outros apps, como o WhatsApp;
- avisa quando uma validação termina;
- pode pedir a digital para abrir;
- se atualiza sozinho quando uma versão nova é publicada no NEXFIS.

![App do celular: visão geral, menu de opções e login com teclado numérico](documentacao/imagens/app-celular.png)

O APK fica na página de [Releases](../../releases). Como montar e publicar: [`app-celular/LEIA-ME.md`](app-celular/LEIA-ME.md).

## Desenvolvimento

O sistema requer Node.js 22.13 ou superior.

```bash
cd sistema
npm ci
npm test
npm start         # http://localhost:4100
```

| Pasta | Conteúdo |
| --- | --- |
| `sistema/` | servidor (Express), interface web (`public/`) e testes (`test/`) |
| `instalador-wpf/` | instalador do Windows (.NET 10, WPF) e `gerar-instalador.ps1` |
| `linux/` | serviço systemd, scripts de instalação, atualização e backup no WSL2 |
| `seguranca/` | scripts que aplicam e revertem as proteções numa instalação Windows existente |

O código segue o Prettier configurado em `sistema/.prettierrc.json`.

## Licença

© 2026 Vinícius de Souza Solique.

O NEXFIS é software livre, distribuído sob a **GNU Affero General Public License v3.0** ([LICENSE](LICENSE)). Você pode usar, estudar, modificar e redistribuir o sistema. Se distribuir uma versão modificada, ou se oferecê-la a outras pessoas pela rede, precisa disponibilizar o código-fonte dessa versão sob a mesma licença.

O NEXFIS é fornecido sem garantia. Os resultados da conferência ajudam a análise, mas não substituem a avaliação de um profissional contábil.
