$ErrorActionPreference = "Stop"

$AndroidRoot = "D:\Android"
$JdkDir = Join-Path $AndroidRoot "jdk-21"
$SdkDir = Join-Path $AndroidRoot "Sdk"
$CmdlineLatest = Join-Path $SdkDir "cmdline-tools\latest"
$GradleHome = "D:\.gradle"
$TempDir = Join-Path $AndroidRoot "_tmp"

New-Item -ItemType Directory -Force -Path $AndroidRoot, $SdkDir, $GradleHome, $TempDir | Out-Null

# 1. Portable Eclipse Temurin JDK 21 (Windows x64 ZIP)
if (-not (Test-Path (Join-Path $JdkDir "bin\java.exe"))) {
    Write-Host "Downloading Eclipse Temurin JDK 21 (Windows x64 ZIP)..."
    $jdkZip = Join-Path $TempDir "temurin-jdk21.zip"
    $jdkUrl = "https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse"
    Invoke-WebRequest -Uri $jdkUrl -OutFile $jdkZip -UseBasicParsing

    $jdkExtract = Join-Path $TempDir "jdk-extract"
    if (Test-Path $jdkExtract) { Remove-Item -Recurse -Force $jdkExtract }
    Expand-Archive -Path $jdkZip -DestinationPath $jdkExtract -Force

    $innerDir = Get-ChildItem -Path $jdkExtract -Directory | Select-Object -First 1
    if (-not $innerDir) { throw "Failed to locate extracted JDK directory" }
    if (Test-Path $JdkDir) { Remove-Item -Recurse -Force $JdkDir }
    Move-Item -Path $innerDir.FullName -Destination $JdkDir
    Remove-Item -Force $jdkZip -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $jdkExtract -ErrorAction SilentlyContinue
} else {
    Write-Host "JDK 21 already present at $JdkDir"
}

# 2. Android Command-Line Tools (latest)
$sdkManagerBat = Join-Path $CmdlineLatest "bin\sdkmanager.bat"
if (-not (Test-Path $sdkManagerBat)) {
    Write-Host "Downloading Android Command-Line Tools via curl..."
    $cliZip = Join-Path $TempDir "cmdline-tools.zip"
    if (Test-Path $cliZip) { Remove-Item -Force $cliZip }
    $cliUrl = "https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip"
    & curl.exe -L --fail --retry 3 --connect-timeout 20 -o $cliZip $cliUrl
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Fallback: resolving latest commandlinetools URL from developer.android.com/studio..."
        $studioHtml = (& curl.exe -sL "https://developer.android.com/studio") -join "`n"
        $match = [regex]::Match($studioHtml, 'https://dl\.google\.com/android/repository/commandlinetools-win-[0-9]+_latest\.zip')
        if (-not $match.Success) { throw "Could not locate Android commandlinetools-win URL" }
        & curl.exe -L --fail --retry 3 --connect-timeout 20 -o $cliZip $match.Value
        if ($LASTEXITCODE -ne 0) { throw "curl failed downloading commandlinetools" }
    }

    $cliExtract = Join-Path $TempDir "cli-extract"
    if (Test-Path $cliExtract) { Remove-Item -Recurse -Force $cliExtract }
    Expand-Archive -Path $cliZip -DestinationPath $cliExtract -Force

    $extractedCmdline = Join-Path $cliExtract "cmdline-tools"
    if (-not (Test-Path $extractedCmdline)) {
        $extractedCmdline = (Get-ChildItem -Path $cliExtract -Directory | Select-Object -First 1).FullName
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $CmdlineLatest -Parent) | Out-Null
    if (Test-Path $CmdlineLatest) { Remove-Item -Recurse -Force $CmdlineLatest }
    Move-Item -Path $extractedCmdline -Destination $CmdlineLatest
    Remove-Item -Force $cliZip -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $cliExtract -ErrorAction SilentlyContinue
} else {
    Write-Host "Android cmdline-tools already present at $CmdlineLatest"
}

# 3. Install platform-tools, platforms;android-35, build-tools;35.0.0
$env:JAVA_HOME = $JdkDir
$env:ANDROID_HOME = $SdkDir
$env:ANDROID_SDK_ROOT = $SdkDir
$env:PATH = "$JdkDir\bin;$CmdlineLatest\bin;$SdkDir\platform-tools;$env:PATH"

Write-Host "Accepting Android SDK licenses..."
$yesInput = ("y`n" * 30)
$yesInput | & $sdkManagerBat "--sdk_root=$SdkDir" --licenses | Out-Null

Write-Host "Installing Android SDK platform-tools, android-35, and build-tools 35.0.0..."
& $sdkManagerBat "--sdk_root=$SdkDir" "platform-tools" "platforms;android-35" "build-tools;35.0.0"
if ($LASTEXITCODE -ne 0) { throw "sdkmanager install failed with exit code $LASTEXITCODE" }

Remove-Item -Recurse -Force $TempDir -ErrorAction SilentlyContinue

Write-Host "=== VERIFICATION ==="
& "$JdkDir\bin\java.exe" -version
& "$JdkDir\bin\keytool.exe" -help | Select-Object -First 3
& $sdkManagerBat "--sdk_root=$SdkDir" --list_installed
