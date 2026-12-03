@echo off
chcp 65001 >nul
setlocal
set "SRC=%~dp0"
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.eutha.toolbox"

echo [1/2] 安装到 %DEST%
if not exist "%APPDATA%\Adobe\CEP\extensions" mkdir "%APPDATA%\Adobe\CEP\extensions"
if exist "%DEST%" rmdir /s /q "%DEST%"
mkdir "%DEST%"
xcopy "%SRC%CSXS" "%DEST%\CSXS" /e /i /y >nul
xcopy "%SRC%css"  "%DEST%\css"  /e /i /y >nul
xcopy "%SRC%js"   "%DEST%\js"   /e /i /y >nul
xcopy "%SRC%jsx"  "%DEST%\jsx"  /e /i /y >nul
copy /y "%SRC%index.html"   "%DEST%\index.html" >nul
copy /y "%SRC%version.json" "%DEST%\version.json" >nul

echo [2/2] 打开 CSXS 调试模式（CEP 面板必需）
for %%V in (5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20) do (
  reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
)

echo.
echo 完成。重启 Illustrator 后：窗口 ^> 扩展功能 ^> 插件收纳工具箱
pause
