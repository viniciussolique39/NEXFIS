<#
  NEXFIS - backend em Linux isolado (WSL2), usado pelo navegador do Windows.

  Rode uma etapa de cada vez, na ordem, e confira o resultado antes da próxima:

    1. verificar        confere virtualização e WSL                       (normal)
    2. ativar-wsl       instala o WSL2; depois REINICIE o PC               (ADMINISTRADOR)
    3. criar            cria o Linux "NEXFIS" e instala o sistema (4101)   (normal)
    4. importar-teste   copia os dados do Windows para o Linux             (ADMINISTRADOR)
       -> teste em http://localhost:4101 enquanto o Windows segue em 4100
    5. trocar           desliga o serviço do Windows e o Linux assume 4100 (ADMINISTRADOR)

  Backup criptografado (OneDrive todo dia + pendrive/HD quando conectado):
    backup-configurar   cria a senha, as pastas e o agendamento diário    (normal)
                        -Pendrive E:  prepara um pendrive/HD (pasta E:\NEXFIS-backups)
    backup-agora        faz um backup agora
    backup-restaurar    restaura um backup: -Arquivo 'C:\...\NEXFIS-backup-....7z'

  Rede de casa (para o app no celular; sem criptografia, só para redes Wi-Fi de confiança):
    rede-local          libera o NEXFIS na rede de casa, porta 4110        (ADMINISTRADOR)
    rede-local-desligar fecha o acesso pela rede de casa                   (ADMINISTRADOR)

  Outras:
    reparar-linux       reinstala os componentes/scripts do Linux (após atualizações)
    atualizar           leva para o Linux as mudanças feitas em C:\NEXFIS\sistema (normal)
    status              mostra a situação do Linux e do serviço           (normal)
    voltar              volta a usar o serviço do Windows na porta 4100    (ADMINISTRADOR)

  Exemplo:
    powershell -ExecutionPolicy Bypass -File C:\NEXFIS\linux\instalar-linux.ps1 -Etapa verificar
#>
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('verificar', 'ativar-wsl', 'criar', 'importar-teste', 'trocar', 'voltar', 'atualizar', 'status',
        'reparar-linux', 'backup-configurar', 'backup-agora', 'backup-restaurar', 'rede-local', 'rede-local-desligar')]
    [string]$Etapa,
    [string]$Pendrive,
    [string]$Arquivo,
    [string]$Raiz = 'C:\NEXFIS',
    [string]$DadosWindows = (Join-Path $env:ProgramData 'NEXFIS\data'),
    [string]$FusoHorario = 'America/Cuiaba'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # acentos corretos no console
$env:WSL_UTF8 = '1'   # saída do wsl.exe em UTF-8
# O PowerShell 5.1 usa protocolos antigos por padrão; GitHub e Ubuntu exigem TLS 1.2+.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$Distro = 'NEXFIS'
$ServicoWindows = 'nexfis.exe'
$PastaLocal = Join-Path $env:LOCALAPPDATA 'NEXFIS'
$PastaDisco = Join-Path $PastaLocal 'wsl'
$PastaImportar = Join-Path $PastaLocal 'importar'
$PastaLinux = Join-Path $Raiz 'linux'
$Sistema = Join-Path $Raiz 'sistema'
$ImagemUrl = 'https://cloud-images.ubuntu.com/wsl/releases/24.04/current'
$ImagemArquivo = 'ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz'
$Tarefa = 'NEXFIS Linux'
$TarefaBackup = 'NEXFIS Backup'
$ConfigBackup = Join-Path $PastaLocal 'backup.json'
$LogBackup = Join-Path $PastaLocal 'backup.log'
$PortaRede = 4110
$RegraFirewall = 'NEXFIS - rede de casa (app)'

# Rede de casa: o Windows repassa a porta 4110 para o NEXFIS (localhost:4100). O firewall só
# aceita aparelhos da mesma rede local, e só quando a rede do Windows está marcada como privada.
function RedeAtual {
    Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
}
function RedeLocalLinux([string]$valor) {
    Linux @('sh', '-c', "grep -q '^NEXFIS_REDE_LOCAL=' /etc/nexfis/nexfis.env && sed -i 's/^NEXFIS_REDE_LOCAL=.*/NEXFIS_REDE_LOCAL=$valor/' /etc/nexfis/nexfis.env || echo 'NEXFIS_REDE_LOCAL=$valor' >> /etc/nexfis/nexfis.env; systemctl restart nexfis")
}
function DesligarRedeLocal {
    & netsh.exe interface portproxy delete v4tov4 listenport=$PortaRede listenaddress=0.0.0.0 2>$null | Out-Null
    Get-NetFirewallRule -DisplayName $RegraFirewall -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}

# Downloads grandes pelo BITS (o serviço do Windows Update): rápido, com progresso e retomada.
function Baixar([string]$url, [string]$destino) {
    try {
        Start-BitsTransfer -Source $url -Destination $destino -DisplayName 'NEXFIS' -Description $url -ErrorAction Stop
    } catch {
        Write-Host "   BITS indisponível ($($_.Exception.Message)); baixando pelo método alternativo..." -ForegroundColor Yellow
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 600 -Uri $url -OutFile $destino
    }
}
function Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }
function Ok($texto) { Write-Host "OK: $texto" -ForegroundColor Green }
function Falha($texto) { Write-Host "`nERRO: $texto" -ForegroundColor Red; exit 1 }
function EhAdmin {
    ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
}
function ExigirAdmin { if (-not (EhAdmin)) { Falha 'esta etapa precisa do PowerShell aberto como administrador.' } }
function Linux([string[]]$comando) {
    & wsl.exe -d $Distro -u root --exec @comando
    # throw (e não exit) para que a etapa "trocar" consiga desfazer a troca em caso de erro.
    if ($LASTEXITCODE -ne 0) { throw "o comando no Linux falhou: $($comando -join ' ')" }
}
# O WSL moderno fica em Arquivos de Programas\WSL. Sem ele, o wsl.exe do Windows pede
# "pressione uma tecla para instalar" e trava o script; por isso conferimos o arquivo antes.
function WslInstalado { Test-Path (Join-Path $env:ProgramFiles 'WSL\wsl.exe') }
# Confere se o WSL instalado funciona (instalações corrompidas falham já no --version).
function WslFunciona {
    if (-not (WslInstalado)) { return $false }
    $anterior = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & wsl.exe --version *> $null; return ($LASTEXITCODE -eq 0) }
    catch { return $false }
    finally { $ErrorActionPreference = $anterior }
}
function DistroExiste {
    if (-not (WslInstalado)) { return $false }
    [bool]((& wsl.exe --list --quiet 2>$null) -match "^$Distro\s*$")
}
function Responde([int]$porta, [int]$tentativas = 20) {
    for ($i = 0; $i -lt $tentativas; $i++) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://localhost:$porta/api/health"
            if ($r.StatusCode -eq 200) { return $true }
        } catch { }
        Start-Sleep -Seconds 2
    }
    return $false
}
function CopiarDadosDoWindows([bool]$manterParado) {
    # A cópia é feita com o serviço do Windows parado, para o banco ficar consistente.
    if (-not (Test-Path (Join-Path $DadosWindows 'NEXFIS.db'))) { Falha "não encontrei NEXFIS.db em $DadosWindows." }
    $servico = Get-Service -Name $ServicoWindows -ErrorAction SilentlyContinue
    if ($servico -and $servico.Status -eq 'Running') {
        Passo 'Parando o serviço do Windows por alguns segundos para copiar o banco'
        Stop-Service -Name $ServicoWindows -Force
        $servico.WaitForStatus('Stopped', '00:01:00')
    }
    try {
        if (Test-Path $PastaImportar) { Remove-Item -LiteralPath $PastaImportar -Recurse -Force }
        New-Item -ItemType Directory -Path $PastaImportar | Out-Null
        Get-ChildItem -Path $DadosWindows -Filter 'NEXFIS.db*' -File | Copy-Item -Destination $PastaImportar
    } catch {
        # Falhou a cópia: o NEXFIS do Windows volta a funcionar antes de mostrar o erro.
        if ($servico) { Start-Service -Name $ServicoWindows }
        throw
    }
    if ($servico -and -not $manterParado) { Start-Service -Name $ServicoWindows }
}
# Roda o setup a partir de C:\NEXFIS\linux montado só para leitura (o Linux não enxerga o disco C).
function RepararLinux {
    Linux @('/bin/mkdir', '-p', '/mnt/nexfis-linux')
    Linux @('/bin/mount', '-t', 'drvfs', $PastaLinux, '/mnt/nexfis-linux', '-o', 'ro,nosuid,nodev')
    try { Linux @('/bin/bash', '/mnt/nexfis-linux/setup-linux.sh', '/mnt/nexfis-linux', $FusoHorario) }
    finally { & wsl.exe -d $Distro -u root --exec /bin/umount /mnt/nexfis-linux 2>$null | Out-Null }
}
function ComandoLinuxExiste([string]$caminho) {
    & wsl.exe -d $Distro -u root --exec /usr/bin/test -x $caminho
    return ($LASTEXITCODE -eq 0)
}
function DestinosBackup {
    $destinos = @()
    if (Test-Path $ConfigBackup) {
        $config = Get-Content -LiteralPath $ConfigBackup -Raw | ConvertFrom-Json
        if ($config.OneDrive -and (Test-Path $config.OneDrive)) { $destinos += $config.OneDrive }
    }
    # Qualquer pendrive/HD conectado que tenha a pasta NEXFIS-backups na raiz.
    foreach ($unidade in Get-PSDrive -PSProvider FileSystem) {
        if ($unidade.Name -eq 'C') { continue }
        $pasta = "$($unidade.Name):\NEXFIS-backups"
        if (Test-Path $pasta) { $destinos += $pasta }
    }
    return $destinos
}
function RegistrarLogBackup([string]$texto) {
    New-Item -ItemType Directory -Force -Path $PastaLocal | Out-Null
    Add-Content -LiteralPath $LogBackup -Value ("[" + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + "] " + $texto) -Encoding UTF8
}
function ImportarNoLinux {
    try {
        Linux @('/usr/local/sbin/nexfis-importar-dados', $PastaImportar, '--substituir')
    } finally {
        # A cópia temporária contém dados fiscais: não fica no disco.
        if (Test-Path $PastaImportar) { Remove-Item -LiteralPath $PastaImportar -Recurse -Force }
    }
}

try {
switch ($Etapa) {

    'verificar' {
        Passo 'Conferindo o computador'
        $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
        $hyper = (Get-CimInstance Win32_ComputerSystem).HypervisorPresent
        if ($hyper -or $cpu.VirtualizationFirmwareEnabled) { Ok 'virtualização ativada' }
        else { Falha 'a virtualização está desativada na BIOS/UEFI. Ative "Intel Virtualization Technology" (VT-x) e rode de novo.' }
        if (WslFunciona) {
            Ok 'WSL instalado e funcionando'
            if (DistroExiste) { Ok "o Linux $Distro já existe" } else { Write-Host "Próximo passo: -Etapa criar" }
        } elseif (WslInstalado) {
            Write-Host 'O WSL está instalado, mas com defeito. Próximo passo: -Etapa ativar-wsl (como administrador), que repara.' -ForegroundColor Yellow
        } else {
            Write-Host 'WSL ainda não instalado. Próximo passo: -Etapa ativar-wsl (como administrador).' -ForegroundColor Yellow
        }
        foreach ($arquivo in @('setup-linux.sh', 'nexfis.service', 'wsl.conf', 'nexfis-atualizar.sh')) {
            if (-not (Test-Path (Join-Path $PastaLinux $arquivo))) { Falha "arquivo ausente: $PastaLinux\$arquivo" }
        }
        Ok "arquivos de instalação em $PastaLinux"
    }

    'ativar-wsl' {
        ExigirAdmin
        $reiniciar = $false
        Passo 'Ativando os recursos do Windows necessários (Plataforma de Máquina Virtual e Subsistema Linux)'
        foreach ($recurso in @('VirtualMachinePlatform', 'Microsoft-Windows-Subsystem-Linux')) {
            & dism.exe /online /enable-feature /featurename:$recurso /all /norestart /quiet
            if ($LASTEXITCODE -eq 3010) { $reiniciar = $true }
            elseif ($LASTEXITCODE -ne 0) { Falha "não foi possível ativar o recurso $recurso (código $LASTEXITCODE)." }
        }
        Ok 'recursos do Windows ativados'

        Passo 'Instalando/reparando o WSL'
        $anterior = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        & "$env:WINDIR\System32\wsl.exe" --update 2>&1 | Out-Host
        $codigo = $LASTEXITCODE
        $ErrorActionPreference = $anterior
        if ($codigo -ne 0 -or -not (WslFunciona)) {
            # Reparo: instala o pacote oficial mais recente do WSL (publicado pela Microsoft no GitHub),
            # conferindo a assinatura digital da Microsoft antes de executar.
            Passo 'Baixando o instalador oficial do WSL (Microsoft) para reparar'
            $release = Invoke-RestMethod -UseBasicParsing -TimeoutSec 60 -Uri 'https://api.github.com/repos/microsoft/WSL/releases/latest' -Headers @{ 'User-Agent' = 'NEXFIS' }
            $asset = $release.assets | Where-Object { $_.name -match '^wsl\.[\d.]+\.x64\.msi$' } | Select-Object -First 1
            if (-not $asset) { Falha 'não encontrei o instalador do WSL para x64.' }
            New-Item -ItemType Directory -Force -Path $PastaLocal | Out-Null
            $msi = Join-Path $PastaLocal $asset.name
            Baixar $asset.browser_download_url $msi
            $assinatura = Get-AuthenticodeSignature -LiteralPath $msi
            if ($assinatura.Status -ne 'Valid' -or $assinatura.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') {
                Remove-Item -LiteralPath $msi -Force
                Falha 'o instalador baixado não tem assinatura válida da Microsoft. Nada foi instalado.'
            }
            Ok "instalador $($asset.name) com assinatura válida da Microsoft"
            $processo = Start-Process -FilePath msiexec.exe -ArgumentList @('/i', "`"$msi`"", '/qn', '/norestart') -Wait -PassThru
            Remove-Item -LiteralPath $msi -Force
            if ($processo.ExitCode -eq 3010) { $reiniciar = $true }
            elseif ($processo.ExitCode -ne 0) { Falha "o instalador do WSL terminou com o código $($processo.ExitCode)." }
        }
        if (-not $reiniciar -and (WslFunciona)) {
            Ok 'WSL funcionando'
            Write-Host "`nPróximo passo: -Etapa criar (PowerShell normal, sem administrador)" -ForegroundColor Yellow
        } else {
            Write-Host "`nREINICIE o computador e depois rode: -Etapa verificar" -ForegroundColor Yellow
        }
    }

    'criar' {
        if (-not (WslInstalado)) { Falha 'o WSL não está instalado. Rode -Etapa ativar-wsl como administrador e reinicie o PC.' }
        if (DistroExiste) { Falha "o Linux $Distro já existe. Para reinstalar: wsl --unregister $Distro (apaga o Linux, não os dados do Windows)." }
        New-Item -ItemType Directory -Force -Path $PastaLocal, $PastaDisco | Out-Null
        $imagem = Join-Path $PastaLocal $ImagemArquivo
        $somas = Join-Path $PastaLocal 'SHA256SUMS'

        Passo 'Baixando a imagem oficial do Ubuntu 24.04 para WSL (cerca de 340 MB)'
        Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 -Uri "$ImagemUrl/SHA256SUMS" -OutFile $somas
        if (-not (Test-Path $imagem)) { Baixar "$ImagemUrl/$ImagemArquivo" $imagem }
        $esperado = (Select-String -Path $somas -Pattern ([regex]::Escape($ImagemArquivo)) | Select-Object -First 1).Line.Split(' ')[0]
        $obtido = (Get-FileHash -Algorithm SHA256 -LiteralPath $imagem).Hash
        if (-not $esperado -or $obtido -ne $esperado.ToUpper()) {
            Remove-Item -LiteralPath $imagem -Force
            Falha 'a imagem baixada não confere com o SHA-256 oficial do Ubuntu. Rode a etapa de novo.'
        }
        Ok 'imagem conferida (SHA-256)'

        Passo "Criando o Linux $Distro"
        & wsl.exe --import $Distro $PastaDisco $imagem --version 2
        if ($LASTEXITCODE -ne 0) { Falha 'wsl --import falhou.' }
        Remove-Item -LiteralPath $imagem -Force

        Passo 'Instalando os componentes no Linux (alguns minutos)'
        $origem = '/mnt/' + $PastaLinux.Substring(0, 1).ToLower() + ($PastaLinux.Substring(2) -replace '\\', '/')
        Linux @('/bin/bash', "$origem/setup-linux.sh", $origem, $FusoHorario)

        Passo 'Reiniciando o Linux já isolado do Windows'
        & wsl.exe --terminate $Distro

        Passo 'Instalando o NEXFIS no Linux (com os testes automáticos)'
        Linux @('/usr/local/sbin/nexfis-atualizar', $Sistema)

        Passo 'Mantendo o Linux ligado enquanto você estiver conectado no Windows'
        $acao = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" `
            -Argument "--headless $env:WINDIR\System32\wsl.exe -d $Distro -u root --exec /bin/sleep infinity"
        $gatilho = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
        $config = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
        Register-ScheduledTask -TaskName $Tarefa -Action $acao -Trigger $gatilho -Settings $config -Force | Out-Null
        Start-ScheduledTask -TaskName $Tarefa

        Passo 'Conferindo pelo Windows: http://localhost:4101'
        if (Responde 4101) { Ok 'o NEXFIS do Linux responde em http://localhost:4101 (ainda sem os seus dados)' }
        else { Falha 'o Linux não respondeu pelo Windows. Rode -Etapa status e envie o resultado.' }
        Write-Host "`nPróximo passo: -Etapa importar-teste (como administrador)" -ForegroundColor Yellow
    }

    'importar-teste' {
        ExigirAdmin
        if (-not (DistroExiste)) { Falha "o Linux $Distro não existe. Rode -Etapa criar antes." }
        CopiarDadosDoWindows $false
        Passo 'Importando a cópia dos dados no Linux'
        ImportarNoLinux
        if (Responde 4101) { Ok 'teste pronto: abra http://localhost:4101 e entre com o seu usuário do NEXFIS' }
        else { Falha 'o Linux não respondeu após a importação. Rode -Etapa status.' }
        Write-Host 'O NEXFIS do Windows continua normal em http://localhost:4100.'
        Write-Host 'Atenção: o que for feito em 4101 é só teste e será substituído na troca definitiva.' -ForegroundColor Yellow
    }

    'trocar' {
        ExigirAdmin
        if (-not (DistroExiste)) { Falha "o Linux $Distro não existe." }
        CopiarDadosDoWindows $true
        Passo 'Desativando o serviço do Windows (fica instalado, como plano B)'
        Set-Service -Name $ServicoWindows -StartupType Disabled
        try {
            Passo 'Importando os dados finais e passando o Linux para a porta 4100'
            ImportarNoLinux
            Linux @('/usr/local/sbin/nexfis-porta', '4100')
            if (-not (Responde 4100)) { throw 'o Linux não respondeu na porta 4100.' }
        } catch {
            Write-Host "ERRO: $($_.Exception.Message) Voltando para o serviço do Windows..." -ForegroundColor Red
            & wsl.exe -d $Distro -u root --exec /usr/local/sbin/nexfis-porta 4101 | Out-Null
            Set-Service -Name $ServicoWindows -StartupType Automatic
            Start-Service -Name $ServicoWindows
            exit 1
        }
        Ok 'o NEXFIS agora roda no Linux, em http://localhost:4100'
        Write-Host 'Para voltar ao Windows a qualquer momento: -Etapa voltar (como administrador).'
    }

    'voltar' {
        ExigirAdmin
        Passo 'Passando o Linux para a porta de teste e religando o serviço do Windows'
        if (DistroExiste) { & wsl.exe -d $Distro -u root --exec /usr/local/sbin/nexfis-porta 4101 | Out-Null }
        Set-Service -Name $ServicoWindows -StartupType Automatic
        Start-Service -Name $ServicoWindows
        if (Responde 4100) { Ok 'o NEXFIS do Windows voltou em http://localhost:4100' }
        else { Falha 'o serviço do Windows não respondeu.' }
        Write-Host 'Observação: o que foi registrado no Linux depois da troca não volta automaticamente para o Windows.' -ForegroundColor Yellow
    }

    'atualizar' {
        Passo "Levando para o Linux o código de $Sistema"
        Linux @('/usr/local/sbin/nexfis-atualizar', $Sistema)
    }

    'reparar-linux' {
        if (-not (DistroExiste)) { Falha "o Linux $Distro não existe." }
        Passo 'Reinstalando componentes e scripts do Linux (alguns minutos)'
        RepararLinux
        & wsl.exe -d $Distro -u root --exec /bin/systemctl restart nexfis.service
        Ok 'Linux atualizado'
    }

    'backup-configurar' {
        if (-not (DistroExiste)) { Falha "o Linux $Distro não existe." }
        if (-not (ComandoLinuxExiste '/usr/local/sbin/nexfis-backup-externo')) {
            Passo 'Instalando os scripts de backup no Linux'
            RepararLinux
        }

        Passo 'Preparando as pastas de destino'
        if (-not $env:OneDrive -or -not (Test-Path $env:OneDrive)) {
            Falha 'não encontrei a pasta do OneDrive. Abra o OneDrive, entre com a sua conta e rode esta etapa de novo.'
        }
        $pastaOneDrive = Join-Path $env:OneDrive 'NEXFIS-backups'
        New-Item -ItemType Directory -Force -Path $pastaOneDrive | Out-Null
        Ok "OneDrive: $pastaOneDrive"
        New-Item -ItemType Directory -Force -Path $PastaLocal | Out-Null
        @{ OneDrive = $pastaOneDrive } | ConvertTo-Json | Set-Content -LiteralPath $ConfigBackup -Encoding UTF8
        if ($Pendrive) {
            $letra = $Pendrive.TrimEnd(':', '\').ToUpper()
            if ($letra -notmatch '^[A-Z]$' -or $letra -eq 'C' -or -not (Test-Path "${letra}:\")) {
                Falha "unidade $Pendrive não encontrada. Conecte o pendrive/HD e informe a letra, por exemplo -Pendrive E:"
            }
            New-Item -ItemType Directory -Force -Path "${letra}:\NEXFIS-backups" | Out-Null
            Ok "pendrive/HD: ${letra}:\NEXFIS-backups (recebe backup sempre que estiver conectado)"
        } else {
            Write-Host '   Para usar também um pendrive/HD: conecte e rode esta etapa com -Pendrive E: (a letra dele).'
        }

        Passo 'Senha dos backups'
        $saida = & wsl.exe -d $Distro -u root --exec /usr/local/sbin/nexfis-backup-senha
        $codigo = $LASTEXITCODE
        if ($codigo -eq 2) {
            Ok 'a senha já tinha sido criada antes (continua a mesma)'
        } elseif ($codigo -ne 0) {
            Falha 'não foi possível criar a senha dos backups.'
        } else {
            Write-Host ''
            Write-Host '   SENHA DOS BACKUPS (aparece só desta vez):' -ForegroundColor Yellow
            Write-Host ''
            Write-Host "        $saida" -ForegroundColor White -BackgroundColor DarkRed
            Write-Host ''
            Write-Host '   Anote em papel ou no seu gerenciador de senhas, FORA deste computador.'
            Write-Host '   Sem ela, nenhum backup pode ser aberto (nem por você, nem por ninguém).'
            do { $confirmacao = Read-Host '   Digite ANOTEI depois de guardar a senha' } while ($confirmacao -ne 'ANOTEI')
            Clear-Host
        }

        Passo 'Agendando o backup diário (20h; se o PC estiver desligado, roda quando ligar)'
        $script = Join-Path $PastaLinux 'instalar-linux.ps1'
        $acao = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\conhost.exe" `
            -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`" -Etapa backup-agora"
        $gatilho = New-ScheduledTaskTrigger -Daily -At '20:00'
        $config = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        Register-ScheduledTask -TaskName $TarefaBackup -Action $acao -Trigger $gatilho -Settings $config -Force | Out-Null
        Ok 'backup diário agendado'

        Passo 'Fazendo o primeiro backup agora'
        & $script -Etapa backup-agora
    }

    'backup-agora' {
        $destinos = @(DestinosBackup)
        if (-not $destinos.Count) { RegistrarLogBackup 'FALHA: nenhum destino configurado/disponível'; Falha 'nenhum destino de backup disponível. Rode -Etapa backup-configurar.' }
        $anterior = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $saida = & wsl.exe -d $Distro -u root --exec /usr/local/sbin/nexfis-backup-externo @destinos 2>&1
        $codigo = $LASTEXITCODE
        $ErrorActionPreference = $anterior
        $texto = ($saida | ForEach-Object { "$_" }) -join ' | '
        if ($codigo -eq 0) {
            RegistrarLogBackup "OK: $texto"
            $saida | ForEach-Object { Write-Host "   $_" }
            Ok 'backup concluído'
        } else {
            RegistrarLogBackup "FALHA: $texto"
            # Aviso visível mesmo quando roda agendado: backup que falha em silêncio é o pior caso.
            try {
                (New-Object -ComObject WScript.Shell).Popup("O backup do NEXFIS falhou.`n`n$texto`n`nDetalhes: $LogBackup", 0, 'NEXFIS - Backup', 48) | Out-Null
            } catch { }
            Falha "o backup falhou: $texto"
        }
    }

    'backup-restaurar' {
        if (-not $Arquivo -or -not (Test-Path -LiteralPath $Arquivo)) { Falha 'informe o arquivo: -Arquivo ''C:\...\NEXFIS-backup-AAAAMMDD-HHMMSS.7z''' }
        $completo = (Resolve-Path -LiteralPath $Arquivo).Path
        Write-Host "Backup: $completo"
        Write-Host 'O banco atual do NEXFIS será substituído (ele vira uma cópia de segurança dentro do Linux).' -ForegroundColor Yellow
        if ((Read-Host 'Digite RESTAURAR para continuar') -ne 'RESTAURAR') { Falha 'restauração cancelada.' }
        $segura = Read-Host 'Senha do backup (Enter = senha deste computador)' -AsSecureString
        $senha = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura))
        $senha | & wsl.exe -d $Distro -u root --exec /usr/local/sbin/nexfis-restaurar-backup $completo
        $codigo = $LASTEXITCODE
        $senha = $null
        if ($codigo -ne 0) { Falha 'a restauração não foi feita (veja a mensagem acima). O banco atual continua o mesmo.' }
        Ok 'backup restaurado. Entre de novo no NEXFIS (as contas são as do backup).'
    }

    'rede-local' {
        ExigirAdmin
        Passo 'Conferindo a rede'
        if (-not (DistroExiste)) { Falha "o Linux $Distro não existe." }
        if (-not (Responde 4100 3)) { Falha 'o NEXFIS não responde em http://localhost:4100. Rode -Etapa status.' }
        $rede = RedeAtual
        if (-not $rede) { Falha 'o computador não está conectado a nenhuma rede.' }
        $perfil = Get-NetConnectionProfile -InterfaceIndex $rede.InterfaceIndex
        if ($perfil.NetworkCategory -ne 'Private') {
            Falha ("a rede '$($perfil.Name)' está marcada como PÚBLICA. Se é a rede da sua casa ou escritório, abra " +
                "Configurações > Rede e Internet > Wi-Fi (ou Ethernet) > $($perfil.Name) > Tipo de perfil de rede: Privada, e rode de novo.")
        }
        $ip = ($rede.IPv4Address | Select-Object -First 1).IPAddress
        Write-Host "   Rede: $($perfil.Name) (privada) · IP deste computador: $ip"

        Passo 'Ligando a rede de casa no NEXFIS'
        RedeLocalLinux '1'
        Start-Sleep -Seconds 3

        Passo "Liberando a porta $PortaRede só para aparelhos da rede local"
        Set-Service -Name iphlpsvc -StartupType Automatic
        Start-Service -Name iphlpsvc
        DesligarRedeLocal
        & netsh.exe interface portproxy add v4tov4 listenport=$PortaRede listenaddress=0.0.0.0 connectport=4100 connectaddress=127.0.0.1
        if ($LASTEXITCODE -ne 0) { Falha 'não foi possível criar o redirecionamento da porta.' }
        New-NetFirewallRule -DisplayName $RegraFirewall -Description 'App NEXFIS no celular (rede de casa)' -Direction Inbound `
            -Protocol TCP -LocalPort $PortaRede -Profile Private -RemoteAddress LocalSubnet -Action Allow | Out-Null

        Passo 'Testando pelo endereço da rede'
        $endereco = "http://${ip}:$PortaRede"
        $ok = $false
        foreach ($tentativa in 1..10) {
            try {
                $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "$endereco/api/health"
                if ($r.StatusCode -eq 200) { $ok = $true; break }
            } catch { Start-Sleep -Seconds 1 }
        }
        if (-not $ok) { Falha "o NEXFIS não respondeu em $endereco. Rode -Etapa status e me mande a tela." }
        Ok "NEXFIS na rede de casa: $endereco"
        Write-Host "   No app, informe este endereço. Se o roteador mudar o IP do computador, rode esta etapa de novo"
        Write-Host "   para ver o endereço atual (ou reserve o IP do PC nas configurações do roteador)."
        Write-Host "   Para fechar o acesso: -Etapa rede-local-desligar" -ForegroundColor Yellow
    }

    'rede-local-desligar' {
        ExigirAdmin
        Passo 'Fechando o acesso pela rede de casa'
        DesligarRedeLocal
        if (DistroExiste) { RedeLocalLinux '0' }
        Ok 'o NEXFIS voltou a atender só este computador (http://localhost:4100).'
    }

    'status' {
        if (-not (DistroExiste)) { Falha "o Linux $Distro não existe." }
        & wsl.exe -d $Distro -u root --exec /usr/local/sbin/nexfis-status
        foreach ($porta in 4100, 4101) {
            if (Responde $porta 2) { Ok "http://localhost:$porta responde pelo Windows" }
            else { Write-Host "http://localhost:$porta não responde pelo Windows" -ForegroundColor Yellow }
        }
        if (Get-NetFirewallRule -DisplayName $RegraFirewall -ErrorAction SilentlyContinue) {
            $rede = RedeAtual
            $ip = if ($rede) { ($rede.IPv4Address | Select-Object -First 1).IPAddress } else { '?' }
            Write-Host "Rede de casa LIGADA: http://${ip}:$PortaRede (app no celular)" -ForegroundColor Yellow
        } else { Write-Host 'Rede de casa desligada (só este computador).' }
        if (Test-Path $LogBackup) {
            Write-Host "`nÚltimos backups:"
            Get-Content -LiteralPath $LogBackup -Tail 3 | ForEach-Object { Write-Host "   $_" }
        } else { Write-Host "`nBackup externo ainda não configurado (-Etapa backup-configurar)." -ForegroundColor Yellow }
    }
}
} catch {
    Falha $_.Exception.Message
}
