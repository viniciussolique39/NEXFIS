# NEXFIS: ideias em pausa e pendências

Anotado em 5 de dezembro de 2026. Nada disto foi começado.

## 1. Colocar o NEXFIS na internet com HTTPS (em pausa)

Ideia do Vinícius: publicar o sistema com HTTPS. O público-alvo ainda não está definido.

O certificado HTTPS é a parte fácil, e há opções gratuitas. A decisão de verdade é quem vai acessar o sistema. Hoje cada instalação atende um único escritório, e todos os usuários dela veem as mesmas validações. Aberto ao público do jeito que está, um cliente veria as notas do outro, e as notas e os CPFs de terceiros ficariam sob responsabilidade do Vinícius pela LGPD.

Há três caminhos, do mais seguro ao mais trabalhoso:

1. **Demonstração pública (recomendado começar por este).**
   - NEXFIS na internet, com HTTPS, usando só o lote fictício.
   - Os dados são apagados e recarregados todo dia, e ninguém envia notas reais.
   - Serve para mostrar o projeto ao NAF, a escritórios, no GitHub e no portfólio.
   - Ajuda a descobrir o público, porque mostra quem se interessa.
   - Decisões pendentes: onde hospedar (há opções gratuitas e baratas) e se haverá domínio próprio (por exemplo, nexfis.com.br) ou o endereço gratuito do serviço de hospedagem.
2. **Acesso remoto só para o Vinícius ou o escritório.**
   - O NEXFIS continua no PC e é acessado do celular ou de outro computador por um túnel seguro com HTTPS, sem abrir portas no roteador.
   - Só entra quem for autorizado, e os dados continuam na máquina.
3. **Serviço online aberto (SaaS).**
   - Exige separar os dados de cada cliente, cadastro e recuperação de conta, servidor na nuvem, monitoramento e contrato de tratamento de dados (LGPD).
   - É um projeto de semanas. Só compensa quando houver público definido.

## 2. Trocar o SQLite pelo PostgreSQL (não recomendado agora)

Discutido em 5 de dezembro de 2026.

O SQLite não é o ponto fraco do NEXFIS:

- é um arquivo, sem porta de rede, e só o serviço do NEXFIS tem acesso a ele;
- a trilha de auditoria, a guarda de 11 anos, o expurgo, o backup e a restauração dependem dele;
- o instalador do NAF ficaria bem mais pesado com um PostgreSQL em cada máquina.

O PostgreSQL só passa a valer a pena se o NEXFIS virar um servidor central usado por várias pessoas em computadores diferentes, como no caminho 3 acima.

O que aumenta a segurança do banco hoje:

1. **BitLocker no disco C:** (Configurações → Privacidade e segurança → Criptografia do dispositivo). É o passo de maior efeito e menor esforço.
2. **SQLCipher.** O arquivo do banco ficaria criptografado com AES-256. É uma mudança média no código, e a chave do banco precisa ser guardada como a senha do backup.

## 3. Pendências do trabalho feito

- Testar o `NEXFIS-Instalador-1.3.2.exe` num computador com Windows sem NEXFIS.
- GitHub (repositório `viniciussolique39/NEXFIS`): código da 1.3.2 enviado em 6 de dezembro de 2026. Falta, na página do GitHub:
  - tornar o repositório público;
  - ativar o Private vulnerability reporting;
  - criar a Release `v1.3.2` com o APK (e o instalador, quando for gerado de novo);
  - decidir se as branches antigas serão apagadas.
- Proposta NAF/UFMS: **congelada** em 6 de dezembro de 2026, a pedido do Vinícius. Quando for retomada:
  - preencher e-mail e telefone;
  - confirmar o contato e a coordenação atuais do núcleo antes de enviar;
  - gerar o instalador 1.3.2 e testá-lo num computador sem NEXFIS.
- O serviço `nexfis.exe` do Windows foi apagado, então o `-Etapa voltar` não funciona mais. Se quiser um plano B testado, criar um script que leve o backup do Linux para uma instalação nova no Windows.
- Depois de alguns dias estáveis no Linux, apagar a cópia antiga dos dados em `C:\ProgramData\NEXFIS\data`.
- Em pausa: ao trocar o aviso de privacidade, incluir o contato do responsável pelos dados.
- Menores:
  - o `aplicar-seguranca.ps1` mostra "Concluído" mesmo no modo simulação;
  - o `pdfkit` usa duas bibliotecas descontinuadas (`crypto-js` e `jpeg-exif`), sem vulnerabilidade conhecida;
  - o expurgo LGPD não apaga as cópias "antes-da-restauração" que o sistema guarda ao restaurar um backup.
