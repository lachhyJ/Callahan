using Callahan.Api.Services.Tonight;
using System.Text;
using System.Threading.RateLimiting;
using Callahan.Api;
using Callahan.Api.Controllers;
using Callahan.Api.Data;
using Callahan.Api.DTOs;
using Callahan.Api.Services;
using Callahan.Api.Services.Calendar;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container.

builder.Services.AddControllers();

// The clock every "today" read goes through (Services/Clock.cs). In
// Development, Dev:FixedNow (an ISO instant with offset) pins it so the e2e
// visual suite renders the same dates every run; production always runs on
// the real clock in the container's zone.
var fixedNow = builder.Configuration["Dev:FixedNow"];
var userTime = new UserTimeProvider(
    TimeZoneInfo.Local,
    builder.Environment.IsDevelopment() && !string.IsNullOrEmpty(fixedNow)
        ? DateTimeOffset.Parse(fixedNow, System.Globalization.CultureInfo.InvariantCulture)
        : null);
builder.Services.AddSingleton(userTime);
builder.Services.AddSingleton<TimeProvider>(userTime);

builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlite(builder.Configuration.GetConnectionString("Default")));

builder.Services.AddSingleton<TokenService>();
builder.Services.AddHttpClient("webpush");
builder.Services.AddScoped<PushNotificationService>();
builder.Services.AddScoped<MonthlyReportBuilder>();
builder.Services.AddHttpClient<TaperConsultService>(client =>
{
    client.BaseAddress = new Uri("https://api.anthropic.com");
    client.Timeout = TimeSpan.FromSeconds(30);
});
// Proxies the "Sync Garmin" button to the garmin-sync-trigger container. A
// normal daily pull is seconds; the generous timeout only matters on a first
// run with no cached Garmin/Callahan tokens.
builder.Services.AddHttpClient<GarminSyncClient>(client =>
{
    client.Timeout = TimeSpan.FromMinutes(5);
});
// The Training calendar (iCloud CalDAV) the Plan page reads. Off until
// Calendar:Username and Calendar:Password are set.
builder.Services.AddHttpClient<ICalendarClient, CalDavCalendarClient>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(15);
});
builder.Services.AddHttpClient<IWeatherClient, WeatherClient>();
builder.Services.AddHttpClient<WatchRebuildClient>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(45);
});
builder.Services.AddHostedService<TaperReminderService>();
builder.Services.AddHostedService<WatchTokenReminderService>();
builder.Services.AddScoped<SoftDeletePurger>();
builder.Services.AddHostedService<SoftDeletePurgeService>();

var jwtSecret = builder.Configuration["Auth:JwtSecret"]
    ?? throw new InvalidOperationException("Auth:JwtSecret is not configured.");

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = false,
            ValidateAudience = false,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtSecret))
        };

        // Every request from the Garmin watch carries a watch-client token. Noting
        // which one is how the Dashboard knows the watch really has a freshly built
        // file (and when the one it has runs out). Failures here must never fail
        // the request itself, so they are logged and swallowed.
        options.Events = new JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                var principal = context.Principal;
                if (principal?.FindFirst(WatchTokenStore.ClientClaim)?.Value != WatchTokenStore.WatchClient) return;
                // The watch app downloads field plans each time it opens (reporting its
                // build with them) and polls the rest timer in gym mode. Either
                // one shows the watch has a file baked with this token.
                var path = context.Request.Path;
                var launched = path.Equals("/api/program/field-plans", StringComparison.OrdinalIgnoreCase);
                if (launched)
                {
                    try
                    {
                        var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
                        await WatchBuildStore.RecordAsync(
                            db, context.Request.Headers[WatchBuildStore.Header].ToString(), DateTime.UtcNow);
                    }
                    catch (Exception ex)
                    {
                        context.HttpContext.RequestServices.GetRequiredService<ILogger<Program>>()
                            .LogWarning(ex, "Could not record the watch app build");
                    }
                }
                if (!launched && !path.Equals("/api/resttimer/current", StringComparison.OrdinalIgnoreCase)) return;
                var jti = principal.FindFirst("jti")?.Value;
                // SecurityToken.ValidTo, not a cast: .NET 10 validates into a JsonWebToken,
                // not the older JwtSecurityToken.
                var expires = context.SecurityToken?.ValidTo;
                if (jti is null || expires is null) return;
                try
                {
                    var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
                    await WatchTokenStore.RecordSeenAsync(db, new WatchTokenRecord(jti, expires.Value));
                }
                catch (Exception ex)
                {
                    context.HttpContext.RequestServices.GetRequiredService<ILogger<Program>>()
                        .LogWarning(ex, "Could not record watch token use");
                }
            },
        };
    });

// Deny by default. Every data controller already carries [Authorize], but that
// made protection a convention: a new controller added without the attribute
// would have been silently public. The fallback policy inverts that, so opting
// *out* now takes an explicit [AllowAnonymous] (Auth and Health, both of which
// have to be reachable before a token exists).
//
// Both policies also hold the watch's token to the routes it needs. Both, because
// [Authorize] uses the default policy and a route without it uses the fallback.
builder.Services.AddSingleton<IAuthorizationHandler, WatchTokenScopeHandler>();
builder.Services.AddAuthorization(options =>
{
    var signedIn = new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .AddRequirements(new WatchTokenScopeRequirement())
        .Build();
    options.DefaultPolicy = signedIn;
    options.FallbackPolicy = signedIn;
});

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.GlobalLimiter = LoginRateLimit.Create();
    // The widget polls about hourly, so 20 a minute only bounds a leaked key. Requests
    // without the right key are counted apart: they are refused anyway, and in one shared
    // bucket anyone could use up the real widget's allowance. Neither side is per-IP:
    // there is one widget, and the key is the only thing identifying it.
    options.AddPolicy("widget", context => RateLimitPartition.GetFixedWindowLimiter(
        WidgetController.AnyKeyMatches(context.Request, builder.Configuration),
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 20,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
        }));
});

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];

builder.Services.AddCors(options =>
{
    options.AddPolicy("Default", policy =>
        policy.WithOrigins(allowedOrigins)
              .AllowAnyHeader()
              .AllowAnyMethod());
});

var app = builder.Build();

// This was wrong in production for months without a symptom anyone could trace
// back to it: no TZ on the container meant DateTime.Now was UTC, so every
// "today" the app computed was a day behind for the first 10-11 hours of each
// local day. Logged at startup so the next regression is one container-log line
// away rather than a subtle wrongness in taper phases and streak weeks.
app.Logger.LogInformation(
    "Server time zone: {TimeZone} (UTC{Offset:+00;-00}). Local now: {LocalNow:yyyy-MM-dd HH:mm}",
    TimeZoneInfo.Local.Id,
    TimeZoneInfo.Local.GetUtcOffset(DateTime.UtcNow).TotalHours,
    DateTime.Now);

Directory.CreateDirectory(Path.Combine(app.Environment.ContentRootPath, "App_Data"));

using (var scope = app.Services.CreateScope())
{
    var startupDb = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    startupDb.Database.Migrate();

    // A zone the user switched to while travelling survives restarts; fall back
    // to the container zone if the row is missing or no longer resolves.
    var savedZone = startupDb.AppSettings.AsNoTracking()
        .Where(s => s.Key == UserTimeProvider.SettingKey)
        .Select(s => s.Value)
        .FirstOrDefault();
    if (savedZone is not null && TimeZoneInfo.TryFindSystemTimeZoneById(savedZone, out var zone))
    {
        userTime.SetZone(zone);
    }
    app.Logger.LogInformation("Active time zone: {Zone}", userTime.LocalTimeZone.Id);
}

app.UseHttpsRedirection();

app.UseCors("Default");

app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();

app.MapControllers();

// The fallback policy above also applies to requests that match no endpoint at
// all, which turns every unknown /api/* path into a 401 rather than a 404. The
// frontend's apiFetch treats any 401 as an expired session — it clears the
// stored token and dispatches callahan-unauthorized — so without this a stale
// bundle calling a route that no longer exists would silently log the athlete
// out instead of surfacing an error. MapFallback registers at the lowest
// possible precedence, so it can never shadow a real controller route.
app.MapFallback("/api/{**rest}", () => Results.NotFound()).AllowAnonymous();

// Dev-only login bypass for tooling (e.g. Claude Code browser checks) that needs to
// authenticate without knowing the real password. Two independent gates, both
// required: the route is only registered at all when IsDevelopment() (false for the
// NAS prod deploy, which never sets ASPNETCORE_ENVIRONMENT), and even then only when
// Auth:AllowDevLogin is explicitly true (set in docker-compose.yml's local-dev
// service, absent from backend.prod.env). A single misconfigured env var can't
// expose this — it takes both, in two different files, neither of which the NAS
// deploy touches.
if (app.Environment.IsDevelopment() && builder.Configuration.GetValue<bool>("Auth:AllowDevLogin"))
{
    app.MapPost("/api/auth/dev-login", (IConfiguration config, TokenService tokenService) =>
    {
        var username = config["Auth:Username"];
        if (username is null)
        {
            return Results.StatusCode(500);
        }

        return Results.Ok(new LoginResponse(tokenService.GenerateToken(username)));
    }).AllowAnonymous().AddEndpointFilter(DevRouteGuard.RefuseOtherSites);

    // Same dev-only gate as above. Wipes and repopulates synthetic session/activity/
    // wellness/tournament data so local tooling (Playwright visual baselines, manual
    // UI checks) renders real-looking screens without a copy of real personal data.
    // See DevSeed.cs — catalog tables (Exercises, WorkoutTemplates, ...) are left
    // untouched.
    app.MapPost("/api/dev/seed", async (AppDbContext db, TimeProvider time) =>
    {
        var today = await DevSeed.RunAsync(db, time);
        // Echoed so the e2e global setup can confirm it's talking to a backend
        // pinned to its anchor date, not a stray dev server on the same port.
        // Also echoed: the file the seed just wrote to, so global setup can refuse
        // a backend running on a dev DB whose catalog differs from a fresh one.
        var database = Path.GetFileName(db.Database.GetDbConnection().DataSource);
        return Results.Ok(new { today, database });
    }).AllowAnonymous().AddEndpointFilter(DevRouteGuard.RefuseOtherSites);
}

app.Run();
