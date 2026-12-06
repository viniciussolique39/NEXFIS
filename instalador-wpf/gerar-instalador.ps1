<#
  NEXFIS - gera o instalador único (um .exe) para outras máquinas, por exemplo as do NAF.

  O que este script faz:
    1. Confere o .NET SDK e lê a versão do sistema (BUILD do server.js).
    2. Baixa o Node.js 22 oficial (nodejs.org) e confere o SHA-256 publicado.
    3. Monta o pacote: o código de C:\NEXFIS\sistema (sem testes) + bibliotecas de produção
       (npm ci) + o node.exe.
    4. Compila o instalador e o desinstalador com o pacote embutido no instalador.
    5. Grava em C:\NEXFIS\dist os .exe e um arquivo com o SHA-256 de cada um.

  Como usar (PowerShell normal, sem administrador; precisa de internet):
    powershell -ExecutionPolicy Bypass -File C:\NEXFIS\instalador-wpf\gerar-instalador.ps1

  O instalador gerado instala no modo Windows: serviço "NEXFIS" na porta 4100, conta de
  serviço sem privilégios, pastas protegidas. Ele recusa instalar numa máquina onde outro
  NEXFIS (por exemplo, o do Linux) já responde na porta 4100.
#>
param(
    [string]$Saida = (Join-Path (Split-Path $PSScriptRoot -Parent) 'dist')
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest fica muito lento com a barra de progresso
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Projeto = $PSScriptRoot
$Raiz = Split-Path $Projeto -Parent
$Sistema = Join-Path $Raiz 'sistema'
$Cache = Join-Path $env:LOCALAPPDATA 'NEXFIS\build'
$PacoteZip = Join-Path $Projeto 'pacote\pacote.zip'

function Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }
function Nativo([string]$descricao, [scriptblock]$acao) {
    & $acao
    if ($LASTEXITCODE -ne 0) { throw "$descricao falhou (código $LASTEXITCODE)." }
}

$temporaria = $null
try {
    # --- 1. Pré-requisitos ------------------------------------------------------------
    Passo 'Conferindo o .NET SDK e a versão do NEXFIS'
    $dotnet = Get-Command dotnet.exe -ErrorAction SilentlyContinue
    if (-not $dotnet) { throw 'O .NET SDK não foi encontrado. Instale em https://dotnet.microsoft.com/download e rode de novo.' }
    Write-Host "   .NET SDK $(& $dotnet.Source --version)"
    $servidor = Get-Content -LiteralPath (Join-Path $Sistema 'server.js') -Raw -Encoding UTF8
    $versao = [regex]::Match($servidor, "const BUILD = '([^']+)'").Groups[1].Value
    if (-not $versao) { throw 'Não encontrei a versão (const BUILD) em sistema\server.js.' }
    Write-Host "   NEXFIS $versao"
    New-Item -ItemType Directory -Force -Path $Cache, $Saida, (Split-Path $PacoteZip) | Out-Null

    # --- 2. Node.js oficial com verificação SHA-256 ---------------------------------
    Passo 'Baixando o Node.js 22 oficial (com verificação SHA-256)'
    $base = 'https://nodejs.org/dist/latest-v22.x/'
    $somas = (Invoke-WebRequest -UseBasicParsing -Uri ($base + 'SHASUMS256.txt')).Content
    $linha = ($somas -split "`n") | Where-Object { $_ -match '\snode-v22\.\d+\.\d+-win-x64\.zip\s*$' } | Select-Object -First 1
    if (-not $linha) { throw 'Não encontrei o Node.js 22 para Windows na lista oficial.' }
    $esperado, $arquivo = $linha.Trim() -split '\s+'
    $zipNode = Join-Path $Cache $arquivo
    $confere = { (Test-Path $zipNode) -and ((Get-FileHash -LiteralPath $zipNode -Algorithm SHA256).Hash -eq $esperado.ToUpper()) }
    if (-not (& $confere)) {
        Remove-Item -LiteralPath $zipNode -Force -ErrorAction SilentlyContinue
        Start-BitsTransfer -Source ($base + $arquivo) -Destination $zipNode
        if (-not (& $confere)) { throw "O SHA-256 de $arquivo não confere com o publicado pelo nodejs.org. Arquivo descartado." }
    }
    Write-Host "   $arquivo (SHA-256 conferido)"
    $pastaNode = Join-Path $Cache ($arquivo -replace '\.zip$', '')
    if (-not (Test-Path (Join-Path $pastaNode 'node.exe'))) {
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zipNode, $Cache)
    }
    $node = Join-Path $pastaNode 'node.exe'
    $npm = Join-Path $pastaNode 'node_modules\npm\bin\npm-cli.js'

    # --- 3. Pacote: sistema + bibliotecas + Node.js -----------------------------------
    Passo 'Montando o pacote (código, bibliotecas de produção e Node.js)'
    $temporaria = Join-Path $env:TEMP ('nexfis-pacote-' + [guid]::NewGuid().ToString('N'))
    $destino = Join-Path $temporaria 'sistema'
    New-Item -ItemType Directory -Force -Path $destino, (Join-Path $temporaria 'runtime') | Out-Null
    foreach ($nome in 'server.js', 'package.json', 'package-lock.json', 'LICENSE') {
        Copy-Item -LiteralPath (Join-Path $Sistema $nome) -Destination $destino
    }
    foreach ($nome in 'lib', 'public', 'windows-service') {
        Copy-Item -LiteralPath (Join-Path $Sistema $nome) -Destination $destino -Recurse
    }
    Push-Location $destino
    try {
        Nativo 'npm ci' { & $node $npm ci --omit=dev --ignore-scripts --no-audit --no-fund }
    } finally { Pop-Location }
    Copy-Item -LiteralPath $node -Destination (Join-Path $temporaria 'runtime')
    Copy-Item -LiteralPath (Join-Path $pastaNode 'LICENSE') -Destination (Join-Path $temporaria 'runtime\LICENSE.txt')
    Remove-Item -LiteralPath $PacoteZip -Force -ErrorAction SilentlyContinue
    [System.IO.Compression.ZipFile]::CreateFromDirectory($temporaria, $PacoteZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
    Write-Host ('   Pacote: {0:N0} MB' -f ((Get-Item $PacoteZip).Length / 1MB))

    # --- 4. Compilação --------------------------------------------------------------
    $csproj = Join-Path $Projeto 'Nexfis.Installer.csproj'
    $comum = @('publish', $csproj, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '--nologo',
        '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true',
        '-p:EnableCompressionInSingleFile=true')
    # Compilação do zero a cada vez: instalador e desinstalador saem do mesmo projeto.
    $limpar = { foreach ($p in 'bin', 'obj') { Remove-Item -LiteralPath (Join-Path $Projeto $p) -Recurse -Force -ErrorAction SilentlyContinue } }
    Passo 'Compilando o instalador (a primeira vez baixa os componentes do .NET e demora mais)'
    $pubInstalar = Join-Path $Cache 'publish-instalar'
    & $limpar
    Nativo 'Compilação do instalador' { & $dotnet.Source @comum -o $pubInstalar }
    Passo 'Compilando o desinstalador'
    $pubDesinstalar = Join-Path $Cache 'publish-desinstalar'
    & $limpar
    Nativo 'Compilação do desinstalador' { & $dotnet.Source @comum '-p:NexfisUninstaller=true' -o $pubDesinstalar }

    # --- 5. Saída -------------------------------------------------------------------
    Passo "Gravando em $Saida"
    $instalador = Join-Path $Saida "NEXFIS-Instalador-$versao.exe"
    $desinstalador = Join-Path $Saida "NEXFIS-Desinstalador-$versao.exe"
    Copy-Item -LiteralPath (Join-Path $pubInstalar 'Nexfis-Instalar.exe') -Destination $instalador -Force
    Copy-Item -LiteralPath (Join-Path $pubDesinstalar 'Nexfis-Desinstalar.exe') -Destination $desinstalador -Force
    $somasSaida = foreach ($exe in $instalador, $desinstalador) {
        '{0}  {1}' -f (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLower(), (Split-Path $exe -Leaf)
    }
    Set-Content -LiteralPath (Join-Path $Saida "SHA256-$versao.txt") -Value $somasSaida -Encoding ASCII
    foreach ($exe in $instalador, $desinstalador) {
        Write-Host ('   {0} ({1:N0} MB)' -f (Split-Path $exe -Leaf), ((Get-Item $exe).Length / 1MB))
    }
    Write-Host "`nOK: instalador gerado." -ForegroundColor Green
} catch {
    Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    if ($temporaria) { Remove-Item -LiteralPath $temporaria -Recurse -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $PacoteZip -Force -ErrorAction SilentlyContinue
}
