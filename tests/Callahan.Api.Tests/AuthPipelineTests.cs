using System.Net;
using System.Net.Http.Json;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Infrastructure;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace Callahan.Api.Tests;

// The deny-by-default authorisation and the /api 404 fallback only exist as
// pipeline behaviour, so they're tested through the real app rather than a
// controller. The fallback matters because the frontend treats any 401 as an
// expired session and logs out: without it an unknown /api route (a stale
// bundle calling a removed endpoint) returned 401 - that regression shipped
// once and was only caught by a post-deploy probe.
public class AuthPipelineTests : IDisposable
{
    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"callahan-pipeline-{Guid.NewGuid():N}.db");
    private readonly List<IDisposable> _factories = [];
    private const string Password = "pipeline-test-password";

    private HttpClient Client(string environment, bool allowDevLogin = false) => Factory(environment, allowDevLogin).CreateClient();

    private WebApplicationFactory<Program> Factory(string environment, bool allowDevLogin = false, string? widgetKey = null, string? tonightKey = null)
    {
        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseEnvironment(environment)
            .UseSetting("ConnectionStrings:Default", $"Data Source={_dbPath}")
            .UseSetting("Auth:JwtSecret", "pipeline-test-secret-that-is-long-enough-for-hs256")
            // Set here, not inherited: a dev machine supplies it from local
            // config, CI has none, and dev-login 500s without it.
            .UseSetting("Auth:Username", "pipeline-test-user")
            // Lowest cost bcrypt allows, so the login tests stay quick.
            .UseSetting("Auth:PasswordHash", BCrypt.Net.BCrypt.HashPassword(Password, 4))
            .UseSetting("Auth:AllowDevLogin", allowDevLogin ? "true" : "false")
            // Set unconditionally (empty = unconfigured) so a dev machine's
            // backend.env can't make the "no key" tests pass or fail by accident.
            .UseSetting("Widget:Key", widgetKey ?? "")
            .UseSetting("Widget:TonightKey", tonightKey ?? ""));
        _factories.Add(factory);
        return factory;
    }

    public void Dispose()
    {
        foreach (var f in _factories) f.Dispose();
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_dbPath);
        GC.SuppressFinalize(this);
    }

    [Fact]
    public async Task AnUnknownApiRouteIs404_NotTheLogout401()
    {
        var response = await Client("Production").GetAsync("/api/no-such-route");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task ADataEndpointWithoutATokenIs401()
    {
        var response = await Client("Production").GetAsync("/api/routines");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    // Every controller today also carries its own [Authorize], so the 401 test
    // above passes with or without the fallback policy. The policy exists for
    // the next controller someone forgets to annotate, so check it directly.
    [Fact]
    public void EndpointsWithoutAnAttributeRequireAnAuthenticatedUser()
    {
        var factory = Factory("Production");
        factory.CreateClient();
        var policy = factory.Services.GetRequiredService<IOptions<AuthorizationOptions>>().Value.FallbackPolicy;
        Assert.NotNull(policy);
        Assert.Contains(policy.Requirements, r => r is DenyAnonymousAuthorizationRequirement);
    }

    // The widget route is the one deliberate hole in the fallback policy, so pin
    // both sides of it through the real pipeline: its key unlocks it, and that
    // key is worth nothing anywhere else.
    [Fact]
    public async Task TheWidgetKeyUnlocksTheWidgetRouteOnly()
    {
        var client = Factory("Production", widgetKey: "pipeline-widget-key").CreateClient();
        client.DefaultRequestHeaders.Add("X-Widget-Key", "pipeline-widget-key");

        var widget = await client.GetAsync("/api/widget/training-status");
        Assert.True(widget.StatusCode is HttpStatusCode.OK or HttpStatusCode.NoContent,
            $"widget route returned {widget.StatusCode}");

        var other = await client.GetAsync("/api/routines");
        Assert.Equal(HttpStatusCode.Unauthorized, other.StatusCode);
    }

    // The same key opens the week route and nothing wider: still no data endpoint
    // behind the JWT, and no key means the route does not exist.
    [Fact]
    public async Task TheWidgetKeyAlsoUnlocksTheWeekRouteOnly()
    {
        var client = Factory("Production", widgetKey: "pipeline-widget-key").CreateClient();

        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/widget/week")).StatusCode);

        client.DefaultRequestHeaders.Add("X-Widget-Key", "pipeline-widget-key");
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/widget/week")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/plan")).StatusCode);
    }

    [Fact]
    public async Task TheWidgetRouteIs404WithoutAKeyOrWhenNoneIsConfigured()
    {
        var configured = Factory("Production", widgetKey: "pipeline-widget-key").CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await configured.GetAsync("/api/widget/training-status")).StatusCode);

        var unconfigured = Client("Production");
        unconfigured.DefaultRequestHeaders.Add("X-Widget-Key", "anything");
        Assert.Equal(HttpStatusCode.NotFound, (await unconfigured.GetAsync("/api/widget/training-status")).StatusCode);
    }

    // Tonight carries the calendar, sleep and location, so once it has a key of its
    // own neither key opens the other's routes.
    [Theory]
    [InlineData(null, "shared", HttpStatusCode.OK, HttpStatusCode.OK)]
    [InlineData("own", "shared", HttpStatusCode.OK, HttpStatusCode.NotFound)]
    [InlineData("own", "own", HttpStatusCode.NotFound, HttpStatusCode.OK)]
    public async Task TonightTakesOnlyItsOwnKeyOnceItHasOne(string? tonightKey, string sent, HttpStatusCode quotes, HttpStatusCode tonight)
    {
        var client = Factory("Production", widgetKey: "shared", tonightKey: tonightKey).CreateClient();
        client.DefaultRequestHeaders.Add("X-Widget-Key", sent);

        Assert.Equal(quotes, (await client.GetAsync("/api/widget/quotes")).StatusCode);
        Assert.Equal(tonight, (await client.GetAsync("/api/widget/tonight")).StatusCode);
    }

    // Requests with no key or a wrong one have an allowance of their own, so sending
    // plenty of them can't leave the real widget without one.
    [Fact]
    public async Task RequestsWithoutTheKeyDoNotSpendTheWidgetsAllowance()
    {
        var factory = Factory("Production", widgetKey: "pipeline-widget-key");
        var stranger = factory.CreateClient();
        for (var i = 0; i < 20; i++) await stranger.GetAsync("/api/widget/quotes");
        stranger.DefaultRequestHeaders.Add("X-Widget-Key", "wrong");
        Assert.Equal(HttpStatusCode.TooManyRequests, (await stranger.GetAsync("/api/widget/quotes")).StatusCode);

        var widget = factory.CreateClient();
        widget.DefaultRequestHeaders.Add("X-Widget-Key", "pipeline-widget-key");
        for (var i = 0; i < 20; i++)
        {
            Assert.Equal(HttpStatusCode.OK, (await widget.GetAsync("/api/widget/quotes")).StatusCode);
        }

        // A leaked key is still bounded.
        Assert.Equal(HttpStatusCode.TooManyRequests, (await widget.GetAsync("/api/widget/quotes")).StatusCode);
    }

    [Fact]
    public async Task HealthIsAnonymous()
    {
        var response = await Client("Production").GetAsync("/api/health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    // Registered only when BOTH conditions hold, so a single stray setting can't
    // open an unauthenticated login in production.
    [Theory]
    [InlineData("Production", true)]
    [InlineData("Development", false)]
    public async Task DevLoginDoesNotExistUnlessBothConditionsHold(string environment, bool allowDevLogin)
    {
        var response = await Client(environment, allowDevLogin).PostAsync("/api/auth/dev-login", null);
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task DevLoginWorksInDevelopmentWithTheFlag()
    {
        var response = await Client("Development", allowDevLogin: true).PostAsync("/api/auth/dev-login", null);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    // A page on any site can make the developer's browser send these two a POST, and
    // the seed wipes the local data. Tools that aren't a browser send neither header.
    [Theory]
    [InlineData(null, null, HttpStatusCode.OK)]
    [InlineData("http://localhost:5173", "same-site", HttpStatusCode.OK)]
    [InlineData("http://127.0.0.1:5173", null, HttpStatusCode.OK)]
    [InlineData("http://[::1]:5173", null, HttpStatusCode.OK)]
    [InlineData("https://example.com", null, HttpStatusCode.Forbidden)]
    [InlineData("http://localhost.example.com", null, HttpStatusCode.Forbidden)]
    [InlineData("null", null, HttpStatusCode.Forbidden)]
    [InlineData(null, "cross-site", HttpStatusCode.Forbidden)]
    public async Task TheDevRoutesRefuseARequestFromAnotherSite(string? origin, string? fetchSite, HttpStatusCode expected)
    {
        var client = Client("Development", allowDevLogin: true);
        foreach (var path in new[] { "/api/auth/dev-login", "/api/dev/seed" })
        {
            var request = new HttpRequestMessage(HttpMethod.Post, path);
            if (origin is not null) request.Headers.Add("Origin", origin);
            if (fetchSite is not null) request.Headers.Add("Sec-Fetch-Site", fetchSite);
            Assert.Equal(expected, (await client.SendAsync(request)).StatusCode);
        }
    }

    // ---- login attempts ------------------------------------------------------------

    private static async Task<HttpStatusCode> Login(HttpClient client, string address, string password)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/login")
        {
            Content = JsonContent.Create(new { username = "pipeline-test-user", password }),
        };
        request.Headers.Add("CF-Connecting-IP", address);
        return (await client.SendAsync(request)).StatusCode;
    }

    // Far more attempts than the ceiling over all clients: the ones refused by the
    // client's own limit must not count towards it.
    [Fact]
    public async Task OneClientHammeringLoginDoesNotLockAnotherOut()
    {
        var client = Client("Production");
        for (var i = 0; i < LoginRateLimit.Ceiling * 3; i++)
        {
            Assert.Equal(i < LoginRateLimit.PerClient ? HttpStatusCode.Unauthorized : HttpStatusCode.TooManyRequests,
                await Login(client, "203.0.113.7", "wrong"));
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, await Login(client, "203.0.113.7", Password));
        Assert.Equal(HttpStatusCode.OK, await Login(client, "198.51.100.4", Password));
    }

    [Fact]
    public async Task ManyClientsTogetherStillMeetTheCeiling()
    {
        var client = Client("Production");
        for (var i = 0; i < LoginRateLimit.Ceiling; i++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, await Login(client, $"203.0.113.{i}", "wrong"));
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, await Login(client, "198.51.100.4", Password));
        // Only login is limited here.
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/health")).StatusCode);
    }

    [Theory]
    [InlineData("203.0.113.7", "192.0.2.5", "172.18.0.4", "203.0.113.7")]
    [InlineData(null, "192.0.2.5", "172.18.0.4", "192.0.2.5")]
    [InlineData(null, null, "172.18.0.4", "172.18.0.4")]
    [InlineData(null, null, "::ffff:172.18.0.4", "172.18.0.4")]
    [InlineData("not an address", null, "172.18.0.4", "172.18.0.4")]
    [InlineData(null, null, null, "unknown")]
    // Two addresses in one /64 are one client.
    [InlineData("2001:db8:1:2::1", null, null, "20010DB800010002")]
    [InlineData("2001:db8:1:2:ffff::9", null, null, "20010DB800010002")]
    public void TheLoginLimitKnowsAClientBy(string? cloudflare, string? nginx, string? connection, string expected)
    {
        var context = new DefaultHttpContext();
        if (cloudflare is not null) context.Request.Headers["CF-Connecting-IP"] = cloudflare;
        if (nginx is not null) context.Request.Headers["X-Real-IP"] = nginx;
        context.Connection.RemoteIpAddress = connection is null ? null : IPAddress.Parse(connection);

        Assert.Equal(expected, LoginRateLimit.ClientKey(context));
    }
}
