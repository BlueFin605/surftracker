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

    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(e => e.GetString() ?? "").ToArray();

    [Fact]
    public void EveryRouteNeedsALogin()
    {
        var routes = Properties(Synth(Shared), "AWS::ApiGatewayV2::Route");
        Assert.Equal(
            ["DELETE /{proxy+}", "GET /{proxy+}", "PATCH /{proxy+}", "POST /{proxy+}"],
            routes.Select(r => r.GetProperty("RouteKey").GetString()).Order());
        Assert.All(routes, r => Assert.Equal("JWT", r.GetProperty("AuthorizationType").GetString()));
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
        var statement = Assert.Single(Properties(Synth(Shared), "AWS::IAM::Policy")).GetProperty("PolicyDocument").GetProperty("Statement");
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
