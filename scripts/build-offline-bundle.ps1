#requires -Version 5.1
<#
==============================================================================
LabPoc - Offline Clinic Bundle Builder (Run on INTERNET-CONNECTED Windows machine)
==============================================================================
Builds all Docker images, exports them to a single compressed archive, packs
the Granite Docling V2 (500M) Hugging Face model weights from HF cache, and
assembles a standalone offline deployment bundle (.zip) you can copy to an
air-gapped clinic machine via USB drive.

Usage:
  .\scripts\build-offline-bundle.ps1
  .\scripts\build-offline-bundle.ps1 -IncludeModel
  .\scripts\build-offline-bundle.ps1 -HfCacheDir "$env:USERPROFILE\.cache\huggingface"
  .\scripts\build-offline-bundle.ps1 -Platform linux/amd64
  .\scripts\build-offline-bundle.ps1 -LicenseDir .\license
==============================================================================
#>

[CmdletBinding()]
param(
    [switch]$IncludeModel,
    [switch]$SkipModel,
    [string]$HfCacheDir = "",
    [string]$RepoId = $(if ($env:GRANITE_DOCLING_REPO_ID) { $env:GRANITE_DOCLING_REPO_ID } else { "ibm-granite/granite-docling-258M" }),
    [string]$Platform = "",
    [string]$LicenseDir = "",
    [ValidateSet("auto", "cpu", "cuda", "cu118", "cu121", "cu124", "cu126", "cu128")]
    [string]$Torch = $(if ($env:TORCH_VARIANT) { $env:TORCH_VARIANT } else { "auto" }),
    [Alias("h")][switch]$Help
)

$ErrorActionPreference = "Stop"

if ($Help) {
    Get-Content $PSCommandPath | Where-Object { $_ -match '^#' -and $_ -notmatch '#requires' } |
        ForEach-Object { $_ -replace '^#\s?', '' }
    exit 0
}

function Invoke-Checked {
    param([string]$Description)
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed: $Description (exit code $LASTEXITCODE)"
        exit 1
    }
}

function Format-FileSize {
    param([long]$Bytes)
    if ($Bytes -ge 1GB) { return "{0:N2} GB" -f ($Bytes / 1GB) }
    elseif ($Bytes -ge 1MB) { return "{0:N2} MB" -f ($Bytes / 1MB) }
    elseif ($Bytes -ge 1KB) { return "{0:N2} KB" -f ($Bytes / 1KB) }
    else { return "$Bytes B" }
}

function Compress-ToGzip {
    # Gzips a single file (equivalent to `gzip -1 > out.gz` on a stream).
    param([string]$SourcePath, [string]$DestinationPath, [System.IO.Compression.CompressionLevel]$Level = [System.IO.Compression.CompressionLevel]::Fastest)
    $inStream = [System.IO.File]::OpenRead($SourcePath)
    try {
        $outStream = [System.IO.File]::Create($DestinationPath)
        try {
            $gzipStream = New-Object System.IO.Compression.GZipStream($outStream, $Level)
            try { $inStream.CopyTo($gzipStream) }
            finally { $gzipStream.Dispose() }
        }
        finally { $outStream.Dispose() }
    }
    finally { $inStream.Dispose() }
}

function Test-UsableNvidiaGpu {
    # Returns a hashtable @{ Available = [bool]; Name = [string] }
    # True only when nvidia-smi reports an NVIDIA GPU AND Docker exposes an NVIDIA runtime.
    $result = @{ Available = $false; Name = "" }
    if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
        return $result
    }
    try {
        $gpuName = (& nvidia-smi --query-gpu=name --format=csv,noheader 2>$null | Select-Object -First 1)
        if (-not $gpuName -or $LASTEXITCODE -ne 0) {
            return $result
        }
        $gpuName = $gpuName.Trim()
        $dockerInfo = (& docker info --format '{{json .Runtimes}} {{.DefaultRuntime}}' 2>$null) -join " "
        $hasRuntime = ($dockerInfo -match "nvidia") -or
            (Get-Command nvidia-container-runtime -ErrorAction SilentlyContinue) -or
            (Get-Command nvidia-ctk -ErrorAction SilentlyContinue)
        if ($hasRuntime) {
            $result.Available = $true
            $result.Name = $gpuName
        }
    }
    catch {
        # Treat probe errors as no usable GPU
    }
    return $result
}

# --- Resolve paths (assumes this script lives in <repo>\scripts\) ---
$RootDir = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RootDir "backend"
$OutRoot = Join-Path $RootDir "dist-offline"
$BundleName = "labpoc-offline"
$BundleDir = Join-Path $OutRoot $BundleName
if (-not $LicenseDir) { $LicenseDir = Join-Path $RootDir "license" }

# --- Prerequisite checks ---
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error "Error: docker is not installed or not on PATH."
    exit 1
}

$licenseJson = Join-Path $LicenseDir "license.json"
$licenseSig = Join-Path $LicenseDir "license.sig"
if (-not (Test-Path $licenseJson) -or -not (Test-Path $licenseSig)) {
    Write-Error "Error: Missing license files in $LicenseDir (expected license.json and license.sig)."
    Write-Error "Generate them on your machine with tools\generate_license.py --issue and copy them into license\."
    exit 1
}

if ($Platform) {
    $env:DOCKER_DEFAULT_PLATFORM = $Platform
    Write-Host "==> Building for target platform: $Platform"
}

# --- Temp .env for docker compose build parsing (docker compose reads env_file: .env even during build) ---
$envTemplate = Join-Path $BackendDir ".env.clinic.example"
if (-not (Test-Path $envTemplate)) {
    $envFallback = Join-Path $BackendDir ".env.example"
    if (Test-Path $envFallback) {
        Write-Warning "backend\.env.clinic.example not found; falling back to backend\.env.example."
        $envTemplate = $envFallback
    }
    else {
        Write-Error "Error: Neither backend\.env.clinic.example nor backend\.env.example was found."
        exit 1
    }
}
$backendEnv = Join-Path $BackendDir ".env"
$tempEnvCreated = $false
if (-not (Test-Path $backendEnv)) {
    Write-Host "==> backend\.env not found; creating temporary copy from $(Split-Path -Leaf $envTemplate) for build parsing"
    Copy-Item $envTemplate $backendEnv
    $tempEnvCreated = $true
}

try {
    Write-Host "==> Preparing bundle directory: $BundleDir"
    if (Test-Path $BundleDir) { Remove-Item -Recurse -Force $BundleDir }
    New-Item -ItemType Directory -Force -Path (Join-Path $BundleDir "images") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $BundleDir "models") | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $BundleDir "nginx") | Out-Null

    Write-Host "==> Step 1/5: Building custom Docker images (backend, ocr-service, web)..."
    Write-Host "    -> OCR sub-step: checking GPU support for PyTorch wheel selection..."
    $SelectedTorch = $Torch.ToLower()
    if ($SelectedTorch -eq "auto") {
        $gpuInfo = Test-UsableNvidiaGpu
        if ($gpuInfo.Available) {
            Write-Host "       Usable NVIDIA GPU detected: $($gpuInfo.Name)"
            if ([Environment]::UserInteractive) {
                Write-Host "       Choose PyTorch build for Granite Docling V2 OCR:"
                Write-Host "         1) CPU  (~200 MB, lightweight, works on any clinic PC) [default]"
                Write-Host "         2) GPU  (CUDA 12.4, ~2.5 GB, faster on NVIDIA GPU)"
                $choice = Read-Host "       Selection [1/2]"
                if ($choice -match '^(2|gpu|cuda)$') { $SelectedTorch = "cuda" }
                else { $SelectedTorch = "cpu" }
            }
            else {
                Write-Host "       Non-interactive shell detected; defaulting to lightweight CPU PyTorch."
                $SelectedTorch = "cpu"
            }
        }
        else {
            # No usable GPU on this machine — hide the GPU option entirely and use CPU.
            Write-Host "       No CUDA-capable GPU/runtime detected -> using CPU-only PyTorch (~200 MB)."
            $SelectedTorch = "cpu"
        }
    }
    else {
        Write-Host "       Using explicitly requested PyTorch variant: $SelectedTorch"
    }

    $env:TORCH_VARIANT = $SelectedTorch
    Write-Host "    -> Selected TORCH_VARIANT=$SelectedTorch"
    docker compose -f (Join-Path $BackendDir "docker-compose.yml") build
    Invoke-Checked "building docker images"

    Write-Host "==> Step 2/5: Pulling base infrastructure images (postgres, redis, minio)..."
    docker pull postgres:16-alpine;        Invoke-Checked "pulling postgres:16-alpine"
    docker pull redis:7-alpine;            Invoke-Checked "pulling redis:7-alpine"
    docker pull minio/minio:latest;        Invoke-Checked "pulling minio/minio:latest"
    docker pull minio/mc:latest;           Invoke-Checked "pulling minio/mc:latest"

    $Images = @(
        "postgres:16-alpine",
        "redis:7-alpine",
        "minio/minio:latest",
        "minio/mc:latest",
        "labpoc-backend:latest",
        "labpoc-ocr-service:latest",
        "labpoc-web:latest"
    )

    Write-Host "==> Step 3/5: Exporting Docker images to images\labpoc-images.tar.gz..."
    $imagesTar = Join-Path $BundleDir "images\labpoc-images.tar"
    $imagesTarGz = Join-Path $BundleDir "images\labpoc-images.tar.gz"
    docker save $Images -o $imagesTar
    Invoke-Checked "exporting docker images"
    Compress-ToGzip -SourcePath $imagesTar -DestinationPath $imagesTarGz
    Remove-Item $imagesTar -Force
    Write-Host "    Saved: $(Format-FileSize (Get-Item $imagesTarGz).Length)"

    $bundleModel = ($IncludeModel -or [bool]$HfCacheDir) -and -not $SkipModel
    if (-not $bundleModel) {
        Write-Host "==> Step 4/5: Skipping OCR model weights (will be downloaded in Setup Wizard Step 3)."
        Write-Host "    Tip: pass -IncludeModel or -HfCacheDir to pre-bundle weights for air-gapped machines."
    }
    else {
        Write-Host "==> Step 4/5: Packaging Granite Docling V2 weights ($RepoId) into models\hf_cache.tar.gz..."
        $hfCacheOut = Join-Path $BundleDir "models\hf_cache.tar.gz"

        if ($HfCacheDir) {
            if (-not (Test-Path $HfCacheDir)) {
                Write-Error "Error: -HfCacheDir '$HfCacheDir' does not exist."
                exit 1
            }
            if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
                Write-Error "Error: 'tar' is not available. Windows 10 1803+/Server 2019+ ship it built in; update Windows or install bsdtar/Git for Windows."
                exit 1
            }
            Write-Host "    Packing from host directory: $HfCacheDir"
            tar -C "$HfCacheDir" -czf "$hfCacheOut" .
            Invoke-Checked "packing HF cache directory"
        }
        else {
            $existingVol = $null
            $prevErrorAction = $ErrorActionPreference
            $ErrorActionPreference = "Continue"
            try {
                $allVolumes = @(docker volume ls --format "{{.Name}}" 2>$null | ForEach-Object { $_.Trim() })
                if ($LASTEXITCODE -ne 0) { $allVolumes = @() }
            }
            finally {
                $ErrorActionPreference = $prevErrorAction
            }
            foreach ($candidate in @("labpoc_hf_cache", "backend_hf_cache")) {
                if ($allVolumes -contains $candidate) { $existingVol = $candidate; break }
            }

            $cacheVol = if ($existingVol) { $existingVol } else { "labpoc_hf_cache" }
            if (-not $existingVol) {
                Write-Host "    Creating temporary Docker volume '$cacheVol' and downloading weights..."
                docker volume create $cacheVol | Out-Null
                Invoke-Checked "creating docker volume"
            }
            else {
                Write-Host "    Checking existing Docker volume '$cacheVol' for cached weights..."
            }

            $pythonScript = @'
import os
from pathlib import Path
from huggingface_hub import snapshot_download

repo_id = os.environ["REPO_ID"]
cache_dir = Path(os.environ["HF_HOME"]) / "hub"
cache_dir.mkdir(parents=True, exist_ok=True)
safe_repo = repo_id.replace("/", "--")
model_dir = cache_dir / f"models--{safe_repo}"

has_weights = False
if (model_dir / "blobs").exists():
    for p in (model_dir / "blobs").iterdir():
        if p.is_file() and not p.name.endswith(".incomplete") and p.stat().st_size >= 50 * 1024 * 1024:
            has_weights = True
            break

if has_weights:
    print(f"[bundle] Found cached weights for {repo_id} in {model_dir}")
else:
    print(f"[bundle] Downloading {repo_id} into {cache_dir}...")
    snapshot_download(
        repo_id=repo_id,
        cache_dir=str(cache_dir),
        ignore_patterns=["*.onnx", "*.onnx_data", "*.ot", "*.h5", "*.msgpack"],
    )
    print(f"[bundle] Download complete for {repo_id}.")
'@

            ($pythonScript -replace "`r`n", "`n") | docker run -i --rm `
                -v "${cacheVol}:/app/.cache/huggingface" `
                -e "HF_HOME=/app/.cache/huggingface" `
                -e "REPO_ID=$RepoId" `
                labpoc-ocr-service:latest `
                python -
            Invoke-Checked "downloading/checking HF cache weights"

            Write-Host "    Archiving volume '$cacheVol' into models\hf_cache.tar.gz..."
            docker run --rm `
                -v "${cacheVol}:/hf_src:ro" `
                -v "$($BundleDir)\models:/out" `
                labpoc-ocr-service:latest `
                tar -C /hf_src -czf /out/hf_cache.tar.gz .
            Invoke-Checked "archiving HF cache volume"
        }
        Write-Host "    Saved: $(Format-FileSize (Get-Item $hfCacheOut).Length)"
    }

    Write-Host "==> Step 5/5: Copying compose files, license, env template, installers, and README..."
    Copy-Item (Join-Path $BackendDir "docker-compose.yml") (Join-Path $BundleDir "docker-compose.yml")
    Copy-Item (Join-Path $BackendDir "docker-compose.offline.yml") (Join-Path $BundleDir "docker-compose.offline.yml")
    Copy-Item (Join-Path $BackendDir "nginx\nginx.conf") (Join-Path $BundleDir "nginx\nginx.conf")
    Copy-Item $envTemplate (Join-Path $BundleDir ".env.clinic.example")
    Copy-Item (Join-Path $RootDir "scripts\install-offline.sh") (Join-Path $BundleDir "install-offline.sh")
    Copy-Item (Join-Path $RootDir "scripts\install-offline.ps1") (Join-Path $BundleDir "install-offline.ps1")
    $readmePath = Join-Path $RootDir "DEPLOYMENT_OFFLINE.md"
    if (Test-Path $readmePath) {
        Copy-Item $readmePath (Join-Path $BundleDir "DEPLOYMENT_OFFLINE.md")
    }
    # Note: no chmod needed on Windows; install-offline.sh keeps its permissions when
    # extracted on the Linux/macOS clinic side.

    # SECURITY: Copy ONLY the signed public license artifacts (license.json + license.sig).
    # NEVER include tools\generate_license.py or any Ed25519 private key file (*.pem) in
    # the offline bundle - doing so would let anyone mint arbitrary valid licenses.
    New-Item -ItemType Directory -Force -Path (Join-Path $BundleDir "license") | Out-Null
    Copy-Item $licenseJson (Join-Path $BundleDir "license\license.json")
    Copy-Item $licenseSig (Join-Path $BundleDir "license\license.sig")

    # --- Create single archive ---
    # NoCompression ("store" mode) because the payloads inside are already gzip-compressed.
    $zipPath = Join-Path $OutRoot "$BundleName-bundle.zip"
    Write-Host "==> Creating $zipPath (store mode)..."
    if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
    Compress-Archive -Path $BundleDir -DestinationPath $zipPath -CompressionLevel NoCompression
    Write-Host "DONE! Bundle ready: $zipPath ($(Format-FileSize (Get-Item $zipPath).Length))"
}
finally {
    if ($tempEnvCreated -and (Test-Path $backendEnv)) {
        Remove-Item -Force $backendEnv
    }
}
