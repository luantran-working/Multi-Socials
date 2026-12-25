# Picks items from the browser's open context menu by name, through UI
# Automation, so it needs neither the mouse nor the keyboard.
param([uint32]$AppPid, [string]$Pick)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Menus { public delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
public static List<IntPtr> Of(HashSet<uint> pids) { var found = new List<IntPtr>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (pids.Contains(p) && IsWindowVisible(h)) found.Add(h); return true; }, IntPtr.Zero); return found; } }
"@
$pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
Get-CimInstance Win32_Process -Filter "ParentProcessId=$AppPid" | ForEach-Object { [void]$pids.Add([uint32]$_.ProcessId) }
$items = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::MenuItem)

# The desktop's UI Automation children leave menu windows out.
function Get-MenuItems {
  foreach ($h in [Menus]::Of($pids)) { $A::FromHandle($h).FindAll($scope::Subtree, $items) }
}
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Native { public delegate bool F(IntPtr h, IntPtr l);
[DllImport("user32.dll")] static extern bool EnumWindows(F f, IntPtr l);
[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
[DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
[DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr m);
[DllImport("user32.dll")] static extern uint GetMenuState(IntPtr m, uint i, uint f);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetMenuString(IntPtr m, uint i, StringBuilder s, int n, uint f);
static List<IntPtr> Open(uint pid) { var found = new List<IntPtr>(); EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); var s = new StringBuilder(50); GetClassName(h, s, 50); if (p == pid && IsWindowVisible(h) && s.ToString() == "#32768") found.Add(h); return true; }, IntPtr.Zero); return found; }
public static int Count(uint pid) { return Open(pid).Count; }
static void Key(IntPtr h, int k) { PostMessage(h, 0x100, (IntPtr)k, IntPtr.Zero); System.Threading.Thread.Sleep(40); }
// Moves down to the item with the arrow keys and presses Enter, by messages.
public static string Pick(uint pid, string name) {
  var seen = new List<string>();
  foreach (var h in Open(pid)) { var m = SendMessage(h, 0x1E1, IntPtr.Zero, IntPtr.Zero); 
    for (uint i = 0; i < GetMenuItemCount(m); i++) { uint state = GetMenuState(m, i, 0x400); if ((state & 0x800) != 0 && (state & 0x10) == 0) continue;
      var s = new StringBuilder(200); GetMenuString(m, i, s, 200, 0x400); seen.Add(s.ToString());
      if (s.ToString() == name) { for (int k = 0; k < 40 && (GetMenuState(m, i, 0x400) & 0x80) == 0; k++) Key(h, 0x28);
        if ((GetMenuState(m, i, 0x400) & 0x80) == 0) return "could not reach: " + name;
        Key(h, 0x0D); return "ok"; } } }
  return "missing: " + name + " in [" + string.Join(", ", seen) + "]"; } }
"@
for ($i = 0; $i -lt 5 -and [Native]::Count($AppPid) -eq 0; $i++) { Start-Sleep -Milliseconds 100 }
if ([Native]::Count($AppPid) -gt 0) {
  # The app's own menus are plain Windows ones, which UI Automation cannot read here.
  foreach ($name in $Pick.Split('|')) { $done = [Native]::Pick($AppPid, $name); if ($done -ne 'ok') { break }; Start-Sleep -Milliseconds 400 }
  $done; exit
}
$seen = @()
foreach ($name in $Pick.Split('|')) {
  $hit = $null
  for ($i = 0; $i -lt 25 -and !$hit; $i++) {
    $all = @(Get-MenuItems)
    $hit = $all | Where-Object { $_.Current.Name -eq $name } | Select-Object -First 1
    if (!$hit) { Start-Sleep -Milliseconds 200 }
  }
  $seen += ($all | ForEach-Object { $_.Current.Name }) -join ', '
  if (!$hit) { "missing: $name in [$($seen -join '] [')]"; exit }
  $pattern = $null
  if ($hit.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) { $pattern.Expand() }
  elseif ($hit.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke() }
  else { "no action on: $name"; exit }
}
"ok"
