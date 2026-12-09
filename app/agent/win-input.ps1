# Windows 키 주입 도우미 (명세 V1-C1b §3.2). Node가 표준 입력으로 한 줄 JSON을 보내면 한 줄 JSON으로 답한다.
#   요청 {"id":7,"target":"Studio One","mods":[162,160],"key":126}
#   응답 {"id":7,"ok":true} | {"id":7,"ok":false,"code":"TARGET_NOT_FOREGROUND|INPUT_FAILED","detail":"..."}
# 숫자 키 코드와 허용된 이름만 받는다. 표준 입력이 닫히면 끝난다. 환경 변수 SDS_FG_ATTACH=0이면 AttachThreadInput 단계를 쓰지 않는다(실측용).
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class SdsWin {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public INPUTUNION u; }
  // 구조체는 C#에서 채운다. PowerShell에서 중첩 구조체의 필드를 바꾸면 복사본만 바뀐다.
  public static INPUT MakeKey(ushort vk, bool up) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.dwFlags = up ? 2u : 0u; return i;
  }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr proc, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr token, int cls, out int info, int len, out int ret);
}
"@

$AllowedMods = @(0xA0, 0xA2, 0xA4)   # LShift, LCtrl, LAlt
$ModifierKeys = @(0x10, 0x11, 0x12, 0x5B, 0x5C) # Shift, Ctrl, Alt (either side), LWin, RWin
$attachOk = ($env:SDS_FG_ATTACH -ne '0')

function Write-Reply($obj) { [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress)) }

function Get-ForegroundPid {
  $h = [SdsWin]::GetForegroundWindow()
  if ($h -eq [IntPtr]::Zero) { return 0 }
  $p = [uint32]0
  [void][SdsWin]::GetWindowThreadProcessId($h, [ref]$p)
  return [int]$p
}

function Test-Front($target) {
  $fg = Get-ForegroundPid
  if ($fg -eq 0) { return $false }
  try { return ((Get-Process -Id $fg).ProcessName -eq $target) } catch { return $false }
}

function Wait-Front($target, $ms) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $ms) {
    if (Test-Front $target) { return $true }
    Start-Sleep -Milliseconds 50
  }
  return (Test-Front $target)
}

# 대상을 앞으로 가져온다. 최대 약 500ms. 앞에 못 오면 $false(키를 보내지 않는다).
function Ensure-Front($target) {
  if (Test-Front $target) { return $true }
  $wins = @(Get-Process -Name $target -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
  if ($wins.Count -eq 0) { return $false }
  $hwnd = $wins[0].MainWindowHandle
  if ([SdsWin]::IsIconic($hwnd)) { [void][SdsWin]::ShowWindow($hwnd, 9) }
  [void][SdsWin]::SetForegroundWindow($hwnd)
  if (Wait-Front $target 250) { return $true }
  if ($attachOk) {
    $fgWin = [SdsWin]::GetForegroundWindow()
    $dummy = [uint32]0
    $fgThread = [SdsWin]::GetWindowThreadProcessId($fgWin, [ref]$dummy)
    $me = [SdsWin]::GetCurrentThreadId()
    if ($fgThread -ne 0 -and $fgThread -ne $me) {
      [void][SdsWin]::AttachThreadInput($me, $fgThread, $true)
      [void][SdsWin]::SetForegroundWindow($hwnd)
      [void][SdsWin]::AttachThreadInput($me, $fgThread, $false)
    }
  }
  return (Wait-Front $target 250)
}

# $true=상승 권한, $false=아님, $null=읽을 수 없음
function Get-Elevated([int]$procId) {
  $h = [SdsWin]::OpenProcess(0x1000, $false, [uint32]$procId)   # PROCESS_QUERY_LIMITED_INFORMATION
  if ($h -eq [IntPtr]::Zero) { return $null }
  try {
    $tok = [IntPtr]::Zero
    if (-not [SdsWin]::OpenProcessToken($h, 8, [ref]$tok)) { return $null }   # TOKEN_QUERY
    try {
      $v = 0; $len = 0
      if (-not [SdsWin]::GetTokenInformation($tok, 20, [ref]$v, 4, [ref]$len)) { return $null }   # TokenElevation
      return ($v -ne 0)
    } finally { [void][SdsWin]::CloseHandle($tok) }
  } finally { [void][SdsWin]::CloseHandle($h) }
}

function New-KeyInput([int]$vk, [bool]$up) { return [SdsWin]::MakeKey([uint16]$vk, $up) }

function Send-Inputs($list) {
  $arr = [SdsWin+INPUT[]]$list
  return [SdsWin]::SendInput([uint32]$arr.Length, $arr, [Runtime.InteropServices.Marshal]::SizeOf([type][SdsWin+INPUT]))
}

$selfElevated = Get-Elevated $PID

function Invoke-Press($req) {
  $id = $req.id
  $target = [string]$req.target
  $key = [int]$req.key
  $mods = @($req.mods | ForEach-Object { [int]$_ })
  if ($target -notmatch '^[A-Za-z0-9 ._-]{1,64}$' -or $key -lt 0x70 -or $key -gt 0x83 -or ($mods | Where-Object { $AllowedMods -notcontains $_ })) {
    return @{ id = $id; ok = $false; code = 'INPUT_FAILED'; detail = 'invalid request' }
  }
  if (-not (Ensure-Front $target)) { return @{ id = $id; ok = $false; code = 'TARGET_NOT_FOREGROUND' } }
  $fgPid = Get-ForegroundPid
  $elev = Get-Elevated $fgPid
  if ($elev -eq $true -and $selfElevated -ne $true) {
    return @{ id = $id; ok = $false; code = 'INPUT_FAILED'; detail = 'target is elevated (UIPI)' }
  }
  $list = @()
  foreach ($m in $mods) { $list += New-KeyInput $m $false }
  $list += New-KeyInput $key $false
  $list += New-KeyInput $key $true
  for ($k = $mods.Count - 1; $k -ge 0; $k--) { $list += New-KeyInput $mods[$k] $true }
  # 전송 직전에 앞 창과 이미 눌린 수식 키를 확인한다. 사용자가 누른 키는 건드리지 않는다.
  if (-not (Test-Front $target)) { return @{ id = $id; ok = $false; code = 'TARGET_NOT_FOREGROUND' } }
  foreach ($vk in $ModifierKeys) {
    if ([SdsWin]::GetAsyncKeyState($vk) -lt 0) {
      return @{ id = $id; ok = $false; code = 'INPUT_FAILED'; detail = 'modifier held' }
    }
  }
  $sent = Send-Inputs $list
  if ($sent -ne $list.Count) {
    $rel = @(New-KeyInput $key $true)
    foreach ($m in $mods) { $rel += New-KeyInput $m $true }
    [void](Send-Inputs $rel)
    return @{ id = $id; ok = $false; code = 'INPUT_FAILED'; detail = "sent $sent of $($list.Count)" }
  }
  $reply = @{ id = $id; ok = $true }
  if ($null -eq $elev) { $reply.detail = 'elevation unknown' }
  return $reply
}

Write-Reply @{ ready = $true }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ($line.Trim() -eq '') { continue }
  $id = $null
  try {
    $req = $line | ConvertFrom-Json
    $id = $req.id
    Write-Reply (Invoke-Press $req)
  } catch {
    Write-Reply @{ id = $id; ok = $false; code = 'INPUT_FAILED'; detail = $_.Exception.Message }
  }
}
