using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Amazon.CDK;
using Amazon.CDK.AWS.CertificateManager;
using Amazon.CDK.Assertions;
using Infrastructure.Stacks;
using Xunit;

namespace Infrastructure.Tests;

public sealed class SurftrackerStackTests : IDisposable
{
    private static readonly SharedIdentity Shared = new("ap-southeast-2_EXAMPLE", "auth.example.com");
    private readonly DirectoryInfo _temp = Directory.CreateTempSubdirectory("surftracker-cdk-");

    public void Dispose() => _temp.Delete(recursive: true);

    private Template Synth(SharedIdentity? identity)
    {
        File.WriteAllText(Path.Combine(_temp.FullName, "index.js"), "exports.handler = async () => ({});");
        var config = new SurftrackerConfig
        {
            Domain = "surftracker.example.com",
            HostedZoneId = "Z0000000000EXAMPLE",
            Identity = identity,
            ApiCodePath = _temp.FullName,
            McpCodePath = _temp.FullName,
        };
        var app = new App();
        var certificate = Certificate.FromCertificateArn(app, "Cert", "arn:aws:acm:us-east-1:123456789012:certificate/00000000-0000-0000-0000-000000000000");
        var env = new Amazon.CDK.Environment { Account = "123456789012", Region = config.Region };
        return Template.FromStack(new SurftrackerStack(app, "Surftracker", new StackProps { Env = env }, config, certificate));
    }

    private static List<JsonElement> Properties(Template template, string type) =>
        JsonDocument.Parse(JsonSerializer.Serialize(template.ToJSON())).RootElement.GetProperty("Resources").EnumerateObject()
            .Where(r => r.Value.GetProperty("Type").GetString() == type)
            .Select(r => r.Value.GetProperty("Properties"))
            .ToList();

    private static Dictionary<string, JsonElement> Resources(Template template, string type) =>
        JsonDocument.Parse(JsonSerializer.Serialize(template.ToJSON())).RootElement.GetProperty("Resources").EnumerateObject()
            .Where(r => r.Value.GetProperty("Type").GetString() == type)
            .ToDictionary(r => r.Name, r => r.Value);

    private static readonly string[] McpRoutes =
        ["DELETE /mcp", "GET /.well-known/oauth-protected-resource/mcp", "GET /mcp", "POST /mcp"];

    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(e => e.GetString() ?? "").ToArray();

    [Fact]
    public void EveryRouteNeedsALogin_ExceptTheMcpServerAndItsMetadata()
    {
        var routes = Properties(Synth(Shared), "AWS::ApiGatewayV2::Route").ToDictionary(r => r.GetProperty("RouteKey").GetString()!);
        Assert.Equal(
            ["DELETE /{proxy+}", "GET /{proxy+}", "PATCH /{proxy+}", "POST /{proxy+}"],
            routes.Keys.Except(McpRoutes).Order());
        Assert.All(routes.Where(r => !McpRoutes.Contains(r.Key)), r => Assert.Equal("JWT", r.Value.GetProperty("AuthorizationType").GetString()));
        // The function checks these tokens itself, so that its 401 can say where to sign in.
        Assert.All(McpRoutes, key => Assert.Equal("NONE", routes[key].GetProperty("AuthorizationType").GetString()));
    }

    [Fact]
    public void TheWebApiAcceptsOnlyTheWebsitesTokens()
    {
        var template = Synth(Shared);
        var authorizer = Assert.Single(Properties(template, "AWS::ApiGatewayV2::Authorizer"));
        var audience = Assert.Single(authorizer.GetProperty("JwtConfiguration").GetProperty("Audience").EnumerateArray());
        // An assistant's token names the /mcp address as its audience, which is never the website's client.
        Assert.Equal(Assert.Single(Resources(template, "AWS::Cognito::UserPoolClient")).Key, audience.GetProperty("Ref").GetString());
    }

    [Fact]
    public void TheMcpRoutesAloneAreThrottledHarder()
    {
        var template = Synth(Shared);
        var stage = Assert.Single(Resources(template, "AWS::ApiGatewayV2::Stage")).Value;
        var settings = stage.GetProperty("Properties").GetProperty("RouteSettings");
        Assert.Equal(McpRoutes, settings.EnumerateObject().Select(r => r.Name).Order(StringComparer.Ordinal));
        Assert.All(settings.EnumerateObject(), r => Assert.Equal(
            (10, 20), (r.Value.GetProperty("ThrottlingRateLimit").GetInt32(), r.Value.GetProperty("ThrottlingBurstLimit").GetInt32())));
        // CloudFormation refuses settings for a route it has not made yet.
        var routes = Resources(template, "AWS::ApiGatewayV2::Route")
            .Where(r => McpRoutes.Contains(r.Value.GetProperty("Properties").GetProperty("RouteKey").GetString()))
            .Select(r => r.Key);
        Assert.Empty(routes.Except(Strings(stage.GetProperty("DependsOn"))));
    }

    [Fact]
    public void TheMcpFunctionIsItsOwn_AndItsRoleCanReachNoData()
    {
        var template = Synth(Shared);
        var functions = Resources(template, "AWS::Lambda::Function").Values.Select(f => f.GetProperty("Properties")).ToList();
        var mcp = Assert.Single(functions, f => f.GetProperty("FunctionName").GetString() == "surftracker-mcp-production");
        Assert.Equal(["arm64"], Strings(mcp.GetProperty("Architectures")));
        Assert.Equal((512, 28), (mcp.GetProperty("MemorySize").GetInt32(), mcp.GetProperty("Timeout").GetInt32()));

        var variables = mcp.GetProperty("Environment").GetProperty("Variables");
        var named = variables.EnumerateObject().Where(v => v.Value.ValueKind == JsonValueKind.String);
        Assert.Equal(["DATA_ROLE_ARN", "READ_ROLE_ARN", "TABLE_NAME"], variables.EnumerateObject().Except(named).Select(v => v.Name).Order());
        Assert.Equal(
            new Dictionary<string, string>
            {
                ["ISSUER"] = "https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_EXAMPLE",
                ["RESOURCE"] = "https://api.surftracker.example.com/mcp",
                ["SCOPE"] = "https://api.surftracker.example.com/mcp/access",
            },
            named.ToDictionary(v => v.Name, v => v.Value.GetString()!));

        // Beside its logs, its role may only assume the two data roles.
        var roleId = mcp.GetProperty("Role").GetProperty("Fn::GetAtt")[0].GetString()!;
        var role = Resources(template, "AWS::IAM::Role")[roleId].GetProperty("Properties");
        Assert.Contains("AWSLambdaBasicExecutionRole", Assert.Single(role.GetProperty("ManagedPolicyArns").EnumerateArray()).GetRawText());
        Assert.False(role.TryGetProperty("Policies", out _));
        var own = Assert.Single(Properties(template, "AWS::IAM::Policy"), p => p.GetProperty("Roles").GetRawText().Contains(roleId));
        var statements = own.GetProperty("PolicyDocument").GetProperty("Statement").EnumerateArray().ToList();
        Assert.Equal(2, statements.Count);
        Assert.All(statements, s => Assert.Equal(["sts:AssumeRole", "sts:TagSession"], Strings(s.GetProperty("Action"))));
        var dataRoles = new[] { DataRole(template, "surftracker-mcp-data-production").Id, DataRole(template, "surftracker-mcp-read-production").Id };
        Assert.All(dataRoles, id => Assert.Contains(statements, s => s.GetProperty("Resource").GetRawText().Contains(id)));

        var logs = Assert.Single(Properties(template, "AWS::Logs::LogGroup"), l => l.GetProperty("LogGroupName").GetString() == "/aws/lambda/surftracker-mcp-production");
        Assert.Equal(30, logs.GetProperty("RetentionInDays").GetInt32());
    }

    private static (string Id, JsonElement Properties) DataRole(Template template, string name)
    {
        var role = Assert.Single(Resources(template, "AWS::IAM::Role"),
            r => r.Value.GetProperty("Properties").TryGetProperty("RoleName", out var n) && n.GetString() == name);
        return (role.Key, role.Value.GetProperty("Properties"));
    }

    private static List<JsonElement> DataStatements(Template template, string name) =>
        Assert.Single(DataRole(template, name).Properties.GetProperty("Policies").EnumerateArray())
            .GetProperty("PolicyDocument").GetProperty("Statement").EnumerateArray().ToList();

    private static string[] Actions(JsonElement statement) =>
        statement.GetProperty("Action").ValueKind == JsonValueKind.String ? [statement.GetProperty("Action").GetString()!] : Strings(statement.GetProperty("Action"));

    [Theory]
    [InlineData("surftracker-mcp-data-production")]
    [InlineData("surftracker-mcp-read-production")]
    public void ADataRoleOpensOnlyTheKeysItsTagsName_AndNeverScans(string name)
    {
        var template = Synth(Shared);
        var statements = DataStatements(template, name);
        Assert.All(statements, s =>
        {
            Assert.Contains("dynamodb:LeadingKeys", s.GetProperty("Condition").GetRawText());
            Assert.DoesNotContain(Actions(s), a => a.Contains('*') || a.Contains("Scan") || a.Contains("Delete") || a.Contains("Batch"));
            // The table and no other.
            Assert.Contains("DataTable", s.GetProperty("Resource").GetRawText());
        });
        var trust = DataRole(template, name).Properties.GetProperty("AssumeRolePolicyDocument").GetRawText();
        Assert.Contains("sts:TagSession", trust);
        Assert.Contains("aws:RequestTag/userId", trust);
        Assert.Contains("McpFunctionServiceRole", trust);
    }

    [Fact]
    public void TheReadRoleCannotWriteAPersonsOrACrewsRecords()
    {
        var template = Synth(Shared);
        var write = new[] { "dynamodb:PutItem", "dynamodb:UpdateItem" };
        string[] Writers(string name) => DataStatements(template, name)
            .Where(s => s.GetProperty("Effect").GetString() == "Allow" && Actions(s).Intersect(write).Any())
            .Select(s => s.GetProperty("Sid").GetString()!).Order().ToArray();
        Assert.Equal(["AppCounter", "CrewPlaces", "ForecastCache", "OwnCallCounts", "OwnRecords"], Writers("surftracker-mcp-data-production"));
        Assert.Equal(["AppCounter", "ForecastCache", "OwnCallCounts"], Writers("surftracker-mcp-read-production"));
    }

    [Fact]
    public void WithoutASharedLogin_ThereIsNoMcpServer()
    {
        // Only the shared pool's stack registers the /mcp address, so no assistant could sign in to this one.
        var template = Synth(identity: null);
        template.ResourceCountIs("AWS::Lambda::Function", 1);
        template.ResourceCountIs("AWS::ApiGatewayV2::Route", 4);
    }

    [Fact]
    public void OnlyTheWebsiteMayCallTheApi_AndCallsAreThrottled()
    {
        var template = Synth(Shared);
        var api = Assert.Single(Properties(template, "AWS::ApiGatewayV2::Api"));
        Assert.Equal(["https://surftracker.example.com"], Strings(api.GetProperty("CorsConfiguration").GetProperty("AllowOrigins")));
        Assert.True(api.GetProperty("DisableExecuteApiEndpoint").GetBoolean());
        var limits = Assert.Single(Properties(template, "AWS::ApiGatewayV2::Stage")).GetProperty("DefaultRouteSettings");
        Assert.Equal((20, 40), (limits.GetProperty("ThrottlingRateLimit").GetInt32(), limits.GetProperty("ThrottlingBurstLimit").GetInt32()));
    }

    [Fact]
    public void SharedLogin_AddsAClientToThePool_AndCreatesNoPool()
    {
        var template = Synth(Shared);
        template.ResourceCountIs("AWS::Cognito::UserPool", 0);
        template.ResourceCountIs("AWS::Cognito::UserPoolDomain", 0);
        var client = Assert.Single(Properties(template, "AWS::Cognito::UserPoolClient"));
        Assert.Equal(Shared.PoolId, client.GetProperty("UserPoolId").GetString());
        Assert.False(client.GetProperty("GenerateSecret").GetBoolean());
        Assert.Equal(["https://surftracker.example.com/callback"], Strings(client.GetProperty("CallbackURLs")));
        Assert.Equal(["code"], Strings(client.GetProperty("AllowedOAuthFlows")));
        Assert.Equal(["COGNITO", "Google"], Strings(client.GetProperty("SupportedIdentityProviders")));
        template.HasOutput("AuthDomain", new Dictionary<string, object> { ["Value"] = Shared.Domain });
    }

    [Fact]
    public void WithoutASharedLogin_CreatesItsOwnPoolWithOpenSignUp()
    {
        var template = Synth(identity: null);
        template.ResourceCountIs("AWS::Cognito::UserPoolDomain", 1);
        var pool = Assert.Single(Properties(template, "AWS::Cognito::UserPool"));
        Assert.False(pool.GetProperty("AdminCreateUserConfig").GetProperty("AllowAdminCreateUserOnly").GetBoolean());
    }

    [Fact]
    public void TheTableIsKept_ExpiresOldLookups_AndIsPayPerRequest()
    {
        Synth(Shared).HasResource("AWS::DynamoDB::Table", Match.ObjectLike(new Dictionary<string, object>
        {
            ["DeletionPolicy"] = "Retain",
            ["Properties"] = Match.ObjectLike(new Dictionary<string, object>
            {
                ["BillingMode"] = "PAY_PER_REQUEST",
                ["TimeToLiveSpecification"] = new Dictionary<string, object> { ["AttributeName"] = "ttl", ["Enabled"] = true },
                ["PointInTimeRecoverySpecification"] = Match.ObjectLike(new Dictionary<string, object> { ["PointInTimeRecoveryEnabled"] = true }),
            }),
        }));
    }

    [Fact]
    public void TheFunctionCanOnlyReadAndWriteItems()
    {
        // The web API: without a shared pool there is no MCP server, so this is the only policy.
        var statement = Assert.Single(Properties(Synth(null), "AWS::IAM::Policy")).GetProperty("PolicyDocument").GetProperty("Statement");
        Assert.Equal(
            ["dynamodb:DeleteItem", "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:UpdateItem"],
            Strings(Assert.Single(statement.EnumerateArray()).GetProperty("Action")).Order());
    }

    [Fact]
    public void TheBucketIsPrivate()
    {
        var access = Assert.Single(Properties(Synth(Shared), "AWS::S3::Bucket")).GetProperty("PublicAccessBlockConfiguration");
        Assert.All(access.EnumerateObject(), setting => Assert.True(setting.Value.GetBoolean(), setting.Name));
        Assert.Equal(4, access.EnumerateObject().Count());
    }

    [Fact]
    public void FailuresCanBeSeen()
    {
        var template = Synth(Shared);
        var filter = Assert.Single(Properties(template, "AWS::Logs::MetricFilter"));
        Assert.Equal("{ $.evt = \"conditions_lookup_failed\" }", filter.GetProperty("FilterPattern").GetString());
        Assert.Equal(["5xx", "Errors"], Properties(template, "AWS::CloudWatch::Alarm").Select(a => a.GetProperty("MetricName").GetString()).Order(StringComparer.Ordinal));
    }

    private SurftrackerConfig Load(string json, string? poolId = null, string? domain = null)
    {
        var path = Path.Combine(_temp.FullName, "config.json");
        File.WriteAllText(path, json);
        return SurftrackerConfig.Load(path, poolId, domain);
    }

    [Fact]
    public void Config_ReadsTheFile_AndTheCommandLineWins()
    {
        const string json = """{ "surftracker": { "domain": "s.example.com", "identity": { "userPoolId": "file", "domain": "file.example.com" } } }""";
        Assert.Equal(new SharedIdentity("file", "file.example.com"), Load(json).Identity);
        Assert.Equal(new SharedIdentity("given", "given.example.com"), Load(json, "given", "given.example.com").Identity);
    }

    [Theory]
    [InlineData("""{ "other": {} }""", "surftracker")]
    [InlineData("""{ "surftracker": {} }""", "domain")]
    [InlineData("""{ "surftracker": { "domain": "s.example.com", "identity": { "userPoolId": "x" } } }""", "both")]
    public void Config_RefusesMissingSettings(string json, string expected)
    {
        Assert.Contains(expected, Assert.Throws<InvalidOperationException>(() => Load(json)).Message);
    }
}
