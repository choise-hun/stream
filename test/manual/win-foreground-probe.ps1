# 실측용 창 (명세 V1-C1b §7.1). 받은 키를 로그 파일에 한 줄씩 남기는 빈 창을 띄운다. 앱 코드가 아니며 CI에서 돌리지 않는다.
#   powershell.exe 사본(SdsProbeTarget.exe·SdsProbeDecoy.exe)으로 실행해 프로세스 이름을 구분한다.
param([Parameter(Mandatory)][string]$Log, [string]$Title = 'probe')
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form
$form.Text = $Title
$form.Width = 360; $form.Height = 160
$form.StartPosition = 'Manual'; $form.Location = New-Object System.Drawing.Point(40, 40)
$form.KeyPreview = $true
$form.Add_KeyDown({
  $e = $args[1]
  try {
    $line = 'vk={0} ctrl={1} shift={2} alt={3}' -f [int]$e.KeyValue, [int]$e.Control, [int]$e.Shift, [int]$e.Alt
    [IO.File]::AppendAllText($Log, ([DateTime]::UtcNow.ToString('o')) + ' ' + $line + [Environment]::NewLine)
    $e.Handled = $true; $e.SuppressKeyPress = $true
  } catch { [IO.File]::AppendAllText($Log, 'error ' + $_.Exception.Message + [Environment]::NewLine) }
})
$form.Add_Activated({ [IO.File]::AppendAllText($Log, "activated`n") })
$form.Add_Deactivate({ [IO.File]::AppendAllText($Log, "deactivated`n") })
$form.Add_Shown({ [IO.File]::AppendAllText($Log, "shown`n") })
[void]$form.ShowDialog()
