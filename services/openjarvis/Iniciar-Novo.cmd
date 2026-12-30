@echo off
setlocal
cd /d "%~dp0"
echo Sal de Novo desde la bandeja y abre Ollama antes de continuar.
echo Se preparan los componentes locales de OpenJarvis y OpenUltron para tu usuario.
py -3.12 -I -B "%~dp0launch_desktop.py" %*
if errorlevel 1 pause
