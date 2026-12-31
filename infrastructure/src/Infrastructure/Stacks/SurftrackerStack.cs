using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Amazon.CDK;
using Amazon.CDK.AWS.CertificateManager;
using Amazon.CDK.AWS.CloudFront;
using Amazon.CDK.AWS.CloudFront.Origins;
using Amazon.CDK.AWS.CloudWatch;
using Amazon.CDK.AWS.Cognito;
using Amazon.CDK.AWS.DynamoDB;
using Amazon.CDK.AWS.IAM;
using Amazon.CDK.AWS.Lambda;
using Amazon.CDK.AWS.Logs;
using Amazon.CDK.AWS.Route53;
using Amazon.CDK.AWS.Route53.Targets;
using Amazon.CDK.AWS.S3;
using Amazon.CDK.AwsApigatewayv2Authorizers;
using Amazon.CDK.AwsApigatewayv2Integrations;
using Constructs;
using Apigw = Amazon.CDK.AWS.Apigatewayv2;
using Attribute = Amazon.CDK.AWS.DynamoDB.Attribute;
using Distribution = Amazon.CDK.AWS.CloudFront.Distribution;
using LambdaFunction = Amazon.CDK.AWS.Lambda.Function;
using LambdaFunctionProps = Amazon.CDK.AWS.Lambda.FunctionProps;

namespace Infrastructure.Stacks;

/// <summary>The whole of surftracker: data, login client, API, website and DNS. See infrastructure/SYSDOC.md.</summary>
public class SurftrackerStack : Stack
{
    private readonly SurftrackerConfig _config;
    private readonly string _origin;
    private readonly IHostedZone _zone;

    public SurftrackerStack(Construct scope, string id, IStackProps props, SurftrackerConfig config, ICertificate globalCertificate)
        : base(scope, id, props)
    {
        _config = config;
        _origin = $"https://{config.Domain}";
        _zone = string.IsNullOrWhiteSpace(config.HostedZoneId)
            ? HostedZone.FromLookup(this, "Zone", new HostedZoneProviderProps { DomainName = config.ZoneName })
            : HostedZone.FromHostedZoneAttributes(this, "Zone", new HostedZoneAttributes { HostedZoneId = config.HostedZoneId, ZoneName = config.ZoneName });

        var table = CreateTable();
        var (pool, client, authDomain) = CreateLogin();
        var function = CreateFunction(table);
        CreateApi(function, table, pool, client);
        var (bucket, distribution) = CreateWebsite(globalCertificate);

        // Read by the deploy script and workflow in the Home repo.
        Output("TableName", table.TableName);
        Output("UserPoolId", pool.UserPoolId);
        Output("UserPoolClientId", client.UserPoolClientId);
        Output("AuthDomain", authDomain);
        Output("ApiUrl", $"https://{config.ApiDomain}");
        Output("SpaBucketName", bucket.BucketName);
        Output("DistributionId", distribution.DistributionId);
    }

    private Table CreateTable() => new(this, "DataTable", new TableProps
    {
        TableName = _config.Name("data"),
        PartitionKey = new Attribute { Name = "pk", Type = AttributeType.STRING },
        SortKey = new Attribute { Name = "sk", Type = AttributeType.STRING },
        BillingMode = BillingMode.PAY_PER_REQUEST,
        TimeToLiveAttribute = "ttl",
        PointInTimeRecoverySpecification = new PointInTimeRecoverySpecification { PointInTimeRecoveryEnabled = true },
        RemovalPolicy = RemovalPolicy.RETAIN,
    });

    private (IUserPool Pool, UserPoolClient Client, string AuthDomain) CreateLogin()
    {
        IUserPool pool;
        string authDomain;
        var providers = new List<UserPoolClientIdentityProvider> { UserPoolClientIdentityProvider.COGNITO };

        if (_config.Identity is { } shared)
        {
            // The shared pool, its login page and its Google sign-in all belong to another stack.
            pool = UserPool.FromUserPoolId(this, "UserPool", shared.PoolId);
            authDomain = shared.Domain;
            providers.Add(UserPoolClientIdentityProvider.GOOGLE);
        }
        else
        {
            var own = new UserPool(this, "UserPool", new UserPoolProps
            {
                UserPoolName = _config.Name("users"),
                SelfSignUpEnabled = true,
                SignInAliases = new SignInAliases { Email = true },
                AutoVerify = new AutoVerifiedAttrs { Email = true },
                AccountRecovery = AccountRecovery.EMAIL_ONLY,
                PasswordPolicy = new PasswordPolicy { MinLength = 12, RequireLowercase = true, RequireUppercase = true, RequireDigits = true, RequireSymbols = false },
                RemovalPolicy = RemovalPolicy.RETAIN,
            });
            var prefix = _config.Name("auth");
            own.AddDomain("AuthDomain", new UserPoolDomainOptions { CognitoDomain = new CognitoDomainOptions { DomainPrefix = prefix } });
            pool = own;
            authDomain = $"{prefix}.auth.{_config.Region}.amazoncognito.com";
        }

        var client = pool.AddClient("WebClient", new UserPoolClientOptions
        {
            UserPoolClientName = _config.Name("web"),
            GenerateSecret = false, // A browser cannot keep one: sign-in uses PKCE instead.
            PreventUserExistenceErrors = true,
            OAuth = new OAuthSettings
            {
                Flows = new OAuthFlows { AuthorizationCodeGrant = true },
                Scopes = [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
                CallbackUrls = [$"{_origin}/callback"],
                LogoutUrls = [$"{_origin}/"],
            },
            SupportedIdentityProviders = [.. providers],
        });
        return (pool, client, authDomain);
    }

    private LambdaFunction CreateFunction(Table table)
    {
        var logs = new LogGroup(this, "ApiLogs", new LogGroupProps
        {
            LogGroupName = $"/aws/lambda/{_config.Name("api")}",
            Retention = RetentionDays.ONE_MONTH,
            RemovalPolicy = RemovalPolicy.DESTROY,
        });
        var function = new LambdaFunction(this, "ApiFunction", new LambdaFunctionProps
        {
            FunctionName = _config.Name("api"),
            Runtime = Runtime.NODEJS_24_X,
            Architecture = Architecture.ARM_64,
            Handler = "index.handler",
            Code = Code.FromAsset(_config.ApiCodePath),
            MemorySize = 512,
            Timeout = Duration.Seconds(29),
            LogGroup = logs,
            Environment = new Dictionary<string, string> { ["TABLE_NAME"] = table.TableName },
        });
        // Only what backend/src/db.ts uses. No Scan: one person's request never needs to read across everyone's data.
        table.Grant(function, "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:UpdateItem");

        // Written by backend/src/conditions/lookup.ts for every failed request to Open-Meteo.
        logs.AddMetricFilter("ConditionsLookupFailed", new MetricFilterOptions
        {
            FilterPattern = FilterPattern.StringValue("$.evt", "=", "conditions_lookup_failed"),
            MetricNamespace = _config.Name("app"),
            MetricName = "ConditionsLookupFailed",
            MetricValue = "1",
            DefaultValue = 0,
        });
        Alarm("ApiErrorsAlarm", "api-errors", "The API function crashed or timed out.", function.MetricErrors(FiveMinuteSum()));
        return function;
    }

    private void CreateApi(LambdaFunction function, Table table, IUserPool pool, UserPoolClient client)
    {
        var domain = new Apigw.DomainName(this, "ApiDomain", new Apigw.DomainNameProps
        {
            DomainName = _config.ApiDomain,
            Certificate = new Certificate(this, "ApiCert", new CertificateProps
            {
                DomainName = _config.ApiDomain,
                Validation = CertificateValidation.FromDns(_zone),
            }),
        });
        var api = new Apigw.HttpApi(this, "HttpApi", new Apigw.HttpApiProps
        {
            ApiName = _config.Name("api"),
            DefaultDomainMapping = new Apigw.DomainMappingOptions { DomainName = domain },
            // The custom domain is the only way in, so the address the browser is told about is the one that works.
            DisableExecuteApiEndpoint = true,
            CorsPreflight = new Apigw.CorsPreflightOptions
            {
                AllowOrigins = [_origin],
                AllowHeaders = ["Authorization", "Content-Type"],
                AllowMethods = [Apigw.CorsHttpMethod.GET, Apigw.CorsHttpMethod.POST, Apigw.CorsHttpMethod.PATCH, Apigw.CorsHttpMethod.DELETE],
                MaxAge = Duration.Hours(1),
            },
        });
        // The HttpApi construct has no throttle option, so set it on the stage beneath.
        var stage = (Apigw.CfnStage)api.DefaultStage!.Node.DefaultChild!;
        stage.DefaultRouteSettings = new Apigw.CfnStage.RouteSettingsProperty
        {
            ThrottlingRateLimit = 20,
            ThrottlingBurstLimit = 40,
        };
        // No $default, ANY or OPTIONS route: with the authorizer it would refuse the browser's unsigned preflight request,
        // which API Gateway otherwise answers itself from the settings above.
        api.AddRoutes(new Apigw.AddRoutesOptions
        {
            Path = "/{proxy+}",
            Methods = [Apigw.HttpMethod.GET, Apigw.HttpMethod.POST, Apigw.HttpMethod.PATCH, Apigw.HttpMethod.DELETE],
            Integration = new HttpLambdaIntegration("ProxyIntegration", function),
            Authorizer = new HttpUserPoolAuthorizer("JwtAuthorizer", pool, new HttpUserPoolAuthorizerProps { UserPoolClients = [client] }),
        });

        // Only the shared pool's stack registers this app's /mcp address, so without it no assistant could sign in.
        if (_config.Identity is { } shared) AddMcpServer(api, stage, table, shared);

        // The function answers its own failures with a 500, which its error count does not include.
        Alarm("ApiServerErrorsAlarm", "api-5xx", "The API answered with a server error.", api.MetricServerError(FiveMinuteSum()));

        _ = new ARecord(this, "ApiAlias", new ARecordProps
        {
            Zone = _zone,
            RecordName = _config.ApiDomain + ".",
            Target = RecordTarget.FromAlias(new ApiGatewayv2DomainProperties(domain.RegionalDomainName, domain.RegionalHostedZoneId)),
        });
    }

    /// <summary>
    /// The server AI assistants talk to. It has its own function and role, with no access to the table, and checks
    /// tokens itself: a refusal has to say where to sign in, which a gateway authorizer cannot.
    /// </summary>
    private void AddMcpServer(Apigw.HttpApi api, Apigw.CfnStage stage, Table table, SharedIdentity identity)
    {
        var resource = $"https://{_config.ApiDomain}/mcp";
        var function = new LambdaFunction(this, "McpFunction", new LambdaFunctionProps
        {
            FunctionName = _config.Name("mcp"),
            Runtime = Runtime.NODEJS_24_X,
            Architecture = Architecture.ARM_64,
            Handler = "index.handler",
            Code = Code.FromAsset(_config.McpCodePath),
            MemorySize = 512,
            Timeout = Duration.Seconds(28),
            LogGroup = new LogGroup(this, "McpLogs", new LogGroupProps
            {
                LogGroupName = $"/aws/lambda/{_config.Name("mcp")}",
                Retention = RetentionDays.ONE_MONTH,
                RemovalPolicy = RemovalPolicy.DESTROY,
            }),
            Environment = new Dictionary<string, string>
            {
                ["ISSUER"] = $"https://cognito-idp.{_config.Region}.amazonaws.com/{identity.PoolId}",
                ["RESOURCE"] = resource,
                ["SCOPE"] = $"{resource}/access",
                ["TABLE_NAME"] = table.TableName,
            },
        });
        function.AddEnvironment("DATA_ROLE_ARN", DataRole("McpDataRole", "mcp-data", function, table, mayWrite: true).RoleArn);
        function.AddEnvironment("READ_ROLE_ARN", DataRole("McpReadRole", "mcp-read", function, table, mayWrite: false).RoleArn);

        var integration = new HttpLambdaIntegration("McpIntegration", function);
        // GET and DELETE are routed so that they get a 405 rather than the web API's login check.
        var routes = new List<Apigw.HttpRoute>(api.AddRoutes(new Apigw.AddRoutesOptions
        {
            Path = "/mcp",
            Methods = [Apigw.HttpMethod.GET, Apigw.HttpMethod.POST, Apigw.HttpMethod.DELETE],
            Integration = integration,
        }));
        routes.AddRange(api.AddRoutes(new Apigw.AddRoutesOptions
        {
            Path = "/.well-known/oauth-protected-resource/mcp",
            Methods = [Apigw.HttpMethod.GET],
            Integration = integration,
        }));

        // Tighter than the rest of the API, and on these routes only.
        stage.RouteSettings = new Dictionary<string, object>
        {
            ["POST /mcp"] = new Dictionary<string, object> { ["ThrottlingRateLimit"] = 10, ["ThrottlingBurstLimit"] = 20 },
            ["GET /mcp"] = new Dictionary<string, object> { ["ThrottlingRateLimit"] = 10, ["ThrottlingBurstLimit"] = 20 },
            ["DELETE /mcp"] = new Dictionary<string, object> { ["ThrottlingRateLimit"] = 10, ["ThrottlingBurstLimit"] = 20 },
            ["GET /.well-known/oauth-protected-resource/mcp"] = new Dictionary<string, object> { ["ThrottlingRateLimit"] = 10, ["ThrottlingBurstLimit"] = 20 },
        };
        foreach (var route in routes) stage.Node.AddDependency(route);
    }

    /// <summary>
    /// A role the MCP function assumes to reach one person's part of the table: the session tags say whose, and
    /// mcp-data-policy.json what that opens. The one that may not write is for a person who has not allowed changes.
    /// </summary>
    private Role DataRole(string id, string name, LambdaFunction server, Table table, bool mayWrite)
    {
        var role = new Role(this, id, new RoleProps
        {
            RoleName = _config.Name(name),
            AssumedBy = new SessionTagsPrincipal(new ArnPrincipal(server.Role!.RoleArn)).WithConditions(new Dictionary<string, object>
            {
                ["Null"] = new Dictionary<string, object> { ["aws:RequestTag/userId"] = "false" },
            }),
            InlinePolicies = new Dictionary<string, PolicyDocument> { ["mcp-data"] = DataPolicy(table.TableArn, mayWrite) },
        });
        // Not role.Grant: that would add the role's own name to the function's policy for the plain assume only.
        server.AddToRolePolicy(new PolicyStatement(new PolicyStatementProps
        {
            Actions = ["sts:AssumeRole", "sts:TagSession"],
            Resources = [role.RoleArn],
        }));
        return role;
    }

    private static PolicyDocument DataPolicy(string tableArn, bool mayWrite)
    {
        using var stream = typeof(SurftrackerStack).Assembly.GetManifestResourceStream("mcp-data-policy.json")!;
        using var reader = new StreamReader(stream);
        var policy = (Dictionary<string, object>)Plain(JsonDocument.Parse(reader.ReadToEnd().Replace("${TableArn}", tableArn)).RootElement);
        if (!mayWrite)
        {
            // A person's and a crew's records. Counts and the forecast cache are still written.
            foreach (var statement in ((object[])policy["Statement"]).Cast<Dictionary<string, object>>())
                if ((string)statement["Sid"] is "OwnRecords" or "CrewPlaces")
                    statement["Action"] = ((object[])statement["Action"]).Where(a => a is not ("dynamodb:PutItem" or "dynamodb:UpdateItem")).ToArray();
        }
        return PolicyDocument.FromJson(policy);
    }

    private static object Plain(JsonElement element) => element.ValueKind switch
    {
        JsonValueKind.Object => element.EnumerateObject().ToDictionary(p => p.Name, p => Plain(p.Value)),
        JsonValueKind.Array => element.EnumerateArray().Select(Plain).ToArray(),
        JsonValueKind.String => element.GetString()!,
        _ => throw new InvalidOperationException($"mcp-data-policy.json holds a {element.ValueKind}"),
    };

    private (Bucket Bucket, Distribution Distribution) CreateWebsite(ICertificate certificate)
    {
        var bucket = new Bucket(this, "SpaBucket", new BucketProps
        {
            BucketName = _config.Name("spa"),
            BlockPublicAccess = BlockPublicAccess.BLOCK_ALL,
            Encryption = BucketEncryption.S3_MANAGED,
            EnforceSSL = true,
            RemovalPolicy = RemovalPolicy.RETAIN,
        });
        // Any path the bucket does not hold is a page of the app, so it gets index.html.
        static ErrorResponse IndexInsteadOf(int status) =>
            new() { HttpStatus = status, ResponseHttpStatus = 200, ResponsePagePath = "/index.html", Ttl = Duration.Seconds(0) };
        var distribution = new Distribution(this, "Distribution", new DistributionProps
        {
            Comment = _config.Name("web"),
            DomainNames = [_config.Domain],
            Certificate = certificate,
            DefaultRootObject = "index.html",
            MinimumProtocolVersion = SecurityPolicyProtocol.TLS_V1_2_2021,
            DefaultBehavior = new BehaviorOptions
            {
                Origin = S3BucketOrigin.WithOriginAccessControl(bucket),
                ViewerProtocolPolicy = ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                CachePolicy = CachePolicy.CACHING_OPTIMIZED,
                ResponseHeadersPolicy = ResponseHeadersPolicy.SECURITY_HEADERS,
            },
            ErrorResponses = [IndexInsteadOf(403), IndexInsteadOf(404)],
        });
        _ = new ARecord(this, "SpaAlias", new ARecordProps
        {
            Zone = _zone,
            RecordName = _config.Domain + ".",
            Target = RecordTarget.FromAlias(new CloudFrontTarget(distribution)),
        });
        return (bucket, distribution);
    }

    private static MetricOptions FiveMinuteSum() => new() { Period = Duration.Minutes(5), Statistic = "Sum" };

    /// <summary>Goes off when something happens once or more in five minutes. Shown in CloudWatch; it notifies nobody.</summary>
    private void Alarm(string id, string name, string description, Metric metric) => _ = new Alarm(this, id, new AlarmProps
    {
        AlarmName = _config.Name(name),
        AlarmDescription = description,
        Metric = metric,
        Threshold = 1,
        EvaluationPeriods = 1,
        ComparisonOperator = ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        TreatMissingData = TreatMissingData.NOT_BREACHING,
    });

    private void Output(string id, string value) => _ = new CfnOutput(this, id, new CfnOutputProps { Value = value });
}
