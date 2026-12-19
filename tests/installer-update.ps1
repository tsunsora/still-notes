# Run after the Tauri NSIS build. Only copies of the shortcut code ever run.
$ErrorActionPreference = 'Stop'
$tauri = Join-Path $PSScriptRoot '..\src-tauri'
$generated = Join-Path $tauri 'target\release\nsis\x64'
$compiler = Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\tauri" -Directory -Filter 'NSIS*' |
    Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName 'Bin\makensis.exe' } |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (!$compiler) { throw 'Build the Tauri installer first to download NSIS.' }

$root = (Resolve-Path -LiteralPath (Join-Path $tauri 'target')).Path
$dir = Join-Path $root ('shortcut-test-' + [guid]::NewGuid().ToString('N'))
$start = Join-Path $dir 'Programs\Still Notes.lnk'
$desktop = Join-Path $dir 'Desktop\Still Notes.lnk'
$installed = Join-Path $dir 'Installed\Still Notes.exe'
$cached = Join-Path $dir 'Packages\Example\LocalCache\Local\Still Notes\Still Notes.exe'
$shell = New-Object -ComObject WScript.Shell

function Set-TestLink($path, $target) {
    $link = $shell.CreateShortcut($path)
    $link.TargetPath = $target
    $link.WorkingDirectory = Split-Path -Parent $target
    $link.Arguments = '--test-argument'
    $link.IconLocation = "$target,0"
    $link.Save()
}
function Assert-TestLink($path, $target) {
    if (!(Test-Path -LiteralPath $path)) { throw "Missing shortcut $path" }
    $link = $shell.CreateShortcut($path)
    if ($link.TargetPath -ne $target) { throw "$path points to $($link.TargetPath), expected $target" }
    if ($link.WorkingDirectory -ne (Split-Path -Parent $target)) { throw "Stale working directory on $path" }
    if ($link.IconLocation -ne "$target,0") { throw "Stale icon on $path" }
    if ($link.Arguments -ne '--test-argument') { throw "Shortcut arguments lost on $path" }
}
function Invoke-TestUpdate([string[]]$flags = @()) {
    $cmd = Start-Process -FilePath (Join-Path $dir 'check.exe') -ArgumentList (@('/S','/UPDATE') + $flags) -WindowStyle Hidden -Wait -PassThru
    if ($cmd.ExitCode -ne 0) { throw "Shortcut harness exited with $($cmd.ExitCode)" }
}

New-Item -ItemType Directory -Path $dir | Out-Null
try {
    foreach ($path in @($start,$desktop,$cached,$installed)) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $path) -Force | Out-Null
    }
    foreach ($exe in @($cached,$installed)) { New-Item -ItemType File -Path $exe | Out-Null }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'installer-update.nsi') -Destination $dir
    Copy-Item -LiteralPath (Join-Path $generated 'shell.nsh') -Destination $dir
    foreach ($file in @("$generated\shortcuts.nsh","$tauri\windows\hooks.nsh")) {
        $source = [IO.File]::ReadAllText($file).Replace('$SMPROGRAMS','$EXEDIR\Programs').Replace('$DESKTOP','$EXEDIR\Desktop')
        [IO.File]::WriteAllText((Join-Path $dir (Split-Path -Leaf $file)), $source)
    }
    $template = [IO.File]::ReadAllText("$generated\installer.nsi")
    $plugins = [regex]::Match($template, '!addplugindir "([^"]*nsis_tauri_utils[^"]*)"').Groups[1].Value
    if (!$plugins) { throw 'Tauri NSIS plugin directory missing from installer template.' }
    & $compiler /V1 "/DTAURI_PLUGINS=$plugins" (Join-Path $dir 'installer-update.nsi')
    if ($LASTEXITCODE -ne 0) { throw 'Could not compile the shortcut harness.' }

    Set-TestLink $start $cached
    Invoke-TestUpdate
    Assert-TestLink $start $installed
    $programs = (New-Object -ComObject Shell.Application).Namespace((Split-Path -Parent $start))
    if ($programs.ParseName('Still Notes.lnk').ExtendedProperty('System.AppUserModel.ID') -ne 'com.still.notes') {
        throw 'Lost the Start menu app identity.'
    }
    if (Test-Path -LiteralPath $desktop) { throw 'Recreated a removed desktop shortcut.' }

    Set-TestLink $desktop $cached
    Remove-Item -LiteralPath $cached
    Invoke-TestUpdate
    Assert-TestLink $desktop $installed
    Assert-TestLink $start $installed

    Set-TestLink $start (Join-Path $dir 'Unrelated.exe')
    Invoke-TestUpdate
    Assert-TestLink $start (Join-Path $dir 'Unrelated.exe')

    Set-TestLink $start $cached
    Invoke-TestUpdate @('/NS')
    Assert-TestLink $start $cached
    Remove-Item -LiteralPath $start
    Invoke-TestUpdate
    if (Test-Path -LiteralPath $start) { throw 'Recreated a removed Start shortcut.' }
    Write-Output 'PASS: Windows update repairs stale links, preserves arguments, unrelated targets, missing shortcuts and /NS.'

    Remove-Item -LiteralPath $desktop
    dotnet run --project "$PSScriptRoot\..\packaging\setup-tests" -c Release -- $dir
    if ($LASTEXITCODE -ne 0) { throw 'Windows setup checks failed.' }
    $testExe = Join-Path $dir 'Test folder with spaces\Still Notes.exe'
    foreach ($link in @($start, $desktop)) {
        if ($shell.CreateShortcut($link).TargetPath -ne $testExe) { throw "Incorrect setup shortcut at $link" }
    }
    if ($programs.ParseName('Still Notes.lnk').ExtendedProperty('System.AppUserModel.ID') -ne 'com.still.notes') {
        throw 'The setup window created a Start shortcut without an app identity.'
    }
} finally {
    $resolved = (Resolve-Path -LiteralPath $dir).Path
    if ($resolved -eq $dir -and (Split-Path -Parent $resolved) -eq $root -and (Split-Path -Leaf $resolved) -match '^shortcut-test-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
