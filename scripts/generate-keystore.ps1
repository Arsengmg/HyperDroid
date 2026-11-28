$ErrorActionPreference = "Stop"

$JdkDir = "D:\Android\jdk-21"
$Keytool = Join-Path $JdkDir "bin\keytool.exe"
if (-not (Test-Path $Keytool)) {
    throw "keytool.exe not found at $Keytool. Run scripts/setup-toolchain.ps1 first."
}

$AndroidDir = Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")).Path "android"
if (-not (Test-Path $AndroidDir)) {
    throw "android/ directory not found. Run 'npx cap add android' first."
}

$KeystorePath = Join-Path $AndroidDir "hyperdroid-release.jks"
$PropsPath = Join-Path $AndroidDir "keystore.properties"

if (-not (Test-Path $KeystorePath)) {
    $StorePass = "HyperDroidRelease2026"
    $KeyAlias = "hyperdroid"
    Write-Host "Generating release signing keystore at $KeystorePath..."
    & $Keytool -genkeypair `
        -v `
        -keystore $KeystorePath `
        -alias $KeyAlias `
        -keyalg RSA `
        -keysize 2048 `
        -validity 10000 `
        -storepass $StorePass `
        -keypass $StorePass `
        -dname "CN=HyperDroid Studio, OU=RenderEngine, O=HyperDroid, L=Jakarta, S=ID, C=ID"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed with exit code $LASTEXITCODE" }

    $propsContent = @"
storeFile=hyperdroid-release.jks
storePassword=$StorePass
keyAlias=$KeyAlias
keyPassword=$StorePass
"@
    Set-Content -Path $PropsPath -Value $propsContent -Encoding ASCII
    Write-Host "Created $PropsPath (gitignored)."
} else {
    Write-Host "Keystore already exists at $KeystorePath."
}
