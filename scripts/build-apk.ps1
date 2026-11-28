$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$JdkDir = "D:\Android\jdk-21"
$SdkDir = "D:\Android\Sdk"
$GradleHome = "D:\.gradle"
$NodeDir = Split-Path (Get-Command node).Source -Parent

if (-not (Test-Path (Join-Path $JdkDir "bin\java.exe"))) {
    throw "JDK 21 not found at $JdkDir. Run scripts/setup-toolchain.ps1 first."
}
if (-not (Test-Path (Join-Path $SdkDir "platforms\android-35"))) {
    throw "Android SDK 35 not found at $SdkDir. Run scripts/setup-toolchain.ps1 first."
}

$env:JAVA_HOME = $JdkDir
$env:ANDROID_HOME = $SdkDir
$env:ANDROID_SDK_ROOT = $SdkDir
$env:GRADLE_USER_HOME = $GradleHome
$cleanSysPath = $env:PATH -replace '"', ''
$env:PATH = "$NodeDir;$JdkDir\bin;$SdkDir\platform-tools;$SdkDir\build-tools\35.0.0;$cleanSysPath"

Push-Location $RootDir
try {
    Write-Host "=== 1. Sync Offline Vendor Assets ==="
    npm run sync:vendor
    if ($LASTEXITCODE -ne 0) { throw "sync:vendor failed" }

    Write-Host "=== 2. TypeScript & Vitest Verification ==="
    npx tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw "TypeScript check failed" }
    npm test
    if ($LASTEXITCODE -ne 0) { throw "Vitest failed" }

    Write-Host "=== 3. Build Web Bundle ==="
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Web build failed" }

    Write-Host "=== 4. Capacitor Sync Android ==="
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync android failed" }

    Write-Host "=== 5. Ensure Release Keystore ==="
    & (Join-Path $PSScriptRoot "generate-keystore.ps1")

    Write-Host "=== 6. Gradle Unit Tests + Debug & Release APKs ==="
    Push-Location (Join-Path $RootDir "android")
    try {
        & .\gradlew.bat testDebugUnitTest assembleDebug assembleRelease --no-daemon
        if ($LASTEXITCODE -ne 0) { throw "Gradle build failed" }
    } finally {
        Pop-Location
    }

    $releaseSrc = Join-Path $RootDir "android\app\build\outputs\apk\release\app-release.apk"
    $releaseOut = Join-Path $RootDir "android\app\build\outputs\apk\release\hyperdroid-universal-v1.0.apk"
    if (-not (Test-Path $releaseSrc)) {
        throw "Expected release APK missing at $releaseSrc"
    }
    Copy-Item -Path $releaseSrc -Destination $releaseOut -Force

    Write-Host "=== 7. Verify Release APK Signature ==="
    $apksigner = Join-Path $SdkDir "build-tools\35.0.0\apksigner.bat"
    & $apksigner verify --verbose $releaseOut
    if ($LASTEXITCODE -ne 0) { throw "apksigner verification failed" }

    Write-Host "SUCCESS:"
    Write-Host "  Debug APK:   $RootDir\android\app\build\outputs\apk\debug\app-debug.apk"
    Write-Host "  Release APK: $releaseOut"
} finally {
    Pop-Location
}
