<#
  NEXFIS - aplicação das proteções de segurança (itens 2 e 3)

  O que este script faz:
    1. Para o serviço NEXFIS e copia o banco de dados para a pasta de backups.
    2. Instala as bibliotecas atualizadas (npm ci).
    3. Restringe as permissões:
         - C:\NEXFIS: só administradores, o sistema, a conta do serviço (leitura)
           e o seu usuário (para editar no VS Code) podem alterar os arquivos.
         - Pasta de dados (banco SQLite e backups): só administradores, o sistema
           e a conta do serviço. Outros usuários do Windows deixam de ler o banco.
    4. Troca a conta do serviço de LocalSystem para a conta virtual
       "NT SERVICE\nexfis.exe", que tem o mínimo de permissões.
    5. Reinicia o serviço e confere se o NEXFIS responde. Se não responder,
       volta o serviço para LocalSystem automaticamente.

  Como usar (PowerShell aberto como ADMINISTRADOR):
    powershell -ExecutionPolicy Bypass -File C:\NEXFIS\seguranca\aplicar-seguranca.ps1 -Simular
    powershell -ExecutionPolicy Bypass -File C:\NEXFIS\seguranca\aplicar-seguranca.ps1

  -Simular apenas mostra o que seria feito, sem alterar nada.
  Para desfazer: reverter-seguranca.ps1 na mesma pasta.
#>
param(
    [switch]$Simular,
    [string]$Raiz = 'C:\NEXFIS',
    [string]$Dados = (Join-Path $env:ProgramData 'NEXFIS\data'),
    [string]$Servico = 'nexfis.exe',
    [int]$Porta = 4100
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # acentos corretos no console
$Conta = "NT SERVICE\$Servico"
$Temp = Join-Path (Split-Path $Dados -Parent) 'temp'
$Sistema = Join-Path $Raiz 'sistema'
$Daemon = Join-Path $Sistema 'daemon'
$ConfigServico = Join-Path $Daemon 'nexfis.xml'

# SIDs fixos: funcionam em Windows em qualquer idioma ("Administradores", "Usuários"...).
$SidAdmins = '*S-1-5-32-544'
$SidSistema = '*S-1-5-18'
$SidUsuarios = '*S-1-5-32-545'
$SidEu = '*' + [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value

function Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }
function Executar([string]$descricao, [scriptblock]$acao) {
    if ($Simular) { Write-Host "   [simulação] $descricao" -ForegroundColor Yellow; return }
    Write-Host "   $descricao"
    & $acao
}
function Icacls([string[]]$argumentos) {
    $saida = & icacls.exe @argumentos 2>&1
    if ($LASTEXITCODE -ne 0) { throw "icacls falhou ($($argumentos -join ' ')): $saida" }
}
function ServicoResponde {
    for ($i = 0; $i -lt 20; $i++) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri "http://localhost:$Porta/api/health"
            if ($r.StatusCode -eq 200) { return $true }
        } catch { }
        Start-Sleep -Seconds 2
    }
    return $false
}

# --- Verificações iniciais -------------------------------------------------
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como administrador (botão direito > Executar como administrador).' }
foreach ($p in @($Sistema, $Daemon, $ConfigServico, (Join-Path $Raiz 'runtime\node.exe'))) {
    if (-not (Test-Path $p)) { throw "Não encontrei $p. Confira o parâmetro -Raiz." }
}
$svc = Get-CimInstance Win32_Service -Filter "Name='$Servico'"
if (-not $svc) { throw "Serviço '$Servico' não encontrado." }
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { throw 'O npm não foi encontrado. Instale o Node.js (nodejs.org) e rode de novo.' }
Write-Host "Serviço: $Servico (conta atual: $($svc.StartName))"
Write-Host "Pasta do sistema: $Raiz"
Write-Host "Pasta de dados: $Dados"
if ($Simular) { Write-Host 'MODO SIMULAÇÃO: nada será alterado.' -ForegroundColor Yellow }

# --- 1. Parar o serviço e copiar o banco ----------------------------------
Passo 'Parando o serviço e copiando o banco de dados'
Executar "Parar o serviço $Servico" { Stop-Service -Name $Servico -Force; (Get-Service $Servico).WaitForStatus('Stopped', '00:01:00') }
$copia = Join-Path $Raiz ('backups\banco-antes-seguranca-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
Executar "Copiar NEXFIS.db para $copia" {
    New-Item -ItemType Directory -Force -Path $copia | Out-Null
    Get-ChildItem -Path $Dados -Filter 'NEXFIS.db*' -File -ErrorAction SilentlyContinue | Copy-Item -Destination $copia
}

$sucesso = $false
try {
    # --- 2. Bibliotecas atualizadas --------------------------------------
    Passo 'Instalando as bibliotecas atualizadas (npm ci)'
    $modulos = Join-Path $Sistema 'node_modules'
    $modulosAnteriores = Join-Path $copia 'node_modules'
    Executar "npm ci em $Sistema (as bibliotecas antigas ficam guardadas em $modulosAnteriores)" {
        Copy-Item -LiteralPath $modulos -Destination $modulosAnteriores -Recurse -Force
        Push-Location $Sistema
        try {
            & $npm.Source ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) {
                Remove-Item -LiteralPath $modulos -Recurse -Force -ErrorAction SilentlyContinue
                Copy-Item -LiteralPath $modulosAnteriores -Destination $modulos -Recurse -Force
                throw 'npm ci falhou (sem internet?). As bibliotecas anteriores foram restauradas.'
            }
        } finally { Pop-Location }
    }

    # --- 3. Permissões das pastas ----------------------------------------
    Passo 'Restringindo permissões'
    Executar "C:\NEXFIS: administradores e sistema (total), seu usuário (alterar), serviço e usuários (leitura)" {
        Icacls @($Raiz, '/inheritance:r', '/grant:r',
            "$SidAdmins`:(OI)(CI)F", "$SidSistema`:(OI)(CI)F", "$SidEu`:(OI)(CI)M",
            "$SidUsuarios`:(OI)(CI)RX", "${Conta}:(OI)(CI)RX")
        Icacls @($Raiz, '/reset', '/T', '/C', '/Q')
        Icacls @($Raiz, '/inheritance:r', '/grant:r',
            "$SidAdmins`:(OI)(CI)F", "$SidSistema`:(OI)(CI)F", "$SidEu`:(OI)(CI)M",
            "$SidUsuarios`:(OI)(CI)RX", "${Conta}:(OI)(CI)RX")
    }
    Executar "Pasta daemon (logs do serviço): serviço pode gravar" {
        Icacls @($Daemon, '/grant', "${Conta}:(OI)(CI)M")
    }
    foreach ($pasta in @($Dados, $Temp)) {
        Executar "$($pasta): somente administradores, sistema e serviço" {
            New-Item -ItemType Directory -Force -Path $pasta | Out-Null
            Icacls @($pasta, '/inheritance:r', '/grant:r',
                "$SidAdmins`:(OI)(CI)F", "$SidSistema`:(OI)(CI)F", "${Conta}:(OI)(CI)M")
            Icacls @($pasta, '/reset', '/T', '/C', '/Q')
            Icacls @($pasta, '/inheritance:r', '/grant:r',
                "$SidAdmins`:(OI)(CI)F", "$SidSistema`:(OI)(CI)F", "${Conta}:(OI)(CI)M")
        }
    }

    # --- 4. Pasta temporária própria e conta do serviço -------------------
    Passo 'Configurando o serviço'
    Executar "Usar $Temp como pasta temporária do serviço" {
        [xml]$xml = Get-Content -LiteralPath $ConfigServico -Raw
        foreach ($nome in @('TEMP', 'TMP')) {
            $item = $xml.service.env | Where-Object { $_.name -eq $nome }
            if (-not $item) {
                $item = $xml.CreateElement('env')
                $item.SetAttribute('name', $nome)
                [void]$xml.service.AppendChild($item)
            }
            $item.SetAttribute('value', $Temp)
        }
        $xml.Save($ConfigServico)
    }
    Executar "Trocar a conta do serviço para $Conta" {
        # Contas virtuais (NT SERVICE\...) não têm senha.
        $saida = & sc.exe config $Servico obj= $Conta 2>&1
        if ($LASTEXITCODE -ne 0) { throw "sc config falhou: $saida" }
    }

    # --- 5. Iniciar e conferir --------------------------------------------
    Passo 'Iniciando o serviço e conferindo'
    if ($Simular) {
        Write-Host "   [simulação] Iniciar o serviço e testar http://localhost:$Porta"
        $sucesso = $true
    } else {
        Start-Service -Name $Servico
        if (-not (ServicoResponde)) { throw 'O NEXFIS não respondeu com a conta restrita.' }
        $sucesso = $true
    }
} catch {
    Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red
} finally {
    if (-not $sucesso -and -not $Simular) {
        Write-Host 'Desfazendo a troca de conta (voltando para LocalSystem)...' -ForegroundColor Yellow
        & sc.exe config $Servico obj= LocalSystem | Out-Null
        Start-Service -Name $Servico -ErrorAction SilentlyContinue
        if (ServicoResponde) { Write-Host 'O NEXFIS voltou a funcionar com a configuração anterior.' -ForegroundColor Yellow }
        else { Write-Host "O NEXFIS não respondeu. A cópia do banco está em $copia." -ForegroundColor Red }
        Write-Host 'Envie a mensagem de erro acima para análise.'
        exit 1
    }
}

$final = Get-CimInstance Win32_Service -Filter "Name='$Servico'"
Write-Host "`nConcluído. Serviço rodando como: $($final.StartName)" -ForegroundColor Green
Write-Host "Cópia do banco antes das mudanças: $copia"
Write-Host 'Recomendado: ative o BitLocker no disco C (Configurações > Privacidade e segurança > Criptografia do dispositivo).'
