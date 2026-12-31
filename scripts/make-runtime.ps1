# Build a minimal Java runtime (jlink) for the OPRocket engine sidecar.
# Usage: scripts\make-runtime.ps1 [-Out <dir>]   (default: app\build\runtime)
param([string]$Out)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $root 'app\build\runtime' }
$jar = Join-Path $root 'engine\build\libs\oprocket-engine.jar'
$modules = 'java.base,java.desktop,java.sql,java.prefs,java.logging,java.xml,jdk.unsupported,jdk.zipfs,jdk.crypto.ec,java.naming,java.management,jdk.xml.dom,java.scripting'

$jlink = $null
if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\jlink.exe'))) { $jlink = Join-Path $env:JAVA_HOME 'bin\jlink.exe' }
elseif (Get-Command jlink -ErrorAction SilentlyContinue) { $jlink = (Get-Command jlink).Source }
else {
  # Fall back to the JDK that `java` on PATH belongs to, then to common install folders.
  $home_ = $null
  try { $home_ = ((& java -XshowSettings:properties -version 2>&1 | Select-String 'java.home = (.+)$').Matches[0].Groups[1].Value).Trim() } catch {}
  $cands = @($home_) + @(Get-ChildItem 'C:\Program Files\Java','C:\Program Files\Eclipse Adoptium','C:\Program Files\Microsoft' -Directory -ErrorAction SilentlyContinue | Where-Object Name -match 'jdk' | Sort-Object Name -Descending | ForEach-Object FullName)
  foreach ($c in $cands) { if ($c -and (Test-Path (Join-Path $c 'bin\jlink.exe'))) { $jlink = Join-Path $c 'bin\jlink.exe'; break } }
  if (-not $jlink) { throw 'jlink not found - install a JDK 17+ or set JAVA_HOME' }
}
if (-not (Test-Path $jar)) { throw "$jar missing - run scripts/build-engine.sh first" }

if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
& $jlink --add-modules $modules --strip-debug --no-header-files --no-man-pages --compress zip-6 --output $Out
if ($LASTEXITCODE -ne 0) { throw 'jlink failed' }
$java = Join-Path $Out 'bin\java.exe'
$size = [math]::Round(((Get-ChildItem $Out -Recurse | Measure-Object Length -Sum).Sum) / 1MB)
Write-Host "Runtime: $size MB at $Out"

# Smoke test: the engine must answer engine.info on the trimmed runtime.
$psi = New-Object System.Diagnostics.ProcessStartInfo $java
$psi.Arguments = '-jar "' + $jar + '"'
$psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.UseShellExecute = $false
$p = [System.Diagnostics.Process]::Start($psi)
$p.StandardInput.WriteLine('{"id":1,"method":"engine.info"}'); $p.StandardInput.Flush()
$task = $p.StandardOutput.ReadLineAsync()
if (-not $task.Wait(60000)) { $p.Kill(); throw 'engine did not answer within 60 s on the jlinked runtime' }
$line = $task.Result
try { $p.Kill() } catch {}
if ($line -notmatch '"result"') { throw "unexpected engine reply: $line" }
Write-Host ("engine.info OK on jlinked runtime: " + $line.Substring(0, [math]::Min(160, $line.Length)))
