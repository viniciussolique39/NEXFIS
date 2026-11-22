@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
rem Instalacao obrigatoria em C:\NEXFIS. Nao alterar a pasta de dados existente.
set "DESTINO=C:\NEXFIS"
for %%I in ("%~dp0.") do set "ORIGEM=%%~fI"
if /I not "%ORIGEM%"=="%DESTINO%" (
  net session >nul 2>&1
  if errorlevel 1 (
    echo ERRO: Execute Instalar.bat como administrador.
    pause
    exit /b 1
  )
  if exist "%DESTINO%\sistema\server.js" (
    echo ERRO: Ja existe uma instalacao em %DESTINO%.
    echo Para proteger o banco de dados, nenhuma substituicao automatica sera realizada.
    echo Atualize a instalacao existente somente apos fazer backup.
    pause
    exit /b 1
  )
  echo Copiando o NEXFIS para %DESTINO% ...
  if not exist "%DESTINO%" mkdir "%DESTINO%"
  robocopy "%ORIGEM%" "%DESTINO%" /E /R:2 /W:1 /XD node_modules .git >nul
  if errorlevel 8 (
    echo ERRO: Falha ao copiar os arquivos para %DESTINO%.
    pause
    exit /b 1
  )
  call "%DESTINO%\Instalar.bat"
  exit /b %errorlevel%
)
title NEXFIS - Servico Windows 4100
set "SERVICO=nexfis.exe"
set "SERVICO_ALTERNATIVO=nexfisexe.exe"
set "URL=http://localhost:4100"
if not exist "%~dp0logs" mkdir "%~dp0logs"
set "LOG=%~dp0logs\DIAGNOSTICO_SERVICO_4100.txt"
cd /d "%~dp0sistema"

echo [%date% %time%] Iniciando verificacoes > "%LOG%"
where node >nul 2>&1
if errorlevel 1 goto SEM_NODE
where npm >nul 2>&1
if errorlevel 1 goto SEM_NPM

net session >nul 2>&1
if errorlevel 1 goto SEM_ADMIN

if not exist "node_modules\express" (
  echo Instalando dependencias...
  call npm install --omit=dev >> "%LOG%" 2>&1
  if errorlevel 1 goto ERRO_DEP
)

sc query "%SERVICO%" >nul 2>&1
if errorlevel 1 sc query "%SERVICO_ALTERNATIVO%" >nul 2>&1
if errorlevel 1 (
  echo Registrando o servico %SERVICO%...
  node "windows-service\install.js" >> "%LOG%" 2>&1
  if errorlevel 1 echo O instalador retornou erro. Verificando registro real... >> "%LOG%"
)

set /a TENTATIVAS=0
:AGUARDAR_REGISTRO
sc query "%SERVICO%" >> "%LOG%" 2>&1
if not errorlevel 1 goto REGISTRADO
sc query "%SERVICO_ALTERNATIVO%" >> "%LOG%" 2>&1
if not errorlevel 1 (
  set "SERVICO=%SERVICO_ALTERNATIVO%"
  goto REGISTRADO
)
set /a TENTATIVAS+=1
if !TENTATIVAS! GEQ 45 goto ERRO_REGISTRO
timeout /t 1 /nobreak >nul
goto AGUARDAR_REGISTRO

:REGISTRADO
rem Um servico existente pode manter PORT=3030 na configuracao antiga.
rem Reinstale com desistalar.bat antes de Instalar.bat ao migrar de porta.
sc config "%SERVICO%" DisplayName= "NEXFIS" >> "%LOG%" 2>&1
sc description "%SERVICO%" "NEXFIS - Plataforma de Validacao Fiscal. Portal e processamento local de documentos fiscais (porta 4100)." >> "%LOG%" 2>&1
sc config "%SERVICO%" start= auto >> "%LOG%" 2>&1
sc failure "%SERVICO%" reset= 86400 actions= restart/5000/restart/15000/restart/30000 >> "%LOG%" 2>&1
sc query "%SERVICO%" | findstr /C:"RUNNING" >nul
if errorlevel 1 sc start "%SERVICO%" >> "%LOG%" 2>&1
set /a TENTATIVAS=0
:AGUARDAR_HTTP
powershell -NoProfile -Command "try { $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:4100/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 goto SUCESSO
set /a TENTATIVAS+=1
if !TENTATIVAS! GEQ 30 goto ERRO_HTTP
timeout /t 1 /nobreak >nul
goto AGUARDAR_HTTP

:SUCESSO
echo Servico NEXFIS confirmado em %URL%.
echo [%date% %time%] Servico disponivel em %URL% >> "%LOG%"
start "" "%URL%"
exit /b 0

:SEM_NODE
echo ERRO: Node.js nao encontrado. Instale o Node.js LTS.
goto FALHA
:SEM_NPM
echo ERRO: npm nao encontrado.
goto FALHA
:SEM_ADMIN
echo ERRO: Execute este BAT como administrador para instalar/iniciar o servico.
goto FALHA
:ERRO_DEP
echo ERRO: Falha na instalacao das dependencias. Veja o diagnostico.
goto FALHA
:ERRO_REGISTRO
echo ERRO: Nao foi encontrado o servico NEXFIS no Gerenciador de Servicos.
echo Confira os eventos do Windows e os logs do servico na pasta sistema\daemon.
goto FALHA
:ERRO_HTTP
echo ERRO: Servico registrado, mas o servidor nao respondeu em %URL%.
echo Consulte services.msc e o Visualizador de Eventos do Windows.
goto FALHA
:FALHA
echo [%date% %time%] Falha no procedimento >> "%LOG%"
echo Diagnostico: "%LOG%"
pause
exit /b 1
