using System.Net;
using System.Net.Sockets;
using System.Threading.RateLimiting;

namespace Callahan.Api.Services;

// Marks the action that spends login attempts (see LoginRateLimit).
[AttributeUsage(AttributeTargets.Method)]
public sealed class LoginRateLimitAttribute : Attribute;

// Login attempts: a few a minute per client, so a stranger's guesses don't use up
// the owner's, and a ceiling over all clients that still bounds guessing from many
// addresses at once.
public static class LoginRateLimit
{
    public const int PerClient = 5;
    public const int Ceiling = 20;

    // Runs as the app's global limiter rather than an endpoint policy because that is
    // where two limiters can be chained in a chosen order. The client's own limit has
    // to come first: a refused request stops there and never reaches the ceiling, so
    // one client hammering can't spend everyone's allowance.
    public static PartitionedRateLimiter<HttpContext> Create() => PartitionedRateLimiter.CreateChained(
        Limiter(ClientKey, PerClient),
        Limiter(_ => "all", Ceiling));

    private static PartitionedRateLimiter<HttpContext> Limiter(Func<HttpContext, string> key, int permits) =>
        PartitionedRateLimiter.Create<HttpContext, string>(context =>
            context.GetEndpoint()?.Metadata.GetMetadata<LoginRateLimitAttribute>() is null
                ? RateLimitPartition.GetNoLimiter("")
                : RateLimitPartition.GetFixedWindowLimiter(key(context), _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = permits,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                }));

    // Public traffic arrives as Cloudflare -> nginx -> here. Cloudflare sets
    // CF-Connecting-IP itself, overwriting any sent by the client; nginx sets X-Real-IP
    // for a request that came straight to it; a container calling the API directly has
    // neither. On the local network a client can forge the first header, but that only
    // buys it a fresh bucket, and the ceiling still bounds the total.
    public static string ClientKey(HttpContext context) =>
        (Header(context, "CF-Connecting-IP") ?? Header(context, "X-Real-IP") ?? context.Connection.RemoteIpAddress) is { } address
            ? Key(address)
            : "unknown";

    private static IPAddress? Header(HttpContext context, string name) =>
        IPAddress.TryParse(context.Request.Headers[name].ToString(), out var address) ? address : null;

    // One IPv6 customer holds at least a /64, so the whole block counts as one client.
    private static string Key(IPAddress address)
    {
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        return address.AddressFamily == AddressFamily.InterNetworkV6
            ? Convert.ToHexString(address.GetAddressBytes().AsSpan(0, 8))
            : address.ToString();
    }
}
