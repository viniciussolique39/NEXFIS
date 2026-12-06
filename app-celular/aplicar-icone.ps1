<#
  NEXFIS no celular - troca o ícone do app (logo do portal) e gera o APK de novo.

  Como usar (PowerShell normal):
    1. Extraia o ZIP (por exemplo em Downloads\NEXFIS-icone-app).
    2. powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\NEXFIS-icone-app\aplicar-icone.ps1"
#>
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$Projeto = 'C:\Users\vinic\StudioProjects\xml_validator_connect'
$Origem  = Join-Path $PSScriptRoot 'res'
$Destino = Join-Path $Projeto 'android\app\src\main\res'

try {
    if (-not (Test-Path $Origem))  { throw "não achei a pasta 'res' ao lado deste script. Extraia o ZIP inteiro antes de rodar." }
    if (-not (Test-Path $Destino)) { throw "não achei o projeto do app em $Projeto." }

    $copia = 'C:\NEXFIS\backups\icone-app-anterior-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Write-Host "`n==> Guardando os ícones atuais em $copia" -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path $copia | Out-Null
    Copy-Item -Path (Join-Path $Destino '*') -Destination $copia -Recurse -Force

    Write-Host '==> Copiando o ícone novo do NEXFIS para o projeto' -ForegroundColor Cyan
    Get-ChildItem -LiteralPath $Origem -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($Origem.Length).TrimStart('\')
        $alvo = Join-Path $Destino $rel
        New-Item -ItemType Directory -Force -Path (Split-Path $alvo) | Out-Null
        Copy-Item -LiteralPath $_.FullName -Destination $alvo -Force
    }

    Write-Host '==> Gerando o APK de novo' -ForegroundColor Cyan
    & powershell -ExecutionPolicy Bypass -File (Join-Path $Projeto 'gerar-apk.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'a geração do APK falhou (veja a mensagem acima).' }
} catch {
    Write-Host "`nERRO: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
