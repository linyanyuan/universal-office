<#
.SYNOPSIS
    Build and package the Universal Office Windows 7 SP1 x64 compatibility shell.

.DESCRIPTION
    1. Builds the shared frontend bundle in legacy CSS compat mode (`npm run build:compat-legacy`, unless -SkipFrontendBuild is set).
    2. Compiles `office-compat-shell` with `UOFFICE_TARGET_WIN7=1` and static CRT (`+crt-static`).
    3. Copies the output to `Universal-Office_<ver>_win7-x64-compat.exe`.
    4. Runs `scripts/check-win7-pe-imports.mjs --expect-gui` to audit the PE import table & GUI subsystem for Win7 SP1 compliance.
    5. Computes SHA-256 checksums (`SHA256SUMS.txt`).
    6. Optionally packages `Universal-Office_<ver>_win7-x64-full.zip` when `-SupermiumDir` is provided.

.EXAMPLE
    pwsh -File scripts/build-win7-compat.ps1
    pwsh -File scripts/build-win7-compat.ps1 -SupermiumDir D:\tools\supermium-portable
#>

[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$SupermiumDir = "",
    [string]$OutDir = "release/win7-compat",
    [string]$Win7ThunkObj = "",
    [switch]$NoWin7Thunk,
    [switch]$SkipFrontendBuild,
    [switch]$SkipWin7Check,
    [switch]$StrictWin7Check
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $RepoRoot

$origWin7Env = $env:UOFFICE_TARGET_WIN7
$origThunkObj = $env:UOFFICE_WIN7_THUNK_OBJ
$origRustFlags = $env:RUSTFLAGS

try {
    # 1. Resolve version from workspace Cargo.toml when omitted
    if ([string]::IsNullOrWhiteSpace($Version)) {
        $cargoTomlPath = Join-Path $RepoRoot "Cargo.toml"
        $cargoContent = Get-Content -Path $cargoTomlPath -Raw -Encoding UTF8
        if ($cargoContent -match '(?ms)\[workspace\.package\].*?^version\s*=\s*"([^"]+)"') {
            $Version = $Matches[1]
        } else {
            throw "Could not parse workspace version from $cargoTomlPath. Please pass -Version explicitly."
        }
    }

    $compatCargoPath = Join-Path $RepoRoot "apps/office-compat-shell/Cargo.toml"
    if (-not (Test-Path $compatCargoPath)) {
        throw "Missing compat shell crate: $compatCargoPath"
    }

    Write-Host "=== Universal Office Win7 SP1 x64 Compat Build (v$Version) ===" -ForegroundColor Cyan

    # 2. Frontend build (legacy CSS compat mode for Chrome 109 / Edge 109 fallback)
    if (-not $SkipFrontendBuild) {
        Write-Host "[1/5] Building frontend bundle (npm run build:compat-legacy)..." -ForegroundColor Yellow
        npm run build:compat-legacy
        if ($LASTEXITCODE -ne 0) {
            throw "Frontend build failed with exit code $LASTEXITCODE"
        }
    } else {
        Write-Host "[1/5] Skipping frontend build (-SkipFrontendBuild)." -ForegroundColor DarkGray
    }

    # 3. Compile Rust compat shell with Win7 thunks & static CRT
    Write-Host "[2/5] Compiling office-compat-shell (UOFFICE_TARGET_WIN7=1, +crt-static)..." -ForegroundColor Yellow
    $env:UOFFICE_TARGET_WIN7 = "1"
    if ([string]::IsNullOrWhiteSpace($env:RUSTFLAGS)) {
        $env:RUSTFLAGS = "-C target-feature=+crt-static"
    } elseif ($env:RUSTFLAGS -notmatch 'target-feature=\+crt-static') {
        $env:RUSTFLAGS = "$($env:RUSTFLAGS) -C target-feature=+crt-static"
    }

    $cargoArgs = @("build", "-p", "office-compat-shell", "--release", "--target", "x86_64-pc-windows-msvc")
    if (-not [string]::IsNullOrWhiteSpace($Win7ThunkObj)) {
        $env:UOFFICE_WIN7_THUNK_OBJ = (Resolve-Path $Win7ThunkObj).Path
        Write-Host "      Using offline YY-Thunks object: $($env:UOFFICE_WIN7_THUNK_OBJ)" -ForegroundColor DarkCyan
    } elseif (-not $NoWin7Thunk) {
        $cargoArgs += @("--features", "win7-thunk")
        Write-Host "      Enabled cargo feature: win7-thunk (thunk-rs)" -ForegroundColor DarkCyan
    }

    cargo @cargoArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Cargo build failed with exit code $LASTEXITCODE"
    }

    $builtExe = Join-Path $RepoRoot "target/x86_64-pc-windows-msvc/release/office-compat-shell.exe"
    if (-not (Test-Path $builtExe)) {
        $builtExe = Join-Path $RepoRoot "target/release/office-compat-shell.exe"
    }
    if (-not (Test-Path $builtExe)) {
        throw "Built executable not found at $builtExe"
    }

    # 4. Copy canonical Win7 compat executable (deliberately omits 'portable' to prevent cross-matching legacy Win10 updaters)
    $resolvedOutDir = if ([System.IO.Path]::IsPathRooted($OutDir)) {
        $OutDir
    } else {
        Join-Path $RepoRoot $OutDir
    }
    New-Item -ItemType Directory -Force -Path $resolvedOutDir | Out-Null

    $compatExeName = "Universal-Office_${Version}_win7-x64-compat.exe"
    $compatExePath = Join-Path $resolvedOutDir $compatExeName
    Copy-Item -Path $builtExe -Destination $compatExePath -Force
    Write-Host "[3/5] Copied Win7 compat binary -> $compatExePath" -ForegroundColor Green

    # 5. Audit PE import table & GUI subsystem for Win7 SP1 compliance
    if (-not $SkipWin7Check) {
        Write-Host "[4/5] Auditing PE import table & GUI subsystem (scripts/check-win7-pe-imports.mjs --expect-gui)..." -ForegroundColor Yellow
        $auditArgs = @((Join-Path $RepoRoot "scripts/check-win7-pe-imports.mjs"), "--expect-gui", $compatExePath)
        if ($StrictWin7Check) {
            $auditArgs += "--strict"
        }
        node @auditArgs
        if ($LASTEXITCODE -ne 0) {
            throw "Win7 PE import/subsystem audit failed (exit $LASTEXITCODE). Pass -SkipWin7Check to override."
        }
    } else {
        Write-Host "[4/5] Skipping Win7 PE import audit (-SkipWin7Check)." -ForegroundColor DarkGray
    }

    # 6. Compute SHA-256 and optionally assemble full bundle with portable Supermium
    Write-Host "[5/5] Generating SHA-256 checksums..." -ForegroundColor Yellow
    $checksumLines = New-Object System.Collections.Generic.List[string]

    $exeHash = (Get-FileHash -Path $compatExePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $checksumLines.Add("$exeHash  $compatExeName")

    $fullZipPath = $null
    if (-not [string]::IsNullOrWhiteSpace($SupermiumDir)) {
        $resolvedSupermium = (Resolve-Path $SupermiumDir).Path
        if (-not (Test-Path $resolvedSupermium -PathType Container)) {
            throw "Supermium directory not found: $SupermiumDir"
        }
        if (-not (Test-Path (Join-Path $resolvedSupermium "chrome.exe")) -and -not (Test-Path (Join-Path $resolvedSupermium "supermium.exe"))) {
            Write-Warning "Neither chrome.exe nor supermium.exe was found directly under $resolvedSupermium."
        }

        $fullZipName = "Universal-Office_${Version}_win7-x64-full.zip"
        $fullZipPath = Join-Path $resolvedOutDir $fullZipName
        $stageDir = Join-Path $resolvedOutDir "_stage_win7_full"

        if (Test-Path $stageDir) {
            Remove-Item -Path $stageDir -Recurse -Force
        }
        New-Item -ItemType Directory -Force -Path (Join-Path $stageDir "runtime/supermium") | Out-Null

        Copy-Item -Path $compatExePath -Destination (Join-Path $stageDir $compatExeName) -Force
        Copy-Item -Path (Join-Path $resolvedSupermium "*") -Destination (Join-Path $stageDir "runtime/supermium") -Recurse -Force

        $readmeContent = @"
Universal Office (万能办公) v$Version — Windows 7 SP1 (x64) 完整便携包
====================================================================

1. 系统要求
   - Windows 7 SP1 64 位（建议已安装 SHA-2 代码签名更新 KB4474419）
   - 无需提前安装 Microsoft Edge WebView2 或 VC++ 运行库

2. 启动方式
   - 将整个压缩包解压到任意英文或中文目录，双击运行：
     $compatExeName
   - 程序会自动调用同目录下的 runtime\supermium\chrome.exe 以独立无地址栏窗口启动。

3. 数据互通与增量自更新
   - 数据目录默认位于：%APPDATA%\com.uoffice.desktop（与 Win10/11 主线版完全互通）。
   - 软件内检查更新时，仅下载约 18MB 的核心单文件并原地替换，不会重复下载 runtime\supermium 目录。
"@
        Set-Content -Path (Join-Path $stageDir "README-Win7.txt") -Value $readmeContent -Encoding UTF8

        if (Test-Path $fullZipPath) {
            Remove-Item -Path $fullZipPath -Force
        }
        Compress-Archive -Path (Join-Path $stageDir "*") -DestinationPath $fullZipPath -CompressionLevel Optimal -Force
        Remove-Item -Path $stageDir -Recurse -Force

        $zipHash = (Get-FileHash -Path $fullZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
        $checksumLines.Add("$zipHash  $fullZipName")
        Write-Host "Assembled full Win7 package -> $fullZipPath" -ForegroundColor Green
    }

    $sumsPath = Join-Path $resolvedOutDir "SHA256SUMS.txt"
    Set-Content -Path $sumsPath -Value ($checksumLines -join "`n") -Encoding Ascii

    Write-Host ""
    Write-Host "=== Build Complete ===" -ForegroundColor Cyan
    Get-Item $compatExePath | Select-Object Name, @{Name='SizeMB';Expression={[math]::Round($_.Length / 1MB, 2)}} | Format-Table -AutoSize
    if ($fullZipPath) {
        Get-Item $fullZipPath | Select-Object Name, @{Name='SizeMB';Expression={[math]::Round($_.Length / 1MB, 2)}} | Format-Table -AutoSize
    }
    Write-Host "Checksums written to: $sumsPath"
    Get-Content $sumsPath
}
finally {
    $env:UOFFICE_TARGET_WIN7 = $origWin7Env
    $env:UOFFICE_WIN7_THUNK_OBJ = $origThunkObj
    $env:RUSTFLAGS = $origRustFlags
    Pop-Location
}
