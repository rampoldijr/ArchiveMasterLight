# ArchiveMaster — Release Signing Helper
# NOTE: Production Authenticode code signing is NOT currently configured for public distribution.
# This script is an optional internal development utility for testing self-signed local binaries.

param(
    [string]$SearchPath = "release",
    [string]$CertSubject = "CN=ArchiveMaster Team, O=ArchiveMaster Team, L=Local, S=Local, C=BR",
    [string]$TimestampServer = "http://timestamp.digicert.com"
)

$cert = Get-ChildItem -Path "Cert:\CurrentUser\My" | Where-Object {
    $_.Subject -eq $CertSubject -and $_.EnhancedKeyUsageList -match "Code Signing"
} | Select-Object -First 1

if (-not $cert) {
    Write-Error "Code signing certificate not found with subject: $CertSubject"
    Write-Output ""
    Write-Output "Create one with:"
    Write-Output "  New-SelfSignedCertificate -Type Custom -Subject `"$CertSubject`" -KeySpec Signature -KeyUsage DigitalSignature -TextExtension `"2.5.29.37={text}1.3.6.1.5.5.7.3.3`" -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(3)"
    Write-Output ""
    Write-Output "Then add to Trusted Root:"
    Write-Output "  `$c = Get-Item `"Cert:\CurrentUser\My\$($cert.Thumbprint)`"; `$store = New-Object Security.Cryptography.X509Certificates.X509Store('Root','CurrentUser'); `$store.Open('ReadWrite'); `$store.Add(`$c); `$store.Close()"
    exit 1
}

$files = Get-ChildItem -Path $SearchPath -Filter "*.exe" -Recurse
if ($files.Count -eq 0) {
    Write-Warning "No .exe files found in $SearchPath"
    exit 0
}

foreach ($file in $files) {
    $sig = Get-AuthenticodeSignature -FilePath $file.FullName
    if ($sig.Status -eq "Valid" -and $sig.SignerCertificate.Subject -eq $CertSubject) {
        Write-Output "Already signed: $($file.Name)"
        continue
    }
    Write-Output "Signing: $($file.Name)..."
    Set-AuthenticodeSignature -Certificate $cert -FilePath $file.FullName -TimestampServer $TimestampServer -HashAlgorithm SHA256
}

Write-Output "Done."
