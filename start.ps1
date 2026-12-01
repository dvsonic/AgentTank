param(
    [switch]$NoBrowser,
    [switch]$ForceRestart
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

Write-Host ""
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host "   AGENT TANK // 大模型坦克大战竞技场 启动器 (PWSH)   " -ForegroundColor Cyan
Write-Host "======================================================" -ForegroundColor Cyan
Write-Host ""

# 1. 检查 Node.js 版本 (需 Node.js >= 22.6 支持原生 TypeScript 运行)
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[错误] 未检测到 Node.js，请先安装 Node.js 22.6 或更高版本！" -ForegroundColor Red
    exit 1
}

$nodeVerRaw = (& node -v).Trim().TrimStart('v')
$nodeMajor = [int]($nodeVerRaw.Split('.')[0])
if ($nodeMajor -lt 22) {
    Write-Host "[错误] 当前 Node.js 版本为 v$nodeVerRaw，本项目后端使用原生 TS 解析，需要 Node.js >= 22.6！" -ForegroundColor Red
    exit 1
}
Write-Host "[1/4] Node.js 环境就绪: v$nodeVerRaw" -ForegroundColor Green

# 2. 检查依赖安装
if (-not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
    Write-Host "[2/4] 未检测到 node_modules，正在执行 npm install..." -ForegroundColor Yellow
    & npm install
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[错误] npm install 失败！" -ForegroundColor Red
        exit 1
    }
} else {
    Write-Host "[2/4] 项目依赖已就绪 (node_modules)" -ForegroundColor Green
}

# 3. 检查端口 3001 / 5173 占用情况
function Stop-PortProcess([int[]]$Ports) {
    $conns = Get-NetTCPConnection -LocalPort $Ports -State Listen -ErrorAction SilentlyContinue
    if ($conns) {
        $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($procId in $pids) {
            if ($procId -gt 0) {
                $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
                $pName = if ($proc) { $proc.ProcessName } else { "Unknown" }
                Write-Host "      发现端口占用进程: $pName (PID: $procId)，正在清理..." -ForegroundColor Yellow
                & taskkill /PID $procId /T /F 2>$null | Out-Null
            }
        }
        Start-Sleep -Milliseconds 600
    }
}

$existingConns = Get-NetTCPConnection -LocalPort 3001, 5173 -State Listen -ErrorAction SilentlyContinue
if ($existingConns) {
    if ($ForceRestart) {
        Write-Host "[3/4] 正在清理已有服务进程..." -ForegroundColor Yellow
        Stop-PortProcess -Ports @(3001, 5173)
    } else {
        Write-Host "[3/4] 检测到端口 3001/5173 已有残留进程，正在自动重启清理..." -ForegroundColor Yellow
        Stop-PortProcess -Ports @(3001, 5173)
    }
} else {
    Write-Host "[3/4] 端口检查通过 (Frontend: 5173, Backend: 3001)" -ForegroundColor Green
}

# 4. 异步探测服务就绪并自动打开浏览器
if (-not $NoBrowser) {
    $null = Start-ThreadJob -ScriptBlock {
        $url = "http://localhost:5173/"
        for ($i = 0; $i -lt 30; $i++) {
            Start-Sleep -Milliseconds 500
            try {
                $resp = Invoke-WebRequest -Uri "http://localhost:5173/api/health" -TimeoutSec 1 -UseBasicParsing -ErrorAction Stop
                if ($resp.StatusCode -eq 200) {
                    Start-Process $url
                    break
                }
            } catch {
                # 继续等待服务启动
            }
        }
    } -ErrorAction SilentlyContinue
}

Write-Host "[4/4] 正在启动前后端服务 (按 Ctrl + C 停止服务)..." -ForegroundColor Cyan
Write-Host "      前端地址: http://localhost:5173/" -ForegroundColor Green
Write-Host "      后端地址: http://localhost:3001/" -ForegroundColor DarkGray
Write-Host ""

& npm run dev
