# ==============================================================================
# LabPoc — Offline Clinic Installer (Windows PowerShell + Docker Desktop)
# ==============================================================================
# Usage:
#   powershell -ExecutionPolicy Bypass -File .\install-offline.ps1
#   powershell -ExecutionPolicy Bypass -File .\install-offline.ps1 -OverwriteModel
# ==============================================================================

param(
    [switch]$OverwriteModel
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectName = "labpoc"

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker is not installed. Please install Docker Desktop first."
}

docker info *> $null
if ($LASTEXITCODE -ne 0) {
    throw "Docker daemon is not running. Please launch Docker Desktop and wait until it is ready."
}

$ImagesArchive = Join-Path $ScriptDir "images\labpoc-images.tar.gz"
$ModelArchive  = Join-Path $ScriptDir "models\hf_cache.tar.gz"
$EnvFile       = Join-Path $ScriptDir ".env"
$EnvExample    = Join-Path $ScriptDir ".env.clinic.example"

if (-not (Test-Path $ImagesArchive)) {
    throw "Missing images archive: $ImagesArchive"
}

Write-Host "==> Step 1/4: Loading Docker images (this may take 1-3 minutes)..." -ForegroundColor Cyan
docker load -i $ImagesArchive
if ($LASTEXITCODE -ne 0) { throw "docker load failed." }

Write-Host "==> Step 2/4: Restoring Granite Docling V2 OCR model volume (${ProjectName}_hf_cache)..." -ForegroundColor Cyan
docker volume create "${ProjectName}_hf_cache" *> $null

if (Test-Path $ModelArchive) {
    $ShouldRestore = $true
    if (-not $OverwriteModel) {
        $Existing = docker run --rm -v "${ProjectName}_hf_cache:/hf:ro" labpoc-ocr-service:latest sh -c "ls -A /hf/hub 2>/dev/null | head -n1 || true"
        if ($Existing) {
            Write-Host "    Existing weights found in ${ProjectName}_hf_cache — keeping them (use -OverwriteModel to replace)."
            $ShouldRestore = $false
        }
    }

    if ($ShouldRestore) {
        $ModelsDir = Join-Path $ScriptDir "models"
        docker run --rm -v "${ProjectName}_hf_cache:/hf_dst" -v "${ModelsDir}:/src:ro" labpoc-ocr-service:latest tar -C /hf_dst -xzf /src/hf_cache.tar.gz
        if ($LASTEXITCODE -ne 0) { throw "Failed to restore OCR model weights." }
        Write-Host "    OCR model weights restored cleanly into ${ProjectName}_hf_cache."
    }
} else {
    Write-Host "    Notice: No models\hf_cache.tar.gz found in bundle. Skipping OCR weight restore." -ForegroundColor Yellow
}

Write-Host "==> Step 3/4: Preparing .env configuration..." -ForegroundColor Cyan
if (-not (Test-Path $EnvFile)) {
    Copy-Item $EnvExample $EnvFile
    $Bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($Bytes)
    $Secret = -join ($Bytes | ForEach-Object { $_.ToString("x2") })
    (Get-Content $EnvFile) -replace 'DJANGO_SECRET_KEY=CHANGE_ME_AUTO_GENERATED', "DJANGO_SECRET_KEY=$Secret" | Set-Content $EnvFile -Encoding UTF8
    Write-Host "    Created $EnvFile with a fresh random DJANGO_SECRET_KEY."
} else {
    Write-Host "    Existing $EnvFile detected — leaving your settings untouched."
}

$EnvContent = Get-Content $EnvFile -Raw
if ($EnvContent -match "CHANGE_ME_") {
    Write-Host ""
    Write-Host "    [REMINDER] .env still contains CHANGE_ME_ passwords." -ForegroundColor Yellow
    Write-Host "               Edit .env (DB/MinIO passwords and LLM_BASE_URL/LLM_MODEL) before production use." -ForegroundColor Yellow
    Write-Host ""
}

Write-Host "==> Step 4/4: Starting LabPoc stack (offline mode)..." -ForegroundColor Cyan
$ComposeFile = Join-Path $ScriptDir "docker-compose.yml"
$OfflineFile = Join-Path $ScriptDir "docker-compose.offline.yml"
docker compose -p $ProjectName -f $ComposeFile -f $OfflineFile up -d --no-build
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed." }

$HttpPort = "80"
foreach ($line in (Get-Content $EnvFile)) {
    if ($line -match '^HTTP_PORT=(\d+)$') {
        $HttpPort = $matches[1]
    }
}

Write-Host ""
Write-Host "==================================================================" -ForegroundColor Green
Write-Host "  LabPoc is running!" -ForegroundColor Green
if ($HttpPort -eq "80") {
    Write-Host "  Open in browser:  http://localhost"
} else {
    Write-Host "  Open in browser:  http://localhost:$HttpPort"
}
Write-Host "  OCR service:      http://localhost:8866/health"
Write-Host "==================================================================" -ForegroundColor Green
