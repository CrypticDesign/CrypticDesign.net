# A private window for the two media store keys.
# Windows encrypts the saved file for this Windows account on this computer (DPAPI).
# Keys go only to the check below, through its environment. They are never printed, logged or added to the code.
param(
  [string]$KeyFile = (Join-Path $env:LOCALAPPDATA 'CrypticDesign\media-keys.xml'),
  [switch]$NoWindow
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$fields = @(
  @{ Name = 'R2Account'; Label = 'Cloudflare: account ID, or the S3 address that ends in r2.cloudflarestorage.com'; Secret = $false; Match = '^[0-9a-f]{32}$'; Side = 'Cloudflare' },
  @{ Name = 'R2KeyId'; Label = 'Cloudflare: Access Key ID'; Secret = $false; Match = '^[0-9a-f]{32}$'; Side = 'Cloudflare' },
  @{ Name = 'R2Secret'; Label = 'Cloudflare: Secret Access Key'; Secret = $true; Match = '^[0-9a-f]{64}$'; Side = 'Cloudflare' },
  @{ Name = 'B2KeyId'; Label = 'Backblaze: keyID'; Secret = $false; Match = '^[0-9a-f]{24,26}$'; Side = 'Backblaze' },
  @{ Name = 'B2Secret'; Label = 'Backblaze: applicationKey'; Secret = $true; Match = '^K\S{29,31}$'; Side = 'Backblaze' }
)

function Read-Keys {
  if (Test-Path -LiteralPath $KeyFile) { return Import-Clixml -LiteralPath $KeyFile }
  return @{}
}
function Get-Plain($value) {
  if (-not $value) { return '' }
  return [System.Net.NetworkCredential]::new('', $value).Password
}
# Returns a problem in plain words, or nothing when the new values were saved.
function Save-Keys([hashtable]$typed) {
  $keys = Read-Keys
  $new = @{}
  foreach ($field in $fields) {
    $value = "$($typed[$field.Name])".Trim()
    if (-not $value) { continue }
    if ($field.Name -eq 'R2Account' -and $value -match '([0-9a-f]{32})\.r2\.cloudflarestorage\.com') { $value = $Matches[1] }
    if ($value -cnotmatch $field.Match) { return "This doesn't look right: $($field.Label). Copy it again. Nothing was saved." }
    $new[$field.Name] = $value
  }
  if (-not $new.Count) { return 'Paste at least one key first.' }
  foreach ($side in 'Cloudflare', 'Backblaze') {
    $group = @($fields | Where-Object { $_.Side -eq $side })
    $given = @($group | Where-Object { $new.ContainsKey($_.Name) }).Count
    $have = @($group | Where-Object { $new.ContainsKey($_.Name) -or $keys[$_.Name] }).Count
    if ($given -and $have -lt $group.Count) { return "Fill in all the $side boxes. Nothing was saved." }
  }
  foreach ($name in $new.Keys) { $keys[$name] = ConvertTo-SecureString $new[$name] -AsPlainText -Force }
  New-Item -ItemType Directory -Force (Split-Path $KeyFile) | Out-Null
  $keys | Export-Clixml -LiteralPath $KeyFile
}
function Get-MediaSettings {
  $keys = Read-Keys
  $settings = @{}
  if ($keys['R2Secret']) {
    $settings += @{
      MEDIA_PRIMARY_ENDPOINT = "https://$(Get-Plain $keys['R2Account']).r2.cloudflarestorage.com"; MEDIA_PRIMARY_REGION = 'auto'
      MEDIA_PRIMARY_KEY_ID = Get-Plain $keys['R2KeyId']; MEDIA_PRIMARY_SECRET = Get-Plain $keys['R2Secret']
      MEDIA_PRIMARY_PUBLIC_BUCKET = 'cryptic-design-media'; MEDIA_PRIMARY_PRIVATE_BUCKET = 'cryptic-design-private'
      NEXT_PUBLIC_MEDIA_PRIMARY_URL = 'https://cdn.crypticdesignmedia.com'
    }
  }
  if ($keys['B2Secret']) {
    $settings += @{
      MEDIA_BACKUP_ENDPOINT = 'https://s3.us-east-005.backblazeb2.com'; MEDIA_BACKUP_REGION = 'us-east-005'
      MEDIA_BACKUP_KEY_ID = Get-Plain $keys['B2KeyId']; MEDIA_BACKUP_SECRET = Get-Plain $keys['B2Secret']
      MEDIA_BACKUP_PUBLIC_BUCKET = 'cryptic-design-media-backup'; MEDIA_BACKUP_PRIVATE_BUCKET = 'cryptic-design-private-backup'
      NEXT_PUBLIC_MEDIA_BACKUP_URL = 'https://cryptic-design-media-backup.s3.us-east-005.backblazeb2.com'
    }
  }
  return $settings
}
function Start-MediaCheck {
  $start = [System.Diagnostics.ProcessStartInfo]::new((Get-Command node).Source, '--experimental-strip-types --no-warnings scripts/media-check.mjs')
  $start.WorkingDirectory = $repo
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  # Settings from anywhere else must not reach this check.
  foreach ($name in @($start.EnvironmentVariables.Keys)) { if ($name -like '*MEDIA_*') { $start.EnvironmentVariables.Remove($name) } }
  $settings = Get-MediaSettings
  foreach ($name in $settings.Keys) { $start.EnvironmentVariables[$name] = $settings[$name] }
  return [System.Diagnostics.Process]::Start($start)
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = [System.Windows.Forms.Form]@{ Text = 'Cryptic Design: media store keys'; ClientSize = '640,690'; StartPosition = 'CenterScreen'; FormBorderStyle = 'FixedDialog'; MaximizeBox = $false; Font = [System.Drawing.Font]::new('Segoe UI', 10) }
$form.Controls.Add([System.Windows.Forms.Label]@{ Location = '20,14'; Size = '600,44'; Text = 'Paste each key here. They are encrypted and stay on this laptop. You can save Backblaze now and Cloudflare later.' })
$boxes = @{}
$saved = Read-Keys
$top = 66
foreach ($field in $fields) {
  $label = $field.Label
  if ($saved[$field.Name]) { $label += '  (saved)' }
  $form.Controls.Add([System.Windows.Forms.Label]@{ Location = "20,$top"; Size = '600,20'; Text = $label })
  $boxes[$field.Name] = [System.Windows.Forms.TextBox]@{ Location = "20,$($top + 21)"; Size = '600,26'; UseSystemPasswordChar = $field.Secret; AccessibleName = $field.Label }
  $form.Controls.Add($boxes[$field.Name])
  $top += 57
}
$button = [System.Windows.Forms.Button]@{ Location = "20,$($top + 4)"; Size = '180,36'; Text = 'Save and test' }
$again = [System.Windows.Forms.Button]@{ Location = "210,$($top + 4)"; Size = '180,36'; Text = 'Test saved keys' }
$result = [System.Windows.Forms.TextBox]@{ Location = "20,$($top + 52)"; Size = '600,266'; Multiline = $true; ReadOnly = $true; ScrollBars = 'Vertical'; AccessibleName = 'Result'; Font = [System.Drawing.Font]::new('Consolas', 9.5) }
$form.Controls.AddRange(@($button, $again, $result))
$form.AcceptButton = $button
$script:check = $null
$script:line = $null
$timer = [System.Windows.Forms.Timer]@{ Interval = 150 }
$timer.Add_Tick({
  while ($script:line -and $script:line.IsCompleted) {
    $text = $script:line.Result
    if ($null -eq $text) {
      $timer.Stop(); $script:line = $null; $button.Enabled = $true; $again.Enabled = $true
      return
    }
    $result.AppendText($text + "`r`n")
    $script:line = $script:check.StandardOutput.ReadLineAsync()
  }
})
$run = {
  $button.Enabled = $false; $again.Enabled = $false
  $result.Text = "Testing. The large file can take a few minutes.`r`n"
  $script:check = Start-MediaCheck
  $script:line = $script:check.StandardOutput.ReadLineAsync()
  $timer.Start()
}
$button.Add_Click({
  $typed = @{}
  foreach ($name in $boxes.Keys) { $typed[$name] = $boxes[$name].Text }
  $problem = Save-Keys $typed
  if ($problem) { $result.Text = $problem; return }
  foreach ($box in $boxes.Values) { $box.Clear() }
  [System.Windows.Forms.Clipboard]::Clear()
  & $run
})
$again.Add_Click({ if (Test-Path -LiteralPath $KeyFile) { & $run } else { $result.Text = 'No keys are saved yet.' } })
$form.Add_FormClosing({ if ($script:check -and -not $script:check.HasExited) { $_.Cancel = $true; $result.AppendText("Please wait. The test is still deleting its files.`r`n") } })
if (-not $NoWindow) { [void]$form.ShowDialog() }
