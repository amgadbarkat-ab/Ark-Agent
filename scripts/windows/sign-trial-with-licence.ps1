# Signs a customer's trial file and the Ark Team licence key that goes with it, on BlackArk's
# signing computer (Windows). Amgad, 2 Dec 2026: a 30-day trial at Ark Team 20 for Eurodiagnosi.
#
#   powershell -ExecutionPolicy Bypass -File scripts\windows\sign-trial-with-licence.ps1 `
#     -Source <the approved .arktrial or draft .json> `
#     -Starts 2026-12-02T00:00:00+02:00 -Ends 2027-01-01T00:00:00+02:00 -Name eurodiagnosi-2026-12-02
#
# 1. resign-profile: a new trial file from the approved profile, with only the dates new. A .arktrial
#    must be one BlackArk signed; a draft .json needs -Draft. -AddEmployees adds named employees
#    from a JSON list (Amgad, 4 Dec 2026: docs\trials\phone-agents-el.json, Eurodiagnosi's five
#    phone agents). Read the employees it prints.
# 2. sign-license-for-trial: the licence key for the same customer, ending when the trial ends,
#    signed with the licence key (the one blackark.uk checks). Written to a file, never shown.
# 3. check-trial-licence: both checked against the keys the app trusts before anyone carries them.
#
# Needs Bun and a copy of this repository (docs/trials/README.md). Prints no key. The two files land
# in -OutDir, a folder only this Windows account can open.
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$Starts,
  [Parameter(Mandatory = $true)][string]$Ends,
  [Parameter(Mandatory = $true)][string]$Name,
  [ValidateSet(5, 10, 20)][int]$MaxAgents = 20,
  [switch]$Draft,
  [string]$AddEmployees = '',
  [int]$Seats = 1,
  [string]$KeyDir = (Join-Path $HOME '.arklicense'),
  [string]$TrialKey = '',
  [string]$LicenceKey = '',
  [string]$OutDir = ''
)
$ErrorActionPreference = 'Stop'
if ($TrialKey -eq '') { $TrialKey = Join-Path $KeyDir 'ark-trial-private.pem' }
if ($LicenceKey -eq '') { $LicenceKey = Join-Path $KeyDir 'ark-license-private.pem' }
if ($OutDir -eq '') { $OutDir = Join-Path $KeyDir 'out' }

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$tool = Join-Path $repo 'scripts\ark-trial.ts'
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  throw 'Bun is not installed. See docs/trials/README.md, "Signing on Windows".'
}
foreach ($path in @($Source, $TrialKey, $LicenceKey, $tool)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "Not found: $path" }
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
# Only this Windows account may open the folder, and what is made in it. Checked afterwards: an
# entry set on the folder before is kept by icacls, so any other account there stops the script.
# By the account's SID, so there is no doubt which account is meant.
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
& icacls $OutDir /inheritance:r /grant:r "*$($sid.Value):(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not limit $OutDir to this account." }
$others = (Get-Acl -LiteralPath $OutDir).Access | Where-Object {
  $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value
}
if ($others) { throw "$OutDir can also be opened by $($others.IdentityReference -join ', '). Give a new -OutDir." }

$trialOut = Join-Path $OutDir "$Name.arktrial"
$licenceOut = Join-Path $OutDir "$Name.licence.txt"
foreach ($path in @($trialOut, $licenceOut)) {
  if (Test-Path -LiteralPath $path) { throw "Already there, not replaced: $path" }
}

function Invoke-ArkTrial {
  & bun $tool @args
  if ($LASTEXITCODE -ne 0) { throw "ark-trial.ts $($args[0]) stopped. Nothing is ready to hand over." }
}

$draftFlag = @()
if ($Draft) { $draftFlag = @('--draft') }
if ($AddEmployees -ne '') { $draftFlag += @('--add-employees', $AddEmployees) }
try {
  Invoke-ArkTrial resign-profile $Source --starts $Starts --ends $Ends --out $trialOut --key $TrialKey @draftFlag
  Invoke-ArkTrial sign-license-for-trial $trialOut --max-agents $MaxAgents --seats $Seats --out $licenceOut --key $LicenceKey
  Invoke-ArkTrial check-trial-licence $trialOut $licenceOut
} catch {
  # Nothing half-made is left behind to be mistaken for a checked pair.
  foreach ($path in @($trialOut, $licenceOut)) {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  }
  throw
}

Write-Host ''
Write-Host 'Ready. Take these two files to the customer''s computer by USB or a password manager, never by chat or email:'
Write-Host "  $trialOut"
Write-Host "  $licenceOut"
