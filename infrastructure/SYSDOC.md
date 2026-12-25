# Infrastructure: surftracker

What this is: one CDK stack, `Surftracker-<environment>`, with everything the app runs on.

Built with: C# on .NET 10, AWS CDK v2, xUnit with CDK assertions.

## Where things are

- `cdk.json`: how the CDK runs the app.
- `src/Infrastructure/Program.cs`: the entry point.
- `src/Infrastructure/SurftrackerConfig.cs`: reads the deployment settings.
- `src/Infrastructure/Stacks/SurftrackerStack.cs`: the stack.
- `test/Infrastructure.Tests/`: tests on the generated template.

## What the stack holds

- A DynamoDB table and the API Lambda, with a one-month log group.
- An HTTP API on `api.<domain>`. Every route needs a token, and calls are throttled.
- A Cognito app client, in an existing user pool when the settings name one, otherwise in a pool of its own.
- A private S3 bucket behind CloudFront for the website, and the DNS records.
- Alarms for Lambda errors and API server errors, and a metric for failed condition lookups.

The website's `us-east-1` certificate is made outside the stack and passed in.
