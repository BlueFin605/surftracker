using System;
using System.IO;
using System.Text.Json;

namespace Infrastructure;

/// <summary>A login pool that belongs to another stack, and the domain of its login page.</summary>
public sealed record SharedIdentity(string PoolId, string Domain);

/// <summary>Deployment settings, read from the "surftracker" section of config.json. None of them is a secret.</summary>
public sealed class SurftrackerConfig
{
    public string Prefix { get; init; } = "surftracker";
    public string Region { get; init; } = "ap-southeast-2";
    public string Environment { get; init; } = "production";
    public required string Domain { get; init; }

    /// <summary>Optional. Set, the DNS zone is used by its id; unset, it is looked up, which needs AWS credentials.</summary>
    public string? HostedZoneId { get; init; }

    /// <summary>Optional. Set, people sign in through this shared pool; unset, the stack creates its own.</summary>
    public SharedIdentity? Identity { get; init; }

    /// <summary>Folder holding the built API (index.js), relative to the folder cdk runs in.</summary>
    public string ApiCodePath { get; init; } = "../backend/dist/api";

    /// <summary>The same for the MCP server.</summary>
    public string McpCodePath { get; init; } = "../backend/dist/mcp";

    public string ApiDomain => $"api.{Domain}";
    public string ZoneName => Domain[(Domain.IndexOf('.') + 1)..];
    public string Name(string part) => $"{Prefix}-{part}-{Environment}";

    /// <summary>Both values, or neither: half a login setup would deploy a site nobody can sign in to.</summary>
    public static SharedIdentity? ResolveIdentity(string? poolId, string? domain)
    {
        var (hasPool, hasDomain) = (!string.IsNullOrWhiteSpace(poolId), !string.IsNullOrWhiteSpace(domain));
        if (hasPool != hasDomain) throw new InvalidOperationException("The shared login pool needs both a user pool id and a domain, or neither.");
        return hasPool ? new SharedIdentity(poolId!.Trim(), domain!.Trim()) : null;
    }

    /// <summary>Reads the settings. The identity arguments come from the cdk command line and win over the file.</summary>
    public static SurftrackerConfig Load(string path, string? identityPoolId = null, string? identityDomain = null)
    {
        using var document = JsonDocument.Parse(File.ReadAllText(path));
        if (!document.RootElement.TryGetProperty("surftracker", out var section))
            throw new InvalidOperationException($"'{path}' has no \"surftracker\" section");

        var fromCommandLine = ResolveIdentity(identityPoolId, identityDomain);
        var fromFile = section.TryGetProperty("identity", out var identity) && identity.ValueKind == JsonValueKind.Object
            ? ResolveIdentity(Text(identity, "userPoolId"), Text(identity, "domain"))
            : null;

        return new SurftrackerConfig
        {
            Prefix = Text(section, "prefix") ?? "surftracker",
            Region = Text(section, "region") ?? "ap-southeast-2",
            Environment = Text(section, "environment") ?? "production",
            Domain = Text(section, "domain") ?? throw new InvalidOperationException("config \"surftracker.domain\" is required"),
            HostedZoneId = Text(section, "hostedZoneId"),
            Identity = fromCommandLine ?? fromFile,
        };
    }

    private static string? Text(JsonElement parent, string name) =>
        parent.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString())
            ? value.GetString()
            : null;
}
