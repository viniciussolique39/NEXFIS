<#
  NEXFIS - desfaz as proteções aplicadas por aplicar-seguranca.ps1

  Volta o serviço para LocalSystem e devolve às pastas as permissões herdadas
  do Windows. Não mexe no banco de dados nem no código.

  Uso (PowerShell como ADMINISTRADOR):
    powershell -ExecutionPolicy Bypass -File C:\NEXFIS\seguranca\reverter-seguranca.ps1
#>
param(
    [string]$Raiz = 'C:\NEXFIS',
    [string]$Dados = (Join-Path $env:ProgramData 'NEXFIS\data'),
    [string]$Servico = 'nexfis.exe'
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # acentos corretos no console
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como administrador.' }

Write-Host 'Parando o serviço...'
Stop-Service -Name $Servico -Force
(Get-Service $Servico).WaitForStatus('Stopped', '00:01:00')

Write-Host 'Voltando o serviço para LocalSystem...'
& sc.exe config $Servico obj= LocalSystem | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'sc config falhou.' }

foreach ($pasta in @($Raiz, $Dados)) {
    if (Test-Path $pasta) {
        Write-Host "Restaurando permissões herdadas em $pasta..."
        & icacls.exe $pasta /reset /T /C /Q | Out-Null
    }
}

Start-Service -Name $Servico
Write-Host 'Pronto. O NEXFIS voltou à configuração anterior.' -ForegroundColor Green
