$ErrorActionPreference = "Stop"

function Invoke-Step {
    param([scriptblock]$Command, [string]$Label)
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FAILED: $Label (exit code $LASTEXITCODE)" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

Write-Host "[1/4] Building embedded React frontend..." -ForegroundColor Cyan
Push-Location web
try {
    Invoke-Step { npm install } "npm install"
    Invoke-Step { npm run build } "npm run build"
} finally {
    Pop-Location
}

Write-Host "[2/4] Syncing Go modules..." -ForegroundColor Cyan
Invoke-Step { go mod tidy } "go mod tidy"

Write-Host "[3/4] Running Go unit tests..." -ForegroundColor Cyan
Invoke-Step { go test -v ./... } "go test"

Write-Host "[4/4] Compiling single binary dockpulse.exe..." -ForegroundColor Cyan
$env:CGO_ENABLED = "0"
Invoke-Step { go build -ldflags="-s -w" -o dockpulse.exe ./cmd/dockpulse } "go build"

Write-Host "Build complete: .\dockpulse.exe" -ForegroundColor Green
