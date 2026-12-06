<#
  NEXFIS no celular - gera o APK para instalar no Android.

  Como usar (PowerShell normal, com internet na primeira vez):
    powershell -ExecutionPolicy Bypass -File C:\Users\vinic\StudioProjects\xml_validator_connect\gerar-apk.ps1

  O APK sai em C:\NEXFIS\dist\NEXFIS-celular.apk e também é publicado no NEXFIS
  (C:\NEXFIS\sistema\app-celular + etapa "atualizar" do Linux): os celulares com o app
  avisam que há versão nova e se atualizam sozinhos pelo Wi-Fi de casa.
  Para só gerar, sem publicar: acrescente -SemPublicar.
#>
param([switch]$SemPublicar)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Projeto = $PSScriptRoot
$Saida = 'C:\NEXFIS\dist'
function Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }

$flutter = (Get-Command flutter.bat -ErrorAction SilentlyContinue).Source
if (-not $flutter) { $flutter = 'C:\src\flutter_windows_3.50.0-stable\flutter\bin\flutter.bat' }
if (-not (Test-Path $flutter)) {
    Write-Host 'ERRO: não encontrei o Flutter. Ajuste o caminho no início deste script.' -ForegroundColor Red
    exit 1
}

Push-Location $Projeto
try {
    Passo 'Baixando as bibliotecas do app (flutter pub get)'
    & $flutter pub get
    if ($LASTEXITCODE -ne 0) { throw 'flutter pub get falhou.' }

    Passo 'Rodando os testes do app'
    & $flutter test
    if ($LASTEXITCODE -ne 0) { throw 'os testes do app falharam.' }

    # Número da versão (versionCode): minutos desde 2026, sempre maior que o anterior.
    $build = [int][math]::Floor(((Get-Date).ToUniversalTime() - [datetime]'2026-01-01').TotalMinutes)
    $nomeVersao = ([regex]::Match((Get-Content (Join-Path $Projeto 'pubspec.yaml') -Raw), '(?m)^version:\s*([0-9.]+)')).Groups[1].Value
    Passo "Compilando o APK $nomeVersao (build $build) - a primeira vez demora alguns minutos"
    & $flutter build apk --release --build-number=$build
    if ($LASTEXITCODE -ne 0) { throw 'a compilação do APK falhou.' }

    $apk = Join-Path $Projeto 'build\app\outputs\flutter-apk\app-release.apk'
    New-Item -ItemType Directory -Force -Path $Saida | Out-Null
    $destino = Join-Path $Saida 'NEXFIS-celular.apk'
    Copy-Item -LiteralPath $apk -Destination $destino -Force
    $hash = (Get-FileHash -LiteralPath $destino -Algorithm SHA256).Hash.ToLower()
    Write-Host ("`nOK: APK gerado: {0} ({1:N1} MB)" -f $destino, ((Get-Item $destino).Length / 1MB)) -ForegroundColor Green
    Write-Host "   SHA-256: $hash"

    if (-not $SemPublicar) {
        Passo 'Publicando no NEXFIS (os celulares vão avisar que há versão nova)'
        $publicar = 'C:\NEXFIS\sistema\app-celular'
        New-Item -ItemType Directory -Force -Path $publicar | Out-Null
        Copy-Item -LiteralPath $destino -Destination (Join-Path $publicar 'NEXFIS-celular.apk') -Force
        $info = [ordered]@{ versao = $nomeVersao; build = $build; sha256 = $hash; gerado = (Get-Date).ToString('o') }
        [IO.File]::WriteAllText((Join-Path $publicar 'versao.json'), ($info | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
        & powershell -ExecutionPolicy Bypass -File 'C:\NEXFIS\linux\instalar-linux.ps1' -Etapa atualizar
        if ($LASTEXITCODE -ne 0) {
            Write-Host 'AVISO: o APK foi gerado, mas a publicação no NEXFIS falhou (veja acima).' -ForegroundColor Yellow
        } else {
            Write-Host 'OK: versão publicada. Abra o app no celular e toque em "Atualizar" no aviso.' -ForegroundColor Green
        }
    }
} catch {
    Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
} finally {
    Pop-Location
}
