$ErrorActionPreference = "Stop"

$uri = "http://localhost:5000/api/v1/auth/verify-email"
$client = $null
$content = $null

try {
    $token = (Get-Clipboard -Raw).Trim()

    if ([string]::IsNullOrWhiteSpace($token)) {
        throw "Clipboard is empty. Copy the verification token first."
    }

    if ($token -notmatch '^[a-fA-F0-9]{64}$') {
        throw "Clipboard content is not a valid 64-character hexadecimal verification token."
    }

    $body = @{
        token = $token
    } | ConvertTo-Json -Compress

    Add-Type -AssemblyName System.Net.Http

    $client = New-Object System.Net.Http.HttpClient
    $content = New-Object System.Net.Http.StringContent(
        $body,
        [System.Text.Encoding]::UTF8,
        "application/json"
    )

    Write-Host "Sending verification request..."

    $response = $client.PostAsync($uri, $content).GetAwaiter().GetResult()
    $responseBody = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()

    Write-Host ""
    Write-Host "HTTP Status:" ([int]$response.StatusCode)
    Write-Host $responseBody

    if ($response.IsSuccessStatusCode) {
        Set-Clipboard -Value ""
        Write-Host ""
        Write-Host "SUCCESS: Admin email verified. Clipboard cleared."
    } else {
        Write-Host ""
        Write-Host "Verification failed. Clipboard retained for retry."
    }
}
catch {
    Write-Host ""
    Write-Host "VERIFICATION ERROR:"
    Write-Host $_.Exception.GetBaseException().Message
    Write-Host "Clipboard was not intentionally cleared."
}
finally {
    if ($content) { $content.Dispose() }
    if ($client) { $client.Dispose() }

    Remove-Variable token, body, responseBody -ErrorAction SilentlyContinue
}
