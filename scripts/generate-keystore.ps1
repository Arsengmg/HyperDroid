param(
    [string]$StorePassword = $env:HYPERDROID_KEYSTORE_PASSWORD,
    [string]$KeyAlias = "hyperdroid"
)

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
    if ([string]::IsNullOrWhiteSpace($StorePassword)) {
        $sec = Read-Host "Enter release keystore password (min 6 chars)" -AsSecureString
        $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
        try {
            $StorePassword = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
        } finally {
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        }
    }
    if ([string]::IsNullOrWhiteSpace($StorePassword) -or $StorePassword.Length -lt 6) {
        throw "Keystore password must be provided (via -StorePassword, HYPERDROID_KEYSTORE_PASSWORD, or prompt) and at least 6 characters."
    }

    Write-Host "Generating release signing keystore at $KeystorePath..."
    & $Keytool -genkeypair `
        -v `
        -keystore $KeystorePath `
        -alias $KeyAlias `
        -keyalg RSA `
        -keysize 2048 `
        -validity 10000 `
        -storepass $StorePassword `
        -keypass $StorePassword `
        -dname "CN=HyperDroid Studio, OU=RenderEngine, O=HyperDroid, L=Jakarta, ST=ID, C=ID"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed with exit code $LASTEXITCODE" }

    $propsLines = @(
        "storeFile=hyperdroid-release.jks",
        ("storePassword=" + $StorePassword),
        ("keyAlias=" + $KeyAlias),
        ("keyPassword=" + $StorePassword)
    )
    Set-Content -Path $PropsPath -Value $propsLines -Encoding ASCII
    Write-Host "Created $PropsPath (gitignored)."
} else {
    Write-Host "Keystore already exists at $KeystorePath."
}
