# Pester tests for mcp-data-policy.json and test-mcp-data-rule.ps1. Nothing here talks to AWS:
# the script's one AWS wrapper is mocked, and `aws` itself is replaced by a function that throws.
#   Invoke-Pester .\infrastructure\test-mcp-data-rule.Tests.ps1
# Assertions are plain `if/throw`, so they do not depend on the Pester version's `Should` syntax.

Describe 'MCP data rule' {
    BeforeAll {
        $here = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
        $policyPath = Join-Path $here 'mcp-data-policy.json'
        $scriptPath = Join-Path $here 'test-mcp-data-rule.ps1'

        function aws { throw 'a real AWS call was attempted' }
        if (Test-Path $scriptPath) { . $scriptPath -Region 'test-region' }

        function Assert($condition, $message) { if (-not $condition) { throw $message } }
        function Get-Policy { Get-Content -Raw -Path $policyPath | ConvertFrom-Json }
        function Get-Keys($statement) {
            foreach ($operator in $statement.Condition.PSObject.Properties) {
                if ($operator.Name -ne 'Null') { @($operator.Value.'dynamodb:LeadingKeys') }
            }
        }
        function Get-Allow($key) {
            @(Get-Policy).Statement | Where-Object { $_.Effect -eq 'Allow' -and (@(Get-Keys $_) -ccontains $key) }
        }
        function Get-ActionList($statement) { (@($statement.Action) | Sort-Object) -join ',' }

        # A stand-in for DynamoDB and IAM which decides requests with the policy the script attached.
        function Resolve-Value($text, $tags) {
            [regex]::Replace($text, "\$\{aws:PrincipalTag/([^,}]+)(?:,\s*'([^']*)')?\}", {
                    param($m)
                    if ($tags.ContainsKey($m.Groups[1].Value)) { $tags[$m.Groups[1].Value] } else { $m.Groups[2].Value }
                })
        }
        function Test-Statement($statement, $action, $key, $tags) {
            if (@($statement.Action) -notcontains $action) { return $false }
            if ($null -eq $key) { return $false }
            foreach ($operator in $statement.Condition.PSObject.Properties) {
                if ($operator.Name -eq 'Null') { continue }
                $values = @($operator.Value.'dynamodb:LeadingKeys') | ForEach-Object { Resolve-Value $_ $tags }
                if ($operator.Name -like '*StringLike') { $hit = @($values | Where-Object { $key -clike $_ }).Count -gt 0 }
                else { $hit = $values -ccontains $key }
                if (-not $hit) { return $false }
            }
            return $true
        }
        function Test-Allowed($action, $key, $tags) {
            $matching = @($script:fake.Policy.Statement | Where-Object { Test-Statement $_ $action $key $tags })
            if (@($matching | Where-Object { $_.Effect -eq 'Deny' }).Count) { return $false }
            return @($matching).Count -gt 0
        }

        function New-Reply($data) { @{ ExitCode = 0; Output = (ConvertTo-Json $data -Depth 10); Error = '' } }
        function New-ErrorReply($code) { @{ ExitCode = 254; Output = ''; Error = "An error occurred ($code) when calling the X operation: no" } }
        function Read-Argument($arguments, $name) {
            $at = [array]::IndexOf($arguments, $name)
            if ($at -lt 0) { return $null }
            $value = $arguments[$at + 1]
            if ($value -like 'file://*') {
                $path = $value.Substring(7)
                $script:fake.Files += $path
                return (Get-Content -Raw -Path $path | ConvertFrom-Json)
            }
            return $value
        }

        function Reset-Fake {
            $script:fake = @{
                Calls = @(); Files = @(); Policy = $null; Trust = $null; Sessions = @{}
                Caller = 'arn:aws:iam::ACCOUNT:user/tester'
                # A scriptblock given (command, action, key, tags, call number) may answer instead of the fake.
                Override = $null
            }
        }

        function Invoke-Fake($arguments, $credentials) {
            $command = "$($arguments[0]) $($arguments[1])"
            $script:fake.Calls += $command
            $tags = $null
            if ($credentials) { $tags = $script:fake.Sessions[$credentials.AccessKeyId] }

            $requests = @()
            switch ($command) {
                'dynamodb get-item' { $requests = @(, @('dynamodb:GetItem', (Read-Argument $arguments '--key').pk.S)) }
                'dynamodb delete-item' { $requests = @(, @('dynamodb:DeleteItem', (Read-Argument $arguments '--key').pk.S)) }
                'dynamodb update-item' { $requests = @(, @('dynamodb:UpdateItem', (Read-Argument $arguments '--key').pk.S)) }
                'dynamodb put-item' { $requests = @(, @('dynamodb:PutItem', (Read-Argument $arguments '--item').pk.S)) }
                'dynamodb query' { $requests = @(, @('dynamodb:Query', (Read-Argument $arguments '--expression-attribute-values').':pk'.S)) }
                'dynamodb scan' { $requests = @(, @('dynamodb:Scan', $null)) }
                'dynamodb transact-write-items' {
                    foreach ($item in @(Read-Argument $arguments '--transact-items')) {
                        if ($item.Put) { $requests += , @('dynamodb:PutItem', $item.Put.Item.pk.S) }
                        else { $requests += , @('dynamodb:DeleteItem', $item.Delete.Key.pk.S) }
                    }
                }
            }

            if ($script:fake.Override) {
                $action = if ($requests.Count) { $requests[0][0] } else { $null }
                $key = if ($requests.Count) { $requests[0][1] } else { $null }
                $answer = & $script:fake.Override $command $action $key $tags $script:fake.Calls.Count
                if ($answer) { return $answer }
            }

            if ($credentials) {
                foreach ($request in $requests) {
                    if (-not (Test-Allowed $request[0] $request[1] $tags)) { return New-ErrorReply 'AccessDeniedException' }
                }
                return New-Reply @{}
            }

            switch ($command) {
                'sts get-caller-identity' { return New-Reply @{ Arn = $script:fake.Caller; Account = 'ACCOUNT' } }
                'iam get-role' { return New-Reply @{ Role = @{ Arn = 'arn:aws:iam::ACCOUNT:role/some/path/Admin' } } }
                'dynamodb create-table' { return New-Reply @{ TableDescription = @{ TableArn = 'arn:aws:dynamodb:test-region:ACCOUNT:table/t' } } }
                'iam create-role' {
                    $script:fake.Trust = Read-Argument $arguments '--assume-role-policy-document'
                    return New-Reply @{ Role = @{ Arn = 'arn:aws:iam::ACCOUNT:role/r' } }
                }
                'iam put-role-policy' {
                    $script:fake.Policy = Read-Argument $arguments '--policy-document'
                    return New-Reply @{}
                }
                'sts assume-role' {
                    $sent = @{}
                    foreach ($tag in @(Read-Argument $arguments '--tags')) { foreach ($one in $tag) { $sent[$one.Key] = $one.Value } }
                    $id = "session$($script:fake.Sessions.Count)"
                    $script:fake.Sessions[$id] = $sent
                    return New-Reply @{ Credentials = @{ AccessKeyId = $id; SecretAccessKey = 'SECRET-VALUE'; SessionToken = 'TOKEN-VALUE' }; PackedPolicySize = 42 }
                }
                default { return New-Reply @{} }
            }
        }

        function Invoke-Run {
            $output = @(Invoke-RuleTest -Region 'test-region' 6>&1)
            @{
                Code = @($output | Where-Object { $_ -is [int] })[-1]
                Text = ($output | ForEach-Object { "$_" }) -join "`n"
            }
        }
    }

    Context 'the policy file' {
        $userKey = "USER#`${aws:PrincipalTag/userId, 'none'}"
        $crewKey = "CREW#`${aws:PrincipalTag/crewId, 'none'}"

        It 'is a 2012-10-17 policy' {
            Assert ((Get-Policy).Version -ceq '2012-10-17') 'wrong version'
        }

        It 'guards every statement with LeadingKeys and Null' {
            Assert (@((Get-Policy).Statement).Count -gt 0) 'no statements'
            foreach ($s in (Get-Policy).Statement) {
                $names = @($s.Condition.PSObject.Properties.Name)
                Assert ($s.Condition.Null.'dynamodb:LeadingKeys' -ceq 'false') 'missing Null guard'
                Assert ($s.Resource -ceq '${TableArn}') 'resource is not the table placeholder'
                if ($s.Effect -eq 'Deny') { Assert ($names -ccontains 'ForAnyValue:StringEquals') 'deny operator'; continue }
                $like = @(Get-Keys $s) -ccontains 'COND#*'
                $expected = if ($like) { 'ForAllValues:StringLike' } else { 'ForAllValues:StringEquals' }
                Assert ($names.Count -eq 2 -and $names -ccontains $expected) "wrong operator: $names"
            }
        }

        It 'grants each partition exactly its actions' {
            $expected = @{}
            $expected[$userKey] = 'dynamodb:GetItem,dynamodb:PutItem,dynamodb:Query,dynamodb:UpdateItem'
            $expected["MEMBER#`${aws:PrincipalTag/userId, 'none'}"] = 'dynamodb:GetItem'
            $expected["AISET#`${aws:PrincipalTag/userId, 'none'}"] = 'dynamodb:GetItem'
            $expected["AICALLS#`${aws:PrincipalTag/userId, 'none'}"] = 'dynamodb:UpdateItem'
            $expected['GLOBAL'] = 'dynamodb:UpdateItem'
            $expected['COND#*'] = 'dynamodb:GetItem,dynamodb:PutItem'
            $expected[$crewKey] = 'dynamodb:GetItem,dynamodb:PutItem,dynamodb:Query'
            $expected["CREWREC#`${aws:PrincipalTag/crewId, 'none'}"] = 'dynamodb:GetItem'
            foreach ($n in 1..19) { $expected["USER#`${aws:PrincipalTag/m$n, 'none'}"] = 'dynamodb:GetItem,dynamodb:Query' }

            foreach ($n in 1..19) { $expected["MEMBER#`${aws:PrincipalTag/m$n, 'none'}"] = 'dynamodb:GetItem' }

            $granted = @((Get-Policy).Statement | Where-Object { $_.Effect -eq 'Allow' } | ForEach-Object { Get-Keys $_ })
            Assert ($granted.Count -eq $expected.Count) "expected $($expected.Count) keys, found $($granted.Count)"
            foreach ($key in $expected.Keys) {
                $statements = @(Get-Allow $key)
                Assert ($statements.Count -eq 1) "$key is in $($statements.Count) statements"
                Assert ((Get-ActionList $statements[0]) -ceq $expected[$key]) "$key has $(Get-ActionList $statements[0])"
            }
        }

        It 'never allows delete, scan, batch writes or a wildcard action' {
            Assert (@((Get-Policy).Statement).Count -gt 0) 'no statements'
            foreach ($action in @((Get-Policy).Statement | ForEach-Object { $_.Action })) {
                Assert ($action -notmatch 'Delete|Scan|Batch|\*') "forbidden action $action"
            }
        }

        It 'gives every tag variable the default none' {
            $text = Get-Content -Raw -Path $policyPath
            foreach ($m in [regex]::Matches($text, '\$\{aws:[^}]*\}')) {
                Assert ($m.Value -cmatch "^\$\{aws:PrincipalTag/\w+, 'none'\}$") "no default: $($m.Value)"
            }
        }

        It 'denies every partition an unused tag would name' {
            $denied = @((Get-Policy).Statement | Where-Object { $_.Effect -eq 'Deny' } | ForEach-Object { Get-Keys $_ })
            foreach ($prefix in 'USER', 'MEMBER', 'AISET', 'AICALLS', 'CREW', 'CREWREC') {
                Assert ($denied -ccontains "$prefix#none") "$prefix#none is not denied"
            }
        }

        It 'fits the inline role policy limit with a long table ARN' {
            $arn = 'arn:aws:dynamodb:ap-southeast-2:' + ('0' * 12) + ':table/' + ('t' * 80)
            $text = (Get-Content -Raw -Path $policyPath).Replace('${TableArn}', $arn)
            $size = ($text -replace '\s', '').Length
            Assert ($size -lt 10240) "policy is $size characters"
        }
    }

    Context 'the script, with AWS mocked' {
        It 'passes every check against the real policy and removes what it made' {
            Reset-Fake
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -eq 0) "exit $($run.Code): $(($run.Text -split "`n" | Select-String 'FAIL') -join '; ')"
            Assert ($run.Text -notmatch 'FAIL ') 'a FAIL line was printed'
            Assert ($run.Text -match 'PackedPolicySize: 42%') 'no packed policy size'
            foreach ($call in 'iam delete-role-policy', 'iam delete-role', 'dynamodb delete-table', 'dynamodb transact-write-items', 'dynamodb scan') {
                Assert ($script:fake.Calls -contains $call) "$call was not called"
            }
            Assert ($run.Text -notmatch 'SECRET-VALUE|TOKEN-VALUE') 'credentials were printed'
            foreach ($file in $script:fake.Files) { Assert (-not (Test-Path $file)) "temp file left behind: $file" }
        }

        It 'sends a full crew of 21 tags and a small crew of 3' {
            Reset-Fake
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            Invoke-Run | Out-Null
            $counts = (@($script:fake.Sessions.Values | ForEach-Object { $_.Count }) | Sort-Object) -join ','
            Assert ($counts -eq '1,2,3,21') "tag counts were $counts"
        }

        It 'trusts an IAM user as it is, requiring the userId tag' {
            Reset-Fake
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            Invoke-Run | Out-Null
            $statement = @($script:fake.Trust.Statement)[0]
            Assert ($statement.Principal.AWS -ceq 'arn:aws:iam::ACCOUNT:user/tester') 'wrong principal'
            Assert ((@($statement.Action) -join ',') -ceq 'sts:AssumeRole,sts:TagSession') 'wrong actions'
            Assert ($statement.Condition.Null.'aws:RequestTag/userId' -ceq 'false') 'userId tag not required'
        }

        It 'trusts the role, with its path, behind an assumed-role caller' {
            Reset-Fake
            $script:fake.Caller = 'arn:aws:sts::ACCOUNT:assumed-role/Admin/session-name'
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            Invoke-Run | Out-Null
            Assert (@($script:fake.Trust.Statement)[0].Principal.AWS -ceq 'arn:aws:iam::ACCOUNT:role/some/path/Admin') 'wrong principal'
        }

        It 'fails when something that must be refused is allowed' {
            Reset-Fake
            $script:fake.Override = {
                param($command, $action, $key, $tags)
                if ($command -eq 'dynamodb delete-item' -and $key -like 'CREW#*') { New-Reply @{} }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            Assert ($run.Text -match 'FAIL .*delete') 'no FAIL line for the delete'
        }

        It 'counts an error other than AccessDeniedException as a FAIL, not a refusal' {
            Reset-Fake
            $script:fake.Override = {
                param($command)
                if ($command -eq 'dynamodb scan') { New-ErrorReply 'ThrottlingException' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            Assert ($run.Text -match 'FAIL .*Scan.*ThrottlingException') 'no FAIL line for the scan'
        }

        It 'waits for a new policy to take effect before checking' {
            Reset-Fake
            $script:fake.Override = {
                param($command, $action, $key, $tags, $number)
                if ($tags -and $number -lt 45) { New-ErrorReply 'AccessDeniedException' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -eq 0) "exit $($run.Code)"
        }

        It 'reports no refusal as a PASS when nothing is ever allowed' {
            Reset-Fake
            $script:fake.Override = {
                param($command, $action, $key, $tags)
                if ($tags) { New-ErrorReply 'AccessDeniedException' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            Assert ($run.Text -notmatch 'PASS ') 'something passed'
            Assert ($script:fake.Calls -contains 'iam delete-role') 'role not removed'
        }

        It 'wants five successes in a row before it trusts a session' {
            Reset-Fake
            # What the first session's waiting reads get, before everything works.
            $script:fake.Canary = 0
            $script:fake.Settled = $false
            $script:fake.Override = {
                param($command, $action, $key, $tags)
                if (-not $tags -or $script:fake.Settled) { return }
                if ($command -ne 'dynamodb get-item' -or $key -ceq 'USER#none') { $script:fake.Settled = $true; return }
                $script:fake.Canary++
                $pattern = 'allow', 'deny', 'allow', 'allow', 'allow', 'allow', 'deny'
                if ($pattern[$script:fake.Canary - 1] -eq 'deny') { New-ErrorReply 'AccessDeniedException' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -eq 0) "exit $($run.Code)"
            Assert ($script:fake.Canary -eq 12) "$($script:fake.Canary) reads before the checks, expected 12"
        }

        It 'tries again when the new role cannot be assumed yet' {
            Reset-Fake
            $script:fake.Refusals = 3
            $script:fake.Sleeps = @()
            $script:fake.Override = {
                param($command)
                if ($command -eq 'sts assume-role' -and $script:fake.Refusals -gt 0) {
                    $script:fake.Refusals--
                    New-ErrorReply 'AccessDenied'
                }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep { $script:fake.Sleeps += $Seconds }
            $run = Invoke-Run
            Assert ($run.Code -eq 0) "exit $($run.Code)"
            Assert (@($script:fake.Calls | Where-Object { $_ -eq 'sts assume-role' }).Count -eq 7) 'expected 3 refusals and 4 sessions'
            Assert (@($script:fake.Sleeps | Where-Object { $_ -eq 5 }).Count -eq 3) 'expected a wait after each refusal'
        }

        It 'gives up on a role after 24 attempts, fails and cleans up' {
            Reset-Fake
            $script:fake.Override = {
                param($command)
                if ($command -eq 'sts assume-role') { New-ErrorReply 'AccessDenied' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            $attempts = @($script:fake.Calls | Where-Object { $_ -eq 'sts assume-role' }).Count
            Assert ($attempts -eq 4 * 24) "$attempts attempts for 4 sessions"
            Assert ($run.Text -notmatch 'PASS ') 'something passed'
            Assert ($script:fake.Calls -contains 'iam delete-role') 'role not removed'
        }

        It 'refuses the root user before creating anything' {
            Reset-Fake
            $script:fake.Caller = 'arn:aws:iam::ACCOUNT:root'
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            Assert ($run.Text -match 'sign in as an IAM user or role') 'no reason given'
            foreach ($call in 'dynamodb create-table', 'iam create-role') {
                Assert ($script:fake.Calls -notcontains $call) "$call was called"
            }
        }

        It 'cleans up after a failure in the middle of setup' {
            Reset-Fake
            $script:fake.Override = {
                param($command)
                if ($command -eq 'iam put-role-policy') { New-ErrorReply 'MalformedPolicyDocument' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            foreach ($call in 'iam delete-role-policy', 'iam delete-role', 'dynamodb delete-table') {
                Assert ($script:fake.Calls -contains $call) "$call was not called"
            }
            foreach ($file in $script:fake.Files) { Assert (-not (Test-Path $file)) "temp file left behind: $file" }
        }

        It 'cleans up when the wrapper throws' {
            Reset-Fake
            $script:fake.Override = {
                param($command)
                if ($command -eq 'sts assume-role') { throw 'interrupted' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            Assert ($script:fake.Calls -contains 'dynamodb delete-table') 'table not removed'
            Assert ($script:fake.Calls -contains 'iam delete-role') 'role not removed'
        }

        It 'says what is left behind, and fails, when a removal fails' {
            Reset-Fake
            $script:fake.Override = {
                param($command)
                if ($command -eq 'iam delete-role') { New-ErrorReply 'DeleteConflict' }
            }
            Mock Invoke-Aws { Invoke-Fake $Arguments $Credentials }
            Mock Start-Sleep {}
            $run = Invoke-Run
            Assert ($run.Code -ne 0) 'exit code was 0'
            Assert ($run.Text -match 'CLEANUP FAILED.*role mcp-ruletest-[0-9a-f]{8}') 'no loud report with the name'
            Assert ($script:fake.Calls -contains 'dynamodb delete-table') 'table removal was skipped'
        }
    }

    Context 'the AWS wrapper' {
        It 'gives session credentials to that call only, without a profile' {
            $before = $env:AWS_ACCESS_KEY_ID
            $env:AWS_ACCESS_KEY_ID = 'outer'
            function aws {
                $script:seen = @{ Key = $env:AWS_ACCESS_KEY_ID; Arguments = $args -join ' ' }
                $global:LASTEXITCODE = 0
                '{}'
            }
            $script:AwsRegion = 'test-region'
            $script:AwsProfileName = 'someone'
            try {
                $reply = Invoke-Aws -Arguments @('sts', 'get-caller-identity') -Credentials @{ AccessKeyId = 'inner'; SecretAccessKey = 's'; SessionToken = 't' }
                Assert ($reply.ExitCode -eq 0) 'exit code'
                Assert ($script:seen.Key -eq 'inner') 'session key not set'
                Assert ($script:seen.Arguments -notmatch '--profile') 'profile would override the session'
                Assert ($env:AWS_ACCESS_KEY_ID -eq 'outer') 'environment not restored'
                Assert (-not $env:AWS_SESSION_TOKEN) 'session token left behind'
                Invoke-Aws -Arguments @('sts', 'get-caller-identity') | Out-Null
                Assert ($script:seen.Arguments -match '--profile someone') 'profile not used'
                Assert ($script:seen.Arguments -match '--region test-region') 'region not used'
            } finally {
                $env:AWS_ACCESS_KEY_ID = $before
                $script:AwsProfileName = $null
            }
        }

        It 'reads the error of a failed native command, even when errors stop the caller' {
            function aws { cmd /c 'echo An error occurred (AccessDeniedException) when calling: no 1>&2& exit 254' }
            $ErrorActionPreference = 'Stop'
            $reply = Invoke-Aws -Arguments @('dynamodb', 'scan')
            Assert ($reply.ExitCode -eq 254) "exit code $($reply.ExitCode)"
            Assert ((Get-ErrorCode $reply) -ceq 'AccessDeniedException') "error: $($reply.Error)"
            Assert (-not $reply.Output) "output: $($reply.Output)"
        }
    }
}
