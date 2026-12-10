using System.Net.Http.Headers;
using System.Net.Http.Json;
using Callahan.Api.Controllers;
using Callahan.Api.Data;
using Callahan.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Callahan.Api.Tests;

public class WatchTokenTests : IDisposable
{
    private static readonly DateTime Now = new(2026, 11, 27, 2, 0, 0, DateTimeKind.Utc);

    private static WatchTokenRecord Rec(string jti, double daysFromNow) => new(jti, Now.AddDays(daysFromNow));

    [Fact]
    public void NothingRecorded_IsUntracked() =>
        Assert.Equal("untracked", WatchTokenStore.Compute(new(null, null, null), Now).State);

    [Fact]
    public void BuiltButNeverSeen_StaysAwaitingTheWatch() =>
        Assert.Equal("awaiting-watch", WatchTokenStore.Compute(new(Rec("b", 30), null, null), Now).State);

    [Fact]
    public void NewerBuildThanTheOneTheWatchUsed_StaysAwaitingEvenIfOldOneIsExpired()
    {
        var status = WatchTokenStore.Compute(new(Rec("new", 30), Rec("old", -1), null), Now);
        Assert.Equal("awaiting-watch", status.State);
    }

    [Fact]
    public void WatchPollingWithTheNewestBuild_ClearsAwaiting()
    {
        var token = Rec("new", 30);
        Assert.Equal("ok", WatchTokenStore.Compute(new(token, token, null), Now).State);
    }

    [Theory]
    [InlineData(30, "ok")]
    [InlineData(6.5, "ok")]
    [InlineData(4.5, "expiring")]
    [InlineData(0.5, "expiring")]
    [InlineData(-0.1, "expired")]
    public void InstalledTokenState_FollowsDaysLeft(double days, string expected)
    {
        var token = Rec("t", days);
        Assert.Equal(expected, WatchTokenStore.Compute(new(token, token, null), Now).State);
    }

    [Fact]
    public void ReminderBody_OnlyForExpiringOrExpired()
    {
        Assert.Null(WatchTokenReminderService.BodyFor(new("ok", null, 20)));
        Assert.Null(WatchTokenReminderService.BodyFor(new("awaiting-watch", null, 30)));
        Assert.Contains("tomorrow", WatchTokenReminderService.BodyFor(new("expiring", null, 1)));
        Assert.Contains("4 days", WatchTokenReminderService.BodyFor(new("expiring", null, 4)));
        Assert.Contains("expired", WatchTokenReminderService.BodyFor(new("expired", null, -1)));
    }

    private readonly string _dbPath = Path.Combine(Path.GetTempPath(), $"callahan-watchtoken-{Guid.NewGuid():N}.db");
    private WebApplicationFactory<Program>? _factory;

    public void Dispose()
    {
        _factory?.Dispose();
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        File.Delete(_dbPath);
        GC.SuppressFinalize(this);
    }

    [Fact]
    public async Task OpeningTheWatchAppWithTheMintedToken_MarksItInstalled_AndABrowserTokenDoesNot()
    {
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseEnvironment("Production")
            .UseSetting("ConnectionStrings:Default", $"Data Source={_dbPath}")
            .UseSetting("Auth:JwtSecret", "watchtoken-test-secret-that-is-long-enough-for-hs256")
            .UseSetting("Auth:Username", "watch-test-user"));
        var tokens = _factory.Services.GetRequiredService<TokenService>();
        var client = _factory.CreateClient();

        // A normal session token never touches the record.
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.GenerateToken("watch-test-user"));
        var untracked = await client.GetFromJsonAsync<WatchTokenStatusDto>("/api/watch-token");
        Assert.Equal("untracked", untracked!.State);

        var (watchToken, record) = tokens.GenerateWatchToken("watch-test-user");
        using (var scope = _factory.Services.CreateScope())
        {
            await WatchTokenStore.RecordMintedAsync(scope.ServiceProvider.GetRequiredService<AppDbContext>(), record);
        }

        var awaiting = await client.GetFromJsonAsync<WatchTokenStatusDto>("/api/watch-token");
        Assert.Equal("awaiting-watch", awaiting!.State);

        // Any other request with it proves nothing about what's on the watch.
        var browser = client.DefaultRequestHeaders.Authorization;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", watchToken);
        await client.GetAsync("/api/health");
        await client.GetAsync("/api/watch-token");
        client.DefaultRequestHeaders.Authorization = browser;
        var still = await client.GetFromJsonAsync<WatchTokenStatusDto>("/api/watch-token");
        Assert.Equal("awaiting-watch", still!.State);

        // Opening the watch app, which downloads the field plans, flips it.
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", watchToken);
        client.DefaultRequestHeaders.Add(WatchBuildStore.Header, "3af0421 10 Dec");
        await client.GetAsync("/api/program/field-plans");
        client.DefaultRequestHeaders.Remove(WatchBuildStore.Header);
        client.DefaultRequestHeaders.Authorization = browser;
        var ok = await client.GetFromJsonAsync<WatchTokenStatusDto>("/api/watch-token");
        Assert.Equal("3af0421 10 Dec", ok!.WatchBuild);
        Assert.Equal("ok", ok!.State);
        Assert.InRange(ok.DaysLeft!.Value, 29, 30);
    }

    [Fact]
    public async Task Rebuild_WithNoTriggerConfigured_Is502_NotACrash()
    {
        _factory = new WebApplicationFactory<Program>().WithWebHostBuilder(b => b
            .UseEnvironment("Production")
            .UseSetting("ConnectionStrings:Default", $"Data Source={_dbPath}")
            .UseSetting("Auth:JwtSecret", "watchtoken-test-secret-that-is-long-enough-for-hs256")
            .UseSetting("Auth:Username", "watch-test-user")
            .UseSetting("WatchRebuild:TriggerBaseUrl", ""));
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue(
            "Bearer", _factory.Services.GetRequiredService<TokenService>().GenerateToken("watch-test-user"));

        var response = await client.PostAsync("/api/watch-token/rebuild", null);
        Assert.Equal(System.Net.HttpStatusCode.BadGateway, response.StatusCode);
    }
}
