@echo off
setlocal EnableExtensions EnableDelayedExpansion
set "SERVICO=nexfis.exe"
set "SERVICO_ALTERNATIVO=nexfisexe.exe"
title NEXFIS - Remover servico 4100

echo ==================================================
echo  REMOVER SERVICO - NEXFIS
echo ==================================================
echo.
echo Servico alvo: %SERVICO%
echo Porta associada: 4100
echo Os arquivos do programa e os dados NAO serao excluidos.
echo.

fltmc >nul 2>&1
if errorlevel 1 (
  echo [ERRO] Execute este BAT como administrador.
  pause
  exit /b 1
)

sc.exe query "%SERVICO%" >nul 2>&1
if errorlevel 1 (
  sc.exe query "%SERVICO_ALTERNATIVO%" >nul 2>&1
  if not errorlevel 1 set "SERVICO=%SERVICO_ALTERNATIVO%"
)
sc.exe query "%SERVICO%" >nul 2>&1
if errorlevel 1 (
  echo [INFO] O servico %SERVICO% nao foi encontrado.
  echo Nenhuma alteracao realizada.
  pause
  exit /b 0
)

echo Verifique o servico registrado:
sc.exe qc "%SERVICO%"
echo.
choice /C SN /N /M "Deseja PARAR e EXCLUIR apenas %SERVICO%? [S/N]: "
if errorlevel 2 (
  echo Operacao cancelada.
  exit /b 0
)

echo.
echo [1/3] Solicitando parada...
sc.exe stop "%SERVICO%" >nul 2>&1
set /a TENTATIVAS=0
:ESPERAR
sc.exe query "%SERVICO%" | findstr /C:"STOPPED" >nul 2>&1
if not errorlevel 1 goto EXCLUIR
set /a TENTATIVAS+=1
if !TENTATIVAS! GEQ 20 goto EXCLUIR
timeout /t 1 /nobreak >nul
goto ESPERAR

:EXCLUIR
echo [2/3] Excluindo o registro do servico...
sc.exe delete "%SERVICO%"
if errorlevel 1 (
  echo [ERRO] Falha ao excluir o servico. Feche services.msc e tente novamente.
  pause
  exit /b 1
)

echo [3/3] Verificando...
sc.exe query "%SERVICO%" >nul 2>&1
if errorlevel 1 (
  sc.exe query "%SERVICO_ALTERNATIVO%" >nul 2>&1
  if not errorlevel 1 set "SERVICO=%SERVICO_ALTERNATIVO%"
)
sc.exe query "%SERVICO%" >nul 2>&1
if errorlevel 1 (
  echo [OK] Servico removido do registro do Windows.
) else (
  echo [AVISO] Servico marcado para exclusao. Feche services.msc.
  echo Se continuar listado, reinicie o Windows.
)
echo.
echo Os servicos antigos NEXFISWeb e NEXFISWeb3000 NAO foram alterados.
pause
exit /b 0
