# Run a SQL script against the local Bytex/Corenix database.
# Usage (from the project root in VS Code terminal):
#   .\scripts\run-sql.ps1 scripts\fill-missing-specs.sql
#
# Finds psql automatically (any PostgreSQL version under Program Files)
# and reads the database name/user/host/port from .env.local, so there is
# no long path or database name to type. The password is never read or
# printed here - psql asks for it interactively as usual.

param(
    [Parameter(Mandatory = $true)]
    [string]$SqlFile,
    [string]$User = 'postgres'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $SqlFile)) {
    Write-Host "SQL file not found: $SqlFile" -ForegroundColor Red
    Write-Host "Run this from the project root, e.g. .\scripts\run-sql.ps1 scripts\fill-missing-specs.sql"
    exit 1
}

# --- Find psql.exe: newest PostgreSQL version installed ---
$psql = $null
$pgRoot = 'C:\Program Files\PostgreSQL'
if (Test-Path $pgRoot) {
    $versions = Get-ChildItem $pgRoot -Directory |
        Sort-Object { [int](($_.Name -replace '\D', '') -as [int]) } -Descending
    foreach ($v in $versions) {
        $candidate = Join-Path $v.FullName 'bin\psql.exe'
        if (Test-Path $candidate) { $psql = $candidate; break }
    }
}
if (-not $psql) {
    $cmd = Get-Command psql -ErrorAction SilentlyContinue
    if ($cmd) { $psql = $cmd.Source }
}
if (-not $psql) {
    Write-Host "psql.exe not found under $pgRoot - is PostgreSQL installed?" -ForegroundColor Red
    exit 1
}

# --- Read connection parts (not the password) from .env.local ---
$dbUser = $User
$dbHost = 'localhost'
$dbPort = '5432'
$dbName = $null

if (Test-Path '.env.local') {
    $line = Select-String -Path '.env.local' -Pattern '^\s*DATABASE_URL\s*=' |
        Select-Object -First 1
    if ($line) {
        $url = ($line.Line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'")
        if ($url -match '^postgres(?:ql)?://([^:@/]+)(?::[^@/]*)?@([^:/]+)(?::(\d+))?/([^?]+)') {
            # keep $dbUser as $User (default postgres): the app user in
            # DATABASE_URL has a different password than the one typed here
            $dbHost = $Matches[2]
            if ($Matches[3]) { $dbPort = $Matches[3] }
            $dbName = $Matches[4]
        }
    }
}
if (-not $dbName) {
    Write-Host "Could not read the database name from .env.local DATABASE_URL." -ForegroundColor Red
    exit 1
}

Write-Host "Running $SqlFile on database '$dbName' ($dbHost`:$dbPort) ..."
& $psql -U $dbUser -h $dbHost -p $dbPort -d $dbName -f $SqlFile
exit $LASTEXITCODE
