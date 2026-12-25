using System;
using System.Collections.Generic;
using Amazon.CDK;
using Amazon.CDK.AWS.CertificateManager;
using Infrastructure;
using Infrastructure.Stacks;

var app = new App();
string? Context(string name) => app.Node.TryGetContext(name)?.ToString();

var config = SurftrackerConfig.Load(Context("configFile") ?? "../config.json", Context("identityUserPoolId"), Context("identityDomain"));

// CloudFront takes only a us-east-1 certificate, so it is made outside this regional stack and passed in.
var certificateArn = Context("globalCertArn");
if (string.IsNullOrWhiteSpace(certificateArn))
    throw new InvalidOperationException("context \"globalCertArn\" is required: pass it with -c globalCertArn=... (see infrastructure/SYSDOC.md)");

_ = new SurftrackerStack(
    app,
    $"Surftracker-{config.Environment}",
    new StackProps
    {
        Env = new Amazon.CDK.Environment { Account = System.Environment.GetEnvironmentVariable("CDK_DEFAULT_ACCOUNT"), Region = config.Region },
        Tags = new Dictionary<string, string> { ["Project"] = config.Prefix, ["Environment"] = config.Environment },
    },
    config,
    Certificate.FromCertificateArn(app, "GlobalCert", certificateArn));

app.Synth();
