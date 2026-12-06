# NEXFIS no celular (Android)

App Flutter que abre o portal do NEXFIS pela rede de casa (Wi-Fi), sem expor o sistema à internet.

## O que o app faz

- **Portal:** as mesmas telas do computador, com o login de cada pessoa.
- **Ler cupom:** lê o QR Code da NFC-e ou o código de barras do DANFE e mostra a situação da nota.
- **Conferir vários cupons:** a câmera fica aberta e cada cupom lido entra numa lista colorida (bateu, valor diferente, fora do relatório, não encontrado).
- **Compartilhar → NEXFIS:** XMLs, ZIPs e relatórios (PDF/CSV) recebidos no WhatsApp ou no e-mail vão direto para a Nova validação.
- **Notificações:** aviso quando uma validação termina. O celular consulta o NEXFIS a cada 15 minutos, mais ou menos, com um token próprio que pode ser desconectado em Configurações › Celulares conectados.
- **Digital ao abrir** (opcional), **atalhos no ícone** e **atualização automática** pelo Wi-Fi de casa.

## Como montar e publicar

1. No computador do NEXFIS, ligue a rede de casa: `instalar-linux.ps1 -Etapa rede-local` (PowerShell como administrador).
2. Copie estes arquivos sobre um projeto criado com `flutter create` (o pacote Android é `br.com.solique.xml_validator_connect`). O restante é o modelo padrão.
3. Rode `gerar-apk.ps1`. Ele:
   - roda os testes;
   - compila o APK com um número de versão sempre maior;
   - publica o APK no NEXFIS, e os celulares avisam que há versão nova.

   Para só compilar, sem publicar: `gerar-apk.ps1 -SemPublicar`.
4. Na primeira vez, instale o APK manualmente (passe o arquivo para o celular). Das próximas vezes, o app se atualiza sozinho.

O APK é assinado com a chave de depuração do computador que o gerou. Por isso, as atualizações precisam vir sempre do mesmo computador.
