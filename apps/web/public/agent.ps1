# SEO Manager - phan mem lay anh tren may tinh (W23, D16). PowerShell 5.1, khong can quyen admin.
# Gui anh xem truoc (320px) + duong dan anh trong thu muc da chon len app; khi sep chon anh tren web,
# app yeu cau va phan mem gui anh goc len. Tu chay khi bat may (loi tat trong thu muc Startup).
param(
  [switch]$Install,
  [switch]$Once,
  [switch]$NoUpdate,
  [string]$Server,
  [string]$Token,
  [string]$Folder,
  [string]$AgentDir = (Join-Path $env:LOCALAPPDATA 'SeoManagerAgent')
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Security
$ConfigFile = Join-Path $AgentDir 'config.json'
$LogFile = Join-Path $AgentDir 'agent.log'
$Exts = @('.jpg', '.jpeg', '.png', '.gif')
$MaxRaw = 7.5MB
if (-not (Test-Path $AgentDir)) { New-Item -ItemType Directory -Path $AgentDir | Out-Null }

function Log([string]$m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Move-Item $LogFile "$LogFile.old" -Force }
    Add-Content -Path $LogFile -Value ("{0} {1}" -f (Get-Date).ToString('s'), $m) -Encoding UTF8
  } catch {}
  if ($Once) { Write-Host $m }
}

function Protect([string]$s) {
  $b = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s), $null, 'CurrentUser')
  [Convert]::ToBase64String($b)
}
function Unprotect([string]$s) {
  $b = [Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s), $null, 'CurrentUser')
  [Text.Encoding]::UTF8.GetString($b)
}

function Api([string]$method, [string]$path, $body = $null, [int]$timeoutSec = 60) {
  $p = @{ Method = $method; Uri = "$($script:Srv)$path"; Headers = @{ 'x-agent-token' = $script:Tok }; TimeoutSec = $timeoutSec; UseBasicParsing = $true }
  if ($null -ne $body) {
    $json = ConvertTo-Json -InputObject $body -Depth 6 -Compress
    $p.Body = [Text.Encoding]::UTF8.GetBytes($json)
    $p.ContentType = 'application/json; charset=utf-8'
  }
  Invoke-RestMethod @p
}

function Sha256File([string]$f) {
  $h = [Security.Cryptography.SHA256]::Create()
  try { -join ($h.ComputeHash([IO.File]::ReadAllBytes($f)) | ForEach-Object { $_.ToString('x2') }) } finally { $h.Dispose() }
}

function Get-Orientation($img) {
  try { if ($img.PropertyIdList -contains 0x0112) { return [int]$img.GetPropertyItem(0x0112).Value[0] } } catch {}
  return 1
}
function Fix-Orientation($img) {
  switch (Get-Orientation $img) {
    3 { $img.RotateFlip([Drawing.RotateFlipType]::Rotate180FlipNone) }
    6 { $img.RotateFlip([Drawing.RotateFlipType]::Rotate90FlipNone) }
    8 { $img.RotateFlip([Drawing.RotateFlipType]::Rotate270FlipNone) }
  }
}
$JpegCodec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
function To-Jpeg($img, [int]$maxSide, [long]$quality) {
  $scale = [Math]::Min(1.0, $maxSide / [double][Math]::Max($img.Width, $img.Height))
  $w = [Math]::Max(1, [int]($img.Width * $scale)); $h = [Math]::Max(1, [int]($img.Height * $scale))
  $bmp = New-Object Drawing.Bitmap $w, $h
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([Drawing.Color]::White)
  $g.DrawImage($img, 0, 0, $w, $h)
  $g.Dispose()
  $ep = New-Object Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality), $quality
  $ms = New-Object IO.MemoryStream
  $bmp.Save($ms, $JpegCodec, $ep)
  $bmp.Dispose()
  # Leading comma: return the byte[] as one object (PowerShell would unroll it).
  return , $ms.ToArray()
}
function Load-Image([string]$file) {
  # Read into memory so the file is not locked while the boss uses it.
  $ms = New-Object IO.MemoryStream (, [IO.File]::ReadAllBytes($file))
  $img = [Drawing.Image]::FromStream($ms)
  Fix-Orientation $img
  $img
}

function Rel([string]$full) { $full.Substring($script:Root.Length).TrimStart('\').Replace('\', '/') }

function Scan {
  # .NET enumeration keeps the folder prefix exactly as given (Get-ChildItem may expand 8.3 short names).
  $list = New-Object System.Collections.ArrayList
  foreach ($f in [IO.Directory]::EnumerateFiles($script:Root, '*', [IO.SearchOption]::AllDirectories)) {
    if (-not ($Exts -contains [IO.Path]::GetExtension($f).ToLowerInvariant())) { continue }
    $fi = New-Object IO.FileInfo $f
    if ($fi.Length -le 0) { continue }
    $null = $list.Add(@{ path = (Rel $f); size = [long]$fi.Length; mtime = $fi.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ssZ') })
  }
  $list = @($list)
  $r = Api 'POST' '/api/agent/sync' @{ files = $list } 120
  $script:Queue = New-Object System.Collections.Queue
  foreach ($p in @($r.needThumbs)) { if ($p) { $script:Queue.Enqueue([string]$p) } }
  Log ("quet {0} anh, can gui {1} anh xem truoc" -f $list.Count, $script:Queue.Count)
}

function Send-Thumbs([int]$max) {
  $items = @()
  while ($script:Queue.Count -gt 0 -and $items.Count -lt $max) {
    $p = $script:Queue.Dequeue()
    $full = [IO.Path]::Combine($script:Root, $p.Replace('/', '\'))
    try {
      $img = Load-Image $full
      try { $items += @{ path = $p; dataBase64 = [Convert]::ToBase64String((To-Jpeg $img 320 75)) } } finally { $img.Dispose() }
    } catch { Log "khong doc duoc anh $p : $($_.Exception.Message)" }
  }
  if ($items.Count) { $null = Api 'POST' '/api/agent/thumbs' @{ items = $items } 120 }
}

function Serve($req) {
  try {
    $rel = ([string]$req.path).Replace('/', '\')
    $ext = [IO.Path]::GetExtension($rel).ToLowerInvariant()
    # Only files inside the chosen folder, only images.
    if ($rel -match '(^|\\)\.\.(\\|$)' -or $rel.Contains(':') -or $rel.StartsWith('\') -or -not ($Exts -contains $ext)) { throw "duong dan khong hop le" }
    $full = [IO.Path]::Combine($script:Root, $rel)
    if (-not (Test-Path -LiteralPath $full)) { throw "khong con file" }
    $data = [IO.File]::ReadAllBytes($full)
    $mime = @{ '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.png' = 'image/png'; '.gif' = 'image/gif' }[$ext]
    $ms = New-Object IO.MemoryStream (, $data)
    $img = [Drawing.Image]::FromStream($ms)
    try {
      $rot = Get-Orientation $img
      # Too big, or a JPEG with an EXIF rotation: send an upright JPEG instead of the raw file.
      if ($data.Length -gt $MaxRaw -or ($mime -eq 'image/jpeg' -and $rot -ne 1)) {
        Fix-Orientation $img
        $data = To-Jpeg $img 2560 85
        $mime = 'image/jpeg'
      }
    } finally { $img.Dispose(); $ms.Dispose() }
    $null = Api 'POST' "/api/agent/requests/$($req.id)" @{ mime = $mime; dataBase64 = [Convert]::ToBase64String($data) } 180
    Log "da gui anh goc $($req.path)"
  } catch {
    $msg = $_.Exception.Message
    Log "loi gui anh $($req.path): $msg"
    try { $null = Api 'POST' "/api/agent/requests/$($req.id)" @{ error = "$msg" } } catch {}
  }
}

function Hello {
  $mine = Sha256File $PSCommandPath
  $r = Api 'POST' '/api/agent/hello' @{ folder = $script:Root; computer = $env:COMPUTERNAME; scriptSha = $mine }
  if (-not $NoUpdate -and $r.scriptSha -and $r.scriptSha -ne $mine) {
    Log "co ban moi, dang cap nhat"
    $tmp = "$PSCommandPath.new"
    Invoke-WebRequest -UseBasicParsing -Uri "$($script:Srv)/agent.ps1" -OutFile $tmp
    if ((Sha256File $tmp) -eq $r.scriptSha) {
      Move-Item $tmp $PSCommandPath -Force
      return $true
    }
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  }
  return $false
}

function Start-Hidden {
  Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
}

# ---------------- Install mode (run by SeoManagerAnh.cmd)
if ($Install) {
  Add-Type -AssemblyName System.Windows.Forms
  $script:Srv = $Server.TrimEnd('/'); $script:Tok = $Token
  if (-not $Folder) {
    $dlg = New-Object Windows.Forms.FolderBrowserDialog
    $dlg.Description = 'Chon thu muc anh de dung cho bai viet (co the chua thu muc con, dat ten thu muc/file mo ta anh)'
    $dlg.ShowNewFolderButton = $true
    $owner = New-Object Windows.Forms.Form -Property @{ TopMost = $true }
    if ($dlg.ShowDialog($owner) -ne [Windows.Forms.DialogResult]::OK) { Write-Host 'Da huy.'; exit 1 }
    $Folder = $dlg.SelectedPath
  }
  $script:Root = (Resolve-Path -LiteralPath $Folder).Path.TrimEnd('\')
  try { $null = Api 'POST' '/api/agent/hello' @{ folder = $script:Root; computer = $env:COMPUTERNAME } }
  catch { [Windows.Forms.MessageBox]::Show("Khong ket noi duoc toi SEO Manager: $($_.Exception.Message)", 'SEO Manager') | Out-Null; exit 1 }
  @{ server = $script:Srv; token = (Protect $Token); folder = $script:Root } | ConvertTo-Json | Set-Content -Path $ConfigFile -Encoding UTF8
  $startup = [Environment]::GetFolderPath('Startup')
  $vbs = "CreateObject(""WScript.Shell"").Run ""powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """"$PSCommandPath"""""", 0, False"
  Set-Content -Path (Join-Path $startup 'SeoManagerAnh.vbs') -Value $vbs -Encoding Unicode
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*SeoManagerAgent*agent.ps1*' -and $_.CommandLine -notlike '*-Install*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Hidden
  [Windows.Forms.MessageBox]::Show("Da cai xong.`n`nThu muc anh: $($script:Root)`n`nPhan mem chay ngam va tu chay khi bat may. Anh xem truoc se hien trong SEO Manager sau vai phut.", 'SEO Manager') | Out-Null
  exit 0
}

# ---------------- Normal mode
if ($Server -and $Token -and $Folder) {
  $script:Srv = $Server.TrimEnd('/'); $script:Tok = $Token; $script:Root = (Resolve-Path -LiteralPath $Folder).Path.TrimEnd('\')
} else {
  $cfg = Get-Content -Raw -Path $ConfigFile -Encoding UTF8 | ConvertFrom-Json
  $script:Srv = $cfg.server; $script:Tok = Unprotect $cfg.token; $script:Root = $cfg.folder
}
$mutex = New-Object Threading.Mutex($false, 'Local\SeoManagerAgent')
if (-not $Once -and -not $mutex.WaitOne(0)) { exit 0 }

Log "bat dau, thu muc $($script:Root)"
$script:Queue = New-Object System.Collections.Queue
$nextScan = [DateTime]::MinValue
$fails = 0
while ($true) {
  try {
    if ((Get-Date) -ge $nextScan) {
      if (Hello) { Log 'khoi dong lai ban moi'; $mutex.ReleaseMutex(); Start-Hidden; exit 0 }
      if (Test-Path -LiteralPath $script:Root) { Scan } else { Log "khong thay thu muc $($script:Root)" }
      $nextScan = (Get-Date).AddMinutes(5)
    }
    if ($Once) { while ($script:Queue.Count -gt 0) { Send-Thumbs 20 } }
    elseif ($script:Queue.Count -gt 0) { Send-Thumbs 10 }
    $wait = if ($script:Queue.Count -gt 0) { 0 } elseif ($Once) { 20 } else { 25 }
    $r = Api 'GET' "/api/agent/requests?wait=$wait" $null 45
    foreach ($q in @($r.requests)) { if ($q) { Serve $q } }
    $fails = 0
    if ($Once) { Log 'xong (-Once)'; break }
  } catch {
    $fails++
    $code = $null; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    if ($code -eq 401) { Log 'ma ket noi bi thu hoi hoac sai; tai lai file cai dat trong SEO Manager'; if ($Once) { exit 2 }; Start-Sleep -Seconds 600; continue }
    Log "loi: $($_.Exception.Message)"
    if ($Once) { exit 1 }
    Start-Sleep -Seconds ([Math]::Min(300, 10 * $fails))
  }
}
