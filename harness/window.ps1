# Drives and photographs the app's real window. Prints JSON.
#   -Points "x,y;x,y"  physical client coordinates to sample
param(
  [Parameter(Mandatory)][int]$AppPid,
  [string]$Do = "",          # resize | minimize | maximize | restore | reveal | close
  [int]$Width, [int]$Height,
  [string]$Points = "",
  [string]$Save = "",
  [string]$Keys = ""         # virtual key codes held together, e.g. "17,50"
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class W {
  public struct RECT { public int L, T, R, B; }
  public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string c, string t);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, IntPtr x);
  // Process.MainWindowHandle sometimes returns an untitled helper window.
  public static IntPtr Find(uint pid, string title) {
    IntPtr h = IntPtr.Zero; uint owner;
    while ((h = FindWindowEx(IntPtr.Zero, h, null, title)) != IntPtr.Zero) {
      GetWindowThreadProcessId(h, out owner);
      if (owner == pid) return h;
    }
    return h;
  }
}
"@
[void][W]::SetThreadDpiAwarenessContext([IntPtr](-4))
$h = [W]::Find($AppPid, "Multi-Socials")
if ($h -eq [IntPtr]::Zero) { throw "no main window" }

switch ($Do) {
  "resize"   { [void][W]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, $Width, $Height, 0x16) } # NOMOVE|NOZORDER|NOACTIVATE
  "minimize" { [void][W]::ShowWindow($h, 7) }  # SHOWMINNOACTIVE
  "maximize" { [void][W]::ShowWindow($h, 3) }
  "restore"  { [void][W]::ShowWindow($h, 9) }
  "close"    { [void][W]::PostMessage($h, 0x112, [IntPtr]0xF060, [IntPtr]::Zero); '{}'; exit }  # what the X button sends
  "reveal"   { [void][W]::ShowWindow($h, 4) }  # SHOWNOACTIVATE
}
if ($Do) { Start-Sleep -Milliseconds 700 }

$sent = $false
if ($Keys) {
  [void][W]::ShowWindow($h, 6); [void][W]::ShowWindow($h, 9); [void][W]::SetForegroundWindow($h)
  Start-Sleep -Milliseconds 500
  # Never type into somebody else's window.
  if ([W]::GetForegroundWindow() -eq $h) {
    $codes = $Keys -split "," | ForEach-Object { [byte]$_ }
    foreach ($k in $codes) { [W]::keybd_event($k, 0, 0, [IntPtr]::Zero) }
    [array]::Reverse($codes)
    foreach ($k in $codes) { [W]::keybd_event($k, 0, 2, [IntPtr]::Zero) }
    $sent = $true
  }
}

$c = New-Object W+RECT; [void][W]::GetClientRect($h, [ref]$c)
$colors = @()
if ($Points -or $Save) {
  $r = New-Object W+RECT; [void][W]::GetWindowRect($h, [ref]$r)
  $o = New-Object W+POINT; [void][W]::ClientToScreen($h, [ref]$o)
  $bmp = New-Object Drawing.Bitmap ($r.R - $r.L), ($r.B - $r.T)
  $g = [Drawing.Graphics]::FromImage($bmp)
  $dc = $g.GetHdc(); [void][W]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc)
  foreach ($p in ($Points -split ";" | Where-Object { $_ })) {
    $x, $y = $p -split ","
    $px = $bmp.GetPixel([int]$x + $o.X - $r.L, [int]$y + $o.Y - $r.T)
    $colors += "{0:x2}{1:x2}{2:x2}" -f $px.R, $px.G, $px.B
  }
  if ($Save) { $bmp.Save($Save, [Drawing.Imaging.ImageFormat]::Png) }
  $g.Dispose(); $bmp.Dispose()
}
@{ width = $c.R; height = $c.B; scale = [W]::GetDpiForWindow($h) / 96; colors = $colors; sent = $sent } | ConvertTo-Json -Compress
