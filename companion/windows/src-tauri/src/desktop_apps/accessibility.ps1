# Fixed UI Automation worker. JSON enters stdin, never the command line.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json
if ($req.mode -notin @('inspect','point','focus','toggle','select','invoke','set-text')) { throw 'invalid_request' }
$targetPid = [int]$req.targetPid
$hwnd = [IntPtr]::new([long]$req.hwnd)
function Get-Root {
    $proc = Get-Process -Id $targetPid -ErrorAction Stop
    $processName = ($proc.ProcessName -replace '[^\p{L}\p{N}]','').ToLowerInvariant()
    if ($processName -match '^(1password|bitwarden|keepass|dashlane|lastpass|protonpass|credentialuibroker)') { throw 'protected_process' }
    if ([string]$proc.StartTime.ToFileTimeUtc() -cne [string]$req.started) { throw 'stale_process' }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if (!$root -or $root.Current.ProcessId -ne $targetPid -or $root.Current.IsPassword) { throw 'stale_window' }
    return $root
}
$root = Get-Root
$rootId = @($root.GetRuntimeId())
if ($rootId.Count -lt 1 -or $rootId.Count -gt 32) { throw 'unavailable_root' }
function Assert-SameRoot {
    $currentRoot = Get-Root
    if ((@($currentRoot.GetRuntimeId()) -join ',') -cne ($rootId -join ',')) { throw 'stale_window' }
}
if ($req.mode -ne 'inspect' -and ($rootId -join ',') -cne (@($req.rootRuntimeId) -join ',')) { throw 'stale_window' }
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$roles = @{50000='button';50002='checkbox';50003='combobox';50004='field';50005='link';50011='menuitem';50013='radio';50015='slider';50019='tab';50031='button'}
$queue = New-Object 'System.Collections.Generic.Queue[object]'
$queue.Enqueue(@{element=$root;depth=0})
$visited = 0
$rows = New-Object 'System.Collections.Generic.List[object]'
$matching = New-Object 'System.Collections.Generic.List[object]'
while ($queue.Count -gt 0 -and $visited -lt 180 -and $rows.Count -lt 48) {
    $item = $queue.Dequeue()
    $node = $item.element
    $visited++
    try {
        # Never descend into password elements or other processes. Never request Value/Text/HelpText.
        $c = $node.Current
        if ($c.ProcessId -ne $targetPid -or $c.IsPassword) { continue }
        $type = $c.ControlType.Id
        $role = $roles[$type]
        if ($item.depth -gt 0 -and $role -and !$c.IsOffscreen) {
            $rawName = [string]$c.Name
            if ($rawName -match '(?i)password|passcode|contrase|credential|secreto|secret|pin\b|one.time.code|api.key|credit.card|tarjeta') { continue }
            $name = if ($role -eq 'field') {'Campo de texto'} else { [string]$c.Name }
            # Only a separate static label can name an edit field. Its content
            # must never be used as the name sent to the review surface.
            if ($role -eq 'field' -and $c.LabeledBy) {
                $caption = $c.LabeledBy.Current
                if ($caption.ProcessId -eq $targetPid -and !$caption.IsPassword -and $caption.ControlType.Id -eq 50020 -and $caption.Name) {
                    $name = [string]$caption.Name
                }
            }
            $name = ($name -replace '[\p{Cc}\p{Cf}]',' ').Trim()
            if ($name.Length -gt 160) { $name = $name.Substring(0,160) }
            # Refuse suspiciously named credential controls; avoid their subtree too.
            if ($name -match '(?i)password|passcode|contrase|credential|secreto|secret|pin\b|one.time.code|api.key|credit.card|tarjeta') { continue }
            $runtimeId = @($node.GetRuntimeId())
            if ($name -and $runtimeId.Count -gt 0 -and $runtimeId.Count -le 32) {
                $toggle = $null
                $pattern = $null
                if ($role -in @('checkbox','button') -and $c.IsEnabled -and $node.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$pattern)) {
                    $value = [string]$pattern.Current.ToggleState
                    if ($value -in @('On','Off')) {$toggle = $value.ToLowerInvariant()}
                }
                $selectedState = $null
                $selection = $null
                if ($role -in @('tab','radio') -and $c.IsEnabled -and $node.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$selection)) {
                    $selectedState = [bool]$selection.Current.IsSelected
                }
                $invoker = $null
                $canInvoke = $c.IsEnabled -and $role -in @('button','link','menuitem') -and $node.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoker)
                $field = $null
                $canSetText = $c.IsEnabled -and $role -eq 'field' -and $node.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$field) -and !$field.Current.IsReadOnly
                $row = [pscustomobject]@{runtimeId=$runtimeId;label=$name;role=$role;enabled=[bool]$c.IsEnabled;canFocus=[bool]($c.IsEnabled -and $c.IsKeyboardFocusable -and $role -ne 'field');toggleState=$toggle;selected=$selectedState;canInvoke=[bool]$canInvoke;canSetText=[bool]$canSetText}
                $rows.Add($row)
                if ($req.mode -ne 'inspect' -and ($runtimeId -join ',') -ceq (@($req.runtimeId) -join ',') -and $row.label -ceq [string]$req.label -and $row.role -ceq [string]$req.role) {
                    $matching.Add(@{node=$node;row=$row})
                }
            }
        }
        if ($item.depth -ge 12) { continue }
        $child = $walker.GetFirstChild($node)
        while ($child -and $queue.Count -lt 180) {
            $queue.Enqueue(@{element=$child;depth=($item.depth+1)})
            $child = $walker.GetNextSibling($child)
        }
    } catch { continue }
}
if ($req.mode -eq 'inspect') {
    Assert-SameRoot
    [Console]::Write((@{rootRuntimeId=$rootId;controls=@($rows.ToArray());truncated=($queue.Count -gt 0)} | ConvertTo-Json -Compress -Depth 6))
    exit 0
}
if ($matching.Count -ne 1) { throw 'stale_element' }
Assert-SameRoot
$selected = $matching[0]
$node = $selected.node
$c = $node.Current
if ($c.ProcessId -ne $targetPid -or $c.IsPassword -or !$c.IsEnabled -or $c.IsOffscreen -or (@($node.GetRuntimeId()) -join ',') -cne (@($req.runtimeId) -join ',')) { throw 'stale_element' }
$receipt = @{verified=$true}
# Only the already revalidated control can supply the optional visual cue.
try {
    $rect = $c.BoundingRectangle
    if (!$rect.IsEmpty -and $rect.Width -gt 0 -and $rect.Height -gt 0) {
        $receipt.point = @([int]($rect.Left + $rect.Width / 2), [int]($rect.Top + $rect.Height / 2))
    }
} catch { }
if ($req.mode -eq 'point') {
    if (!$receipt.point) { throw 'unsupported_action' }
    # No focus, selection or input. Rust verifies the foreground hit before drawing.
} elseif ($req.mode -eq 'focus') {
    if (!$selected.row.canFocus -or !$c.IsKeyboardFocusable) { throw 'unsupported_action' }
    $node.SetFocus()
    if (!$node.Current.HasKeyboardFocus) { throw 'unconfirmed_action' }
} elseif ($req.mode -eq 'select') {
    if ($selected.row.role -notin @('tab','radio') -or $selected.row.selected -ne $false) { throw 'stale_state' }
    $selection = $null
    if (!$node.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$selection) -or $selection.Current.IsSelected) { throw 'stale_state' }
    $selection.Select()
    if (!$selection.Current.IsSelected) { throw 'unconfirmed_action' }
} elseif ($req.mode -eq 'invoke') {
    $p = $null
    if (!$selected.row.canInvoke -or !$node.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$p)) { throw 'unsupported_action' }
    $p.Invoke()
    # Invoke is acknowledged, not proof of a resulting app or remote state.
    [Console]::Write(($receipt | ConvertTo-Json -Compress))
    exit 0
} elseif ($req.mode -eq 'set-text') {
    $p = $null
    $value = [string]$req.text
    if (!$selected.row.canSetText -or !$value -or $value.Length -gt 512 -or $value -match '[\p{Cc}\p{Cf}]' -or !$node.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$p) -or $p.Current.IsReadOnly) { throw 'unsupported_action' }
    $p.SetValue($value)
    if ($node.Current.IsPassword -or [string]$p.Current.Value -cne $value) { throw 'unconfirmed_action' }
} else {
    if ($selected.row.role -notin @('checkbox','button') -or $req.expected -notin @('on','off') -or $req.desired -notin @('on','off') -or $req.expected -eq $req.desired) { throw 'unsupported_action' }
    $p = $null
    if (!$node.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$p)) { throw 'unsupported_action' }
    if ([string]$p.Current.ToggleState -ine [string]$req.expected) { throw 'stale_state' }
    $p.Toggle()
    if ([string]$p.Current.ToggleState -ine [string]$req.desired) { throw 'unconfirmed_action' }
}
Assert-SameRoot
[Console]::Write(($receipt | ConvertTo-Json -Compress))
