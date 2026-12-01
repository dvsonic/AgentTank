@echo off
chcp 65001 >nul
title AgentTank - LLM Tank Battle Arena

where pwsh >nul 2>nul
if %ERRORLEVEL% EQU 0 (
    pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
)

if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [提示] 服务异常退出，按任意键关闭窗口...
    pause >nul
)
