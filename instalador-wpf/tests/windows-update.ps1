param([string]$Package = 'dist')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$packagePath = (Resolve-Path $Package).Path
$fixtureData = Join-Path $env:RUNNER_TEMP 'nexfis-data'
$env:XML_VALIDATOR_DATA_DIR = $fixtureData
$base = 'http://127.0.0.1:4100'
$server = Join-Path $packagePath 'sistema/server.js'
$original = [IO.File]::ReadAllText($server)
function Get-Health([string]$build) {
    for ($i = 0; $i -lt 90; $i++) {
        try {
            $result = Invoke-RestMethod "$base/api/health" -TimeoutSec 2
            if ($result.ok -and $result.build -eq $build) { return }
        } catch {}
        Start-Sleep -Seconds 1
    }
    throw "O portal não respondeu com $build."
}
function Invoke-Installer([string]$action, [string]$expected) {
    $process = Start-Process -FilePath (Join-Path $packagePath 'Nexfis-Instalar.exe') -PassThru
    try {
        $window = $null
        for ($i=0; $i -lt 45; $i++) {
            $process.Refresh()
            if ($process.HasExited) { throw 'O instalador encerrou antes da operação.' }
            if ($process.MainWindowHandle -ne 0) {
                $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
                break
            }
            Start-Sleep -Seconds 1
        }
        if (!$window) { throw 'Janela do instalador indisponível no runner.' }
        $name = [Windows.Automation.AutomationElement]::NameProperty
        $condition = [Windows.Automation.PropertyCondition]::new($name,$action)
        for ($i = 0; $i -lt 15; $i++) {
            $button = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
            if ($button -and $button.Current.IsEnabled) { break }
            Start-Sleep -Seconds 1
        }
        if (!$button -or !$button.Current.IsEnabled) { throw "Botão $action indisponível." }
        $title = if ($action -eq 'Atualizar') { 'Pronto para atualizar' } else { 'Pronto para instalar' }
        $heading = [Windows.Automation.PropertyCondition]::new($name,$title)
        if (!$window.FindFirst([Windows.Automation.TreeScope]::Descendants,$heading)) { throw "Título ausente: $title" }
        if (!$expected) {
            $cancel = [Windows.Automation.PropertyCondition]::new($name,'Cancelar')
            $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$cancel).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
            return
        }
        $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        $done = [Windows.Automation.PropertyCondition]::new($name,'Concluir')
        for ($i=0; $i -lt 150; $i++) {
            $button = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$done)
            if ($button) {
                $texts = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)
                if(-not ($texts | Where-Object {$_.Current.Name -like "*$expected*"})) { throw "Resultado esperado ausente: $expected" }
                $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
                return
            }
            Start-Sleep -Seconds 1
        }
        throw 'O instalador não concluiu.'
    } finally {
        if (!$process.WaitForExit(3000)) { Stop-Process -Id $process.Id -Force }
    }
}
function Assert-History {
    $record = Invoke-RestMethod "$base/api/history/301f2f28-a156-4d7a-b916-2c172af5f292"
    if ($record.usuario -ne 'Teste de atualização') { throw 'O histórico de controle foi alterado.' }
}
try {
    if (Test-Path 'C:/NEXFIS') { throw 'O teste requer um runner limpo.' }
    [IO.File]::WriteAllText($server,$original.Replace("const BUILD = '1.0.26'","const BUILD = '1.0.25'"))
    Invoke-Installer 'Instalar' 'Instalação concluída'
    Get-Health '1.0.25'
    $service = Get-Service -Name 'nexfis.exe','nexfisexe.exe','NEXFIS' -ErrorAction SilentlyContinue | Select-Object -First 1
    Stop-Service -Name $service.Name
    $legacy = Join-Path $env:ProgramData 'XML Validator/data'
    $current = Join-Path $env:ProgramData 'NEXFIS/data'
    New-Item -ItemType Directory (Split-Path $legacy) -Force | Out-Null
    Move-Item -LiteralPath $fixtureData -Destination $legacy
    $configFile = Get-ChildItem 'C:/NEXFIS/sistema/daemon' -Filter '*.xml' | Where-Object Name -in @('nexfis.xml','nexfisexe.xml') | Select-Object -First 1
    [xml]$config = Get-Content $configFile.FullName
    ($config.service.env | Where-Object name -eq 'XML_VALIDATOR_DATA_DIR').SetAttribute('value',$legacy)
    $config.Save($configFile.FullName)
    $env:XML_VALIDATOR_DATA_DIR = $legacy
    Start-Service -Name $service.Name
    Get-Health '1.0.25'
    $fixture = @'
const store = require("C:/NEXFIS/sistema/lib/sqlite-store").openStore(process.env.XML_VALIDATOR_DATA_DIR);
store.putValidation({id:"301f2f28-a156-4d7a-b916-2c172af5f292",data:new Date().toISOString(),usuario:"Teste de atualização",resumo:{total:1,ok:1},results:[{status:"VALIDADO",numero:"123",serie:"1",valor:10}]});
store.db.close();
'@
    & node -e $fixture
    if ($LASTEXITCODE) { throw 'Falha ao criar histórico de controle.' }
    Assert-History

    [IO.File]::WriteAllText($server,$original.Replace("const BUILD = '1.0.26'","const BUILD = 'teste-falha'"))
    Invoke-Installer 'Atualizar' 'A versão anterior voltou a funcionar'
    Get-Health '1.0.25'
    Assert-History
    if (!(Test-Path (Join-Path $legacy 'NEXFIS.db'))) { throw 'A reversão deveria restaurar a pasta antiga.' }
    $backup = Get-ChildItem 'C:/NEXFIS/backups' -Filter 'NEXFIS.db' -Recurse | Select-Object -First 1
    if (!$backup) { throw 'Backup de atualização ausente.' }
    & node -e 'const db=new (require("node:sqlite").DatabaseSync)(process.argv[1],{readOnly:true}); if(db.prepare("PRAGMA integrity_check").get().integrity_check!=="ok" || db.prepare("SELECT COUNT(*) AS n FROM validacoes").get().n!==1)process.exit(1);' $backup.FullName
    if ($LASTEXITCODE) { throw 'Backup de atualização inválido.' }

    [IO.File]::WriteAllText($server,$original)
    Invoke-Installer 'Atualizar' 'Instalação concluída'
    Get-Health '1.0.26'
    Assert-History
    if (!(Test-Path (Join-Path $current 'NEXFIS.db')) -or (Test-Path $legacy)) { throw 'O banco não foi migrado para ProgramData/NEXFIS.' }
    $service = Get-Service -Name 'nexfis.exe','nexfisexe.exe','NEXFIS' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$service) { throw 'Serviço NEXFIS não encontrado após a atualização.' }
    Stop-Service -Name $service.Name
    Invoke-Installer 'Atualizar' ''
    & sc.exe delete $service.Name
    if ($LASTEXITCODE) { throw 'Falha ao remover o serviço de teste.' }
    if (!(Test-Path 'C:/NEXFIS/sistema/server.js')) { throw 'Arquivos deveriam permanecer após a remoção do serviço.' }
    Invoke-Installer 'Instalar' 'Instalação concluída'
    Get-Health '1.0.26'
    Assert-History
    Write-Host 'Windows: instalação limpa, atualização, reversão, serviço parado e remoção com arquivos preservados verificados.'
} finally {
    [IO.File]::WriteAllText($server,$original)
    $log = Join-Path $env:ProgramData 'NEXFIS/instalador.log'
    if (Test-Path $log) { Get-Content $log -Tail 80 }
}
