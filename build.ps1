$ErrorActionPreference = "Stop"

Write-Host "[1/4] Building embedded React frontend..." -ForegroundColor Cyan
Push-Location web
try {
    npm install
    npm run build
} finally {
    Pop-Location
}

Write-Host "[2/4] Syncing Go modules..." -ForegroundColor Cyan
go mod tidy

Write-Host "[3/4] Running Go unit tests..." -ForegroundColor Cyan
go test -v ./...

Write-Host "[4/4] Compiling single binary dockpulse.exe..." -ForegroundColor Cyan
$env:CGO_ENABLED = "0"
go build -ldflags="-s -w" -o dockpulse.exe ./cmd/dockpulse

Write-Host "Build complete: .\dockpulse.exe" -ForegroundColor Green
