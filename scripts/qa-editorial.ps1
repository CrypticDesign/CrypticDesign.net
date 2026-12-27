# Start only a fresh, isolated loopback cluster. Run from a new PowerShell process.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:PGHOST = "127.0.0.1"
$env:PGPORT = "56432"
$env:PGUSER = "postgres"
$env:PGDATABASE = "editorial_test"
$env:PGCONNECT_TIMEOUT = "3"
$env:PGCLIENTENCODING = "UTF8"
$env:NEXT_TELEMETRY_DISABLED = "1"
$root = (New-Item -ItemType Directory -Path (Join-Path ".data" ("qa-" + [guid]::NewGuid().ToString("N"))) -Force).FullName
$cluster = Join-Path $root "cluster"
$pwFile = Join-Path $root "bootstrap"
$env:PGPASSWORD = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
$started = $false
try {
  Set-Content -LiteralPath $pwFile -Value $env:PGPASSWORD -Encoding ascii
  initdb -D $cluster --auth=scram-sha-256 -U postgres --no-locale -E UTF8 --pwfile=$pwFile
  if ($LASTEXITCODE) {throw "Could not initialize the isolated database"}
  Remove-Item -LiteralPath $pwFile
  pg_ctl -D $cluster -l (Join-Path $root "postgres.log") -o "-h 127.0.0.1 -p 56432" -w start
  if ($LASTEXITCODE) {throw "Local test port is unavailable"}
  $started = $true
  createdb -w -h 127.0.0.1 -p 56432 -U postgres editorial_test
  if ($LASTEXITCODE) {throw "Test database creation failed"}
  psql -X -q -w -h 127.0.0.1 -p 56432 -U postgres -d editorial_test -f tests/editorial-bootstrap.sql
  if ($LASTEXITCODE) {throw "Editorial migration, rollback or SQL verification failed"}
  node tests/editorial.e2e.mjs
  if ($LASTEXITCODE) {throw "Editorial browser test failed"}
  node tests/editorial-creator.e2e.mjs
  if ($LASTEXITCODE) {throw "Creator browser test failed"}
  node tests/creator-library.e2e.mjs
  if ($LASTEXITCODE) {throw "Creator library browser test failed"}
  node --experimental-strip-types --no-warnings tests/media.e2e.mjs
  if ($LASTEXITCODE) {throw "Media storage browser test failed"}
} finally {
  if ($started) {pg_ctl -D $cluster -m fast -w stop}
  if (Test-Path -LiteralPath $pwFile) {Remove-Item -LiteralPath $pwFile}
  Remove-Item Env:PGPASSWORD
  Write-Output "Isolated database evidence retained in $root"
}
