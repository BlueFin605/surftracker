<#
.SYNOPSIS
Proves the AWS rule of the MCP data role (mcp-data-policy.json) on a throwaway table and role.

.DESCRIPTION
Creates an on-demand table and a role named mcp-ruletest-<random>, attaches the policy, assumes the role with each
set of session tags, prints PASS or FAIL for every check, and removes the role and table again, also after a failure
or Ctrl+C. Exits 0 only when every check passed and nothing was left behind.

Needs the AWS CLI, and a signed-in IAM user or role (not root) that may manage IAM roles and DynamoDB tables.

.EXAMPLE
.\test-mcp-data-rule.ps1 -Region <region> -Profile <profile>
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Region,
    [Alias('Profile')][string]$AwsProfile
)

$script:AwsRegion = $Region
$script:AwsProfileName = $AwsProfile

# The only place that runs the AWS CLI. With -Credentials the call is made as that session; they are put in this
# process's environment for the one call and taken out again, never written to disk or printed.
function Invoke-Aws {
    param([string[]]$Arguments, [hashtable]$Credentials)

    $names = 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_PAGER'
    $saved = @{}
    foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name) }
    $all = @($Arguments) + @('--region', $script:AwsRegion, '--output', 'json')
    # A --profile argument would win over the session's credentials.
    if (-not $Credentials -and $script:AwsProfileName) { $all += @('--profile', $script:AwsProfileName) }
    try {
        $env:AWS_PAGER = ''
        if ($Credentials) {
            $env:AWS_PROFILE = $null
            $env:AWS_ACCESS_KEY_ID = $Credentials.AccessKeyId
            $env:AWS_SECRET_ACCESS_KEY = $Credentials.SecretAccessKey
            $env:AWS_SESSION_TOKEN = $Credentials.SessionToken
        }
        # Windows PowerShell turns redirected stderr into errors, which 'Stop' would throw.
        $ErrorActionPreference = 'Continue'
        $lines = @(& aws @all 2>&1)
        $code = $LASTEXITCODE
    } finally {
        foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
    }
    $isError = { $_ -is [System.Management.Automation.ErrorRecord] }
    @{
        ExitCode = $code
        Output   = (@($lines | Where-Object { -not (& $isError) }) -join "`n")
        Error    = (@($lines | Where-Object $isError | ForEach-Object { $_.ToString() }) -join "`n")
    }
}

function Get-ErrorCode($reply) {
    if ($reply.Error -match 'An error occurred \((\w+)\)') { return $Matches[1] }
    return "exit code $($reply.ExitCode): $($reply.Error)"
}

# Runs one command which has to work, and gives its JSON answer.
function Invoke-AwsOrThrow([string[]]$Arguments) {
    $reply = Invoke-Aws -Arguments $Arguments
    if ($reply.ExitCode -ne 0) { throw "aws $($Arguments[0]) $($Arguments[1]) failed: $($reply.Error)" }
    if ($reply.Output) { return ($reply.Output | ConvertFrom-Json) }
}

# JSON goes to the CLI in files, because Windows PowerShell mangles quotes in native arguments.
function Use-JsonFile($value, [scriptblock]$action) {
    $json = if ($value -is [string]) { $value } else { ConvertTo-Json -InputObject $value -Depth 20 -Compress }
    $path = Join-Path ([System.IO.Path]::GetTempPath()) "mcp-ruletest-$([guid]::NewGuid().ToString('N')).json"
    try {
        # Without a byte order mark, which the CLI cannot read.
        [System.IO.File]::WriteAllText($path, $json, (New-Object System.Text.UTF8Encoding($false)))
        & $action "file://$path"
    } finally {
        Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    }
}

function New-Key([string]$pk) { @{ pk = @{ S = $pk }; sk = @{ S = 'PROBE' } } }

# One DynamoDB request on the throwaway table. Operations: get, query, put, update, delete, scan, transact.
# A transaction writes (or with -Remove deletes) one item in each of the partitions.
function Invoke-Table {
    param([string]$Table, [string]$Operation, [string[]]$Partition, [hashtable]$Credentials, [switch]$Remove)

    $call = {
        param($arguments)
        Invoke-Aws -Arguments (@('dynamodb') + $arguments) -Credentials $Credentials
    }
    $pk = if ($Partition) { $Partition[0] }
    switch ($Operation) {
        'get' { Use-JsonFile (New-Key $pk) { param($f) & $call @('get-item', '--table-name', $Table, '--key', $f) } }
        'delete' { Use-JsonFile (New-Key $pk) { param($f) & $call @('delete-item', '--table-name', $Table, '--key', $f) } }
        'put' { Use-JsonFile (New-Key $pk) { param($f) & $call @('put-item', '--table-name', $Table, '--item', $f) } }
        'update' {
            Use-JsonFile (New-Key $pk) {
                param($key)
                Use-JsonFile @{ ':v' = @{ N = '1' } } {
                    param($values)
                    & $call @('update-item', '--table-name', $Table, '--key', $key, '--update-expression', 'SET mcpProbe = :v', '--expression-attribute-values', $values)
                }
            }
        }
        'query' {
            Use-JsonFile @{ ':pk' = @{ S = $pk } } {
                param($f)
                & $call @('query', '--table-name', $Table, '--key-condition-expression', 'pk = :pk', '--expression-attribute-values', $f)
            }
        }
        'scan' { & $call @('scan', '--table-name', $Table) }
        'transact' {
            $n = 0
            $items = @(foreach ($one in $Partition) {
                    $n++
                    $key = @{ pk = @{ S = $one }; sk = @{ S = "PROBE-TX$n" } }
                    if ($Remove) { @{ Delete = @{ TableName = $Table; Key = $key } } }
                    else { @{ Put = @{ TableName = $Table; Item = $key } } }
                })
            Use-JsonFile $items { param($f) & $call @('transact-write-items', '--transact-items', $f) }
        }
    }
}

function New-Check([bool]$Allow, [string]$Operation, [string[]]$Partition, [string]$Name, [switch]$Remove) {
    @{ Allow = $Allow; Operation = $Operation; Partition = $Partition; Name = $Name; Remove = [bool]$Remove }
}

# Every check for one set of session tags. $ids holds the made-up user, stranger, crews and members.
function Get-Checks([string]$Session, $ids) {
    $u = $ids.User; $s = $ids.Stranger; $c = $ids.Crew; $o = $ids.OtherCrew; $m = $ids.Members
    $cond = 'COND#0.00,0.00'

    # A placeholder partition, an empty suffix, and nothing more: what an unused tag could name.
    foreach ($suffix in 'none', '') {
        foreach ($op in 'get', 'query', 'put', 'update') {
            New-Check $false $op "USER#$suffix" "unused tags open nothing: $op USER#$suffix"
        }
        foreach ($op in 'get', 'query', 'put') {
            New-Check $false $op "CREW#$suffix" "unused tags open nothing: $op CREW#$suffix"
        }
        New-Check $false 'get' "CREWREC#$suffix" "unused tags open nothing: get CREWREC#$suffix"
    }

    switch ($Session) {
        'user' {
            foreach ($op in 'get', 'query', 'put', 'update') { New-Check $true $op "USER#$u" "own records: $op" }
            New-Check $true 'transact' @("USER#$u", "USER#$u") 'own records: transaction with two puts'
            New-Check $false 'delete' "USER#$u" 'own records: delete'
            New-Check $false 'transact' "USER#$u" 'own records: delete in a transaction' -Remove
            foreach ($op in 'get', 'query', 'put', 'update', 'delete') { New-Check $false $op "USER#$s" "stranger: $op" }
            New-Check $false 'transact' @("USER#$s", "USER#$s") 'stranger: transaction'
            New-Check $false 'transact' @("USER#$u", "USER#$s") 'stranger: transaction mixed with own'

            foreach ($prefix in 'MEMBER', 'AISET') {
                New-Check $true 'get' "$prefix#$u" "$($prefix)#: get own"
                New-Check $false 'get' "$prefix#$s" "$($prefix)#: get a stranger's"
                foreach ($op in 'put', 'update', 'delete') { New-Check $false $op "$prefix#$u" "$($prefix)#: $op" }
            }
            New-Check $true 'update' "AICALLS#$u" 'AICALLS#: update own'
            foreach ($op in 'get', 'query', 'put', 'delete') { New-Check $false $op "AICALLS#$u" "AICALLS#: $op" }
            New-Check $false 'update' "AICALLS#$s" "AICALLS#: update a stranger's"

            New-Check $true 'update' 'GLOBAL' 'GLOBAL: update'
            foreach ($op in 'get', 'query', 'put', 'delete') { New-Check $false $op 'GLOBAL' "GLOBAL: $op" }
            foreach ($op in 'get', 'put') { New-Check $true $op $cond "COND#: $op" }
            foreach ($op in 'query', 'update', 'delete') { New-Check $false $op $cond "COND#: $op" }
            New-Check $false 'scan' $null 'no Scan'

            foreach ($op in 'get', 'query', 'put', 'update', 'delete') { New-Check $false $op "CREW#$c" "no crew tag: $op CREW#" }
            New-Check $false 'get' "CREWREC#$c" 'no crew tag: get CREWREC#'
            New-Check $false 'get' "USER#$($m[0])" "no member tag: get another person's record"
        }
        'crew' {
            New-Check $true 'get' "USER#$u" 'own records: get'
            foreach ($op in 'get', 'query', 'put') { New-Check $true $op "CREW#$c" "own crew: $op" }
            New-Check $true 'transact' @("CREW#$c", "CREW#$c") 'own crew: transaction with two puts'
            foreach ($op in 'update', 'delete') { New-Check $false $op "CREW#$c" "own crew: $op" }
            New-Check $false 'transact' "CREW#$c" 'own crew: delete in a transaction' -Remove
            New-Check $true 'get' "CREWREC#$c" 'CREWREC#: get own'
            foreach ($op in 'put', 'update', 'delete', 'query') { New-Check $false $op "CREWREC#$c" "CREWREC#: $op" }
            foreach ($op in 'get', 'query', 'put', 'update', 'delete') { New-Check $false $op "CREW#$o" "another crew: $op CREW#" }
            New-Check $false 'get' "CREWREC#$o" 'another crew: get CREWREC#'
            New-Check $false 'transact' @("CREW#$o", "CREW#$o") 'another crew: transaction'
            New-Check $false 'get' "USER#$($m[0])" "no member tag: get a crewmate's record"
        }
        'full' {
            New-Check $true 'get' "USER#$u" '20-person crew: get own'
            New-Check $true 'put' "USER#$u" '20-person crew: put own'
            foreach ($op in 'get', 'put') { New-Check $true $op "CREW#$c" "20-person crew: $op CREW#" }
            New-Check $true 'get' "CREWREC#$c" '20-person crew: get CREWREC#'
            for ($i = 0; $i -lt 19; $i++) {
                $pk = "USER#$($m[$i])"; $who = "crewmate m$($i + 1)"
                New-Check $true 'get' $pk "$($who): get"
                New-Check $true 'query' $pk "$($who): query"
                New-Check $false 'put' $pk "$($who): put"
            }
            foreach ($i in 0, 18) {
                foreach ($op in 'update', 'delete') { New-Check $false $op "USER#$($m[$i])" "crewmate m$($i + 1): $op" }
            }
            New-Check $false 'transact' "USER#$($m[0])" 'crewmate m1: put in a transaction'
            foreach ($i in 0, 18) { New-Check $true 'get' "MEMBER#$($m[$i])" "crewmate m$($i + 1): get MEMBER#" }
            foreach ($op in 'query', 'put', 'update', 'delete') { New-Check $false $op "MEMBER#$($m[0])" "crewmate m1: $op MEMBER#" }
            New-Check $false 'get' "AISET#$($m[0])" 'crewmate m1: get AISET#'
            New-Check $false 'get' "MEMBER#$s" "stranger: get MEMBER#"
            New-Check $false 'update' "AICALLS#$($m[0])" 'crewmate m1: update AICALLS#'
            foreach ($op in 'get', 'put') { New-Check $false $op "USER#$s" "stranger: $op" }
            New-Check $false 'delete' "CREW#$c" '20-person crew: delete CREW#'
            New-Check $false 'scan' $null 'no Scan with every tag'
        }
        'small' {
            New-Check $true 'get' "USER#$u" '2-person crew: get own'
            New-Check $true 'get' "CREW#$c" '2-person crew: get CREW#'
            foreach ($op in 'get', 'query') { New-Check $true $op "USER#$($m[0])" "2-person crew: $op the crewmate" }
            New-Check $false 'put' "USER#$($m[0])" '2-person crew: put to the crewmate'
            foreach ($op in 'get', 'query') { New-Check $false $op "USER#$($m[1])" "2-person crew: $op someone not tagged" }
        }
    }
}

# Assumes the role with these tags. A new role takes a while to be assumable.
function Get-Session([string]$RoleArn, [System.Collections.IDictionary]$Tags) {
    $list = @($Tags.Keys | ForEach-Object { @{ Key = $_; Value = $Tags[$_] } })
    for ($attempt = 1; ; $attempt++) {
        $reply = Use-JsonFile $list {
            param($f)
            Invoke-Aws -Arguments @('sts', 'assume-role', '--role-arn', $RoleArn, '--role-session-name', 'mcp-ruletest', '--tags', $f)
        }
        if ($reply.ExitCode -eq 0) { break }
        if ($attempt -ge 24) { throw "could not assume the role: $($reply.Error)" }
        Start-Sleep -Seconds 5
    }
    $answer = $reply.Output | ConvertFrom-Json
    @{
        PackedPolicySize = $answer.PackedPolicySize
        Credentials      = @{
            AccessKeyId     = $answer.Credentials.AccessKeyId
            SecretAccessKey = $answer.Credentials.SecretAccessKey
            SessionToken    = $answer.Credentials.SessionToken
        }
    }
}

# A denial means nothing until the same session has been allowed something: a policy which has not reached DynamoDB
# yet refuses everything. Wants several successes in a row, as not all of AWS learns of a new policy at once.
function Wait-Allowed([string]$Table, [string]$Partition, [hashtable]$Credentials) {
    $inARow = 0
    for ($attempt = 1; $attempt -le 60; $attempt++) {
        $reply = Invoke-Table -Table $Table -Operation 'get' -Partition $Partition -Credentials $Credentials
        if ($reply.ExitCode -eq 0) { $inARow++ } else { $inARow = 0 }
        if ($inARow -ge 5) { return }
        Start-Sleep -Seconds 3
    }
    throw "the session was never allowed to read its own record: $($reply.Error)"
}

# Runs one removal until it works or there is nothing to remove. False when it is still there.
function Remove-Resource([string]$What, [string[]]$Arguments, [string]$GoneCode) {
    for ($attempt = 1; $attempt -le 12; $attempt++) {
        try {
            $reply = Invoke-Aws -Arguments $Arguments
            if ($reply.ExitCode -eq 0 -or (Get-ErrorCode $reply) -eq $GoneCode) { return $true }
            $why = $reply.Error
        } catch {
            $why = "$_"
        }
        if ($attempt -lt 12) { Start-Sleep -Seconds 5 }
    }
    Write-Host "CLEANUP FAILED: the $What is still there, remove it by hand. $why" -ForegroundColor Red
    return $false
}

# The principal to trust: the caller, or for an assumed role the role itself, whose path only IAM knows.
function Get-CallerPrincipal {
    $arn = (Invoke-AwsOrThrow @('sts', 'get-caller-identity')).Arn
    if ($arn -match ':assumed-role/([^/]+)/') {
        return (Invoke-AwsOrThrow @('iam', 'get-role', '--role-name', $Matches[1])).Role.Arn
    }
    if ($arn -match ':user/') { return $arn }
    throw "sign in as an IAM user or role: $arn cannot be given a role to assume"
}

# Returns the exit code.
function Invoke-RuleTest {
    param([string]$Region = $script:AwsRegion, [string]$AwsProfile = $script:AwsProfileName)

    $script:AwsRegion = $Region
    $script:AwsProfileName = $AwsProfile
    $name = "mcp-ruletest-$([guid]::NewGuid().ToString('N').Substring(0, 8))"
    $failed = 0
    $passed = 0
    $clean = $true
    $tableAsked = $false
    $roleAsked = $false

    try {
        $policy = Get-Content -Raw -Path (Join-Path $PSScriptRoot 'mcp-data-policy.json')
        $principal = Get-CallerPrincipal
        Write-Host "Creating the table and role $name in $Region"

        # Set before the call: a creation which was interrupted may still have happened.
        $tableAsked = $true
        $table = Invoke-AwsOrThrow @('dynamodb', 'create-table', '--table-name', $name,
            '--attribute-definitions', 'AttributeName=pk,AttributeType=S', 'AttributeName=sk,AttributeType=S',
            '--key-schema', 'AttributeName=pk,KeyType=HASH', 'AttributeName=sk,KeyType=RANGE',
            '--billing-mode', 'PAY_PER_REQUEST')
        Invoke-AwsOrThrow @('dynamodb', 'wait', 'table-exists', '--table-name', $name) | Out-Null

        $trust = @{
            Version   = '2012-10-17'
            Statement = @(@{
                    Effect    = 'Allow'
                    Principal = @{ AWS = $principal }
                    Action    = @('sts:AssumeRole', 'sts:TagSession')
                    Condition = @{ Null = @{ 'aws:RequestTag/userId' = 'false' } }
                })
        }
        $roleAsked = $true
        $role = Use-JsonFile $trust { param($f) Invoke-AwsOrThrow @('iam', 'create-role', '--role-name', $name, '--assume-role-policy-document', $f) }
        Use-JsonFile $policy.Replace('${TableArn}', $table.TableDescription.TableArn) {
            param($f)
            Invoke-AwsOrThrow @('iam', 'put-role-policy', '--role-name', $name, '--policy-name', 'mcp-data', '--policy-document', $f)
        } | Out-Null

        # Ids shaped like the real ones (UUIDs), so that the packed size of the tags is realistic.
        $ids = @{
            User = "$([guid]::NewGuid())"; Stranger = "$([guid]::NewGuid())"
            Crew = "$([guid]::NewGuid())"; OtherCrew = "$([guid]::NewGuid())"
            Members = @(1..19 | ForEach-Object { "$([guid]::NewGuid())" })
        }

        Write-Host 'Seeding items'
        $seeds = @('GLOBAL', 'COND#0.00,0.00')
        $seeds += @($ids.User, $ids.Stranger) + $ids.Members | ForEach-Object { "USER#$_" }
        $seeds += 'MEMBER', 'AISET', 'AICALLS' | ForEach-Object { "$_#$($ids.User)" }
        $seeds += $ids.Members | ForEach-Object { "MEMBER#$_" }
        $seeds += $ids.Crew, $ids.OtherCrew | ForEach-Object { "CREW#$_"; "CREWREC#$_" }
        foreach ($pk in $seeds) {
            $reply = Invoke-Table -Table $name -Operation 'put' -Partition $pk
            if ($reply.ExitCode -ne 0) { throw "could not seed an item: $($reply.Error)" }
        }

        $full = [ordered]@{ userId = $ids.User; crewId = $ids.Crew }
        foreach ($n in 1..19) { $full["m$n"] = $ids.Members[$n - 1] }
        $sessions = @(
            @{ Id = 'user'; Title = 'user only'; Tags = [ordered]@{ userId = $ids.User } }
            @{ Id = 'crew'; Title = 'user and crew'; Tags = [ordered]@{ userId = $ids.User; crewId = $ids.Crew } }
            @{ Id = 'full'; Title = '20-person crew'; Tags = $full }
            @{ Id = 'small'; Title = '2-person crew'; Tags = [ordered]@{ userId = $ids.User; crewId = $ids.Crew; m1 = $ids.Members[0] } }
        )

        foreach ($set in $sessions) {
            Write-Host "`nSession: $($set.Title) ($($set.Tags.Count) tags)"
            try {
                $session = Get-Session $role.Role.Arn $set.Tags
                Write-Host "PackedPolicySize: $($session.PackedPolicySize)%"
                Write-Host 'Waiting for the policy to take effect'
                Wait-Allowed $name "USER#$($ids.User)" $session.Credentials
            } catch {
                $failed++
                Write-Host "FAIL [$($set.Title)] no checks were run: $_" -ForegroundColor Red
                continue
            }

            foreach ($check in @(Get-Checks $set.Id $ids)) {
                $reply = Invoke-Table -Table $name -Operation $check.Operation -Partition $check.Partition -Credentials $session.Credentials -Remove:$check.Remove
                $allowed = $reply.ExitCode -eq 0
                # Only AccessDeniedException is a refusal. Any other error proves nothing.
                $refused = -not $allowed -and (Get-ErrorCode $reply) -eq 'AccessDeniedException'
                $expected = if ($check.Allow) { 'allowed' } else { 'refused' }
                $line = "[$($set.Title)] $($check.Name) (expected $expected)"
                if (($check.Allow -and $allowed) -or (-not $check.Allow -and $refused)) {
                    $passed++
                    Write-Host "PASS $line" -ForegroundColor Green
                } else {
                    $failed++
                    $got = if ($allowed) { 'allowed' } else { Get-ErrorCode $reply }
                    Write-Host "FAIL $line, got $got" -ForegroundColor Red
                }
            }
        }
    } catch {
        $failed++
        Write-Host "FAIL the run stopped: $_" -ForegroundColor Red
    } finally {
        # Also runs on Ctrl+C. Nothing here may write to the pipeline, which is closed by then.
        Write-Host "`nRemoving $name"
        if ($roleAsked) {
            $gone = Remove-Resource "policy mcp-data of role $name" @('iam', 'delete-role-policy', '--role-name', $name, '--policy-name', 'mcp-data') 'NoSuchEntity'
            $clean = $gone -and $clean
            $gone = Remove-Resource "role $name" @('iam', 'delete-role', '--role-name', $name) 'NoSuchEntity'
            $clean = $gone -and $clean
        }
        if ($tableAsked) {
            $gone = Remove-Resource "table $name (region $Region)" @('dynamodb', 'delete-table', '--table-name', $name) 'ResourceNotFoundException'
            $clean = $gone -and $clean
        }
    }

    Write-Host "`n$passed passed, $failed failed"
    if ($failed -or -not $clean) { return 1 }
    return 0
}

# Dot-sourced (by the tests), this file only defines the functions.
if ($MyInvocation.InvocationName -ne '.') { exit (Invoke-RuleTest) }

