# Infrastructure: surftracker

What this is: one CDK stack, `Surftracker-<environment>`, with everything the app runs on.

Built with: C# on .NET 10, AWS CDK v2, xUnit with CDK assertions.

## Where things are

- `cdk.json`: how the CDK runs the app.
- `src/Infrastructure/Program.cs`: the entry point.
- `src/Infrastructure/SurftrackerConfig.cs`: reads the deployment settings.
- `src/Infrastructure/Stacks/SurftrackerStack.cs`: the stack.
- `test/Infrastructure.Tests/`: tests on the generated template.
- `mcp-data-policy.json`: the policy of the MCP server's data role, keeping each person to their own records and their crew's. The one copy: the stack builds both data roles from it, putting the table's ARN in place of `${TableArn}`; the read role drops the writes to a person's and a crew's records. Its last statement denies the `#none` partitions that unused session tags resolve to. `UpdateItem` lets the server lower or reset the `AICALLS#` and `GLOBAL` counters, so the policy does not protect those limits.
- `test-mcp-data-rule.ps1 -Region <region> [-Profile <profile>]`: run by hand; checks that policy on a throwaway table and role in your AWS account, then removes them.
- `test-mcp-data-rule.Tests.ps1`: `Invoke-Pester` tests of the policy and the script, with AWS mocked.

## What the stack holds

- A DynamoDB table and the API Lambda, with a one-month log group.
- An HTTP API on `api.<domain>`. Every route of the web API needs a token, and calls are throttled.
- With a shared user pool only: the MCP Lambda (`/mcp` and its sign-in metadata), its log group, a role with no access to the table, and the two data roles it may assume. Those routes have no gateway authorizer and a tighter throttle of their own.
- A Cognito app client, in an existing user pool when the settings name one, otherwise in a pool of its own.
- A private S3 bucket behind CloudFront for the website, and the DNS records.
- Alarms for Lambda errors and API server errors, and a metric for failed condition lookups.

The website's `us-east-1` certificate is made outside the stack and passed in.
