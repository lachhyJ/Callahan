using Callahan.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace Callahan.Api.Services;

// One push a day while the Garmin data field's token is inside its warning window
// or already expired. Same coarse poll-loop shape as TaperReminderService. Silent
// in the "awaiting-watch" state: a rebuild is already in hand and only needs
// copying across, which the Dashboard banner covers.
public class WatchTokenReminderService : BackgroundService
{
    private static readonly TimeSpan PollInterval = TimeSpan.FromMinutes(30);
    private const int ReminderHour = 9;

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<WatchTokenReminderService> _logger;
    private readonly TimeProvider _time;

    public WatchTokenReminderService(IServiceScopeFactory scopeFactory, ILogger<WatchTokenReminderService> logger, TimeProvider time)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
        _time = time;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await CheckAndSendAsync();
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Watch token reminder check failed");
            }

            try
            {
                await Task.Delay(PollInterval, stoppingToken);
            }
            catch (TaskCanceledException)
            {
                // App shutting down.
            }
        }
    }

    private async Task CheckAndSendAsync()
    {
        var now = _time.LocalNow();
        if (now.Hour < ReminderHour) return;
        var today = DateOnly.FromDateTime(now);

        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var state = await WatchTokenStore.GetAsync(db);
        if (state.LastPushDate == today) return;

        var status = WatchTokenStore.Compute(state, DateTime.UtcNow);
        var body = BodyFor(status);
        if (body is null) return;

        var subscriptions = await db.PushSubscriptions.ToListAsync();
        if (subscriptions.Count == 0) return;

        var push = scope.ServiceProvider.GetRequiredService<PushNotificationService>();
        await push.SendToAllAsync(subscriptions, "Watch token", body);
        await WatchTokenStore.MarkPushedAsync(db, today);
    }

    public static string? BodyFor(WatchTokenStatus status) => status.State switch
    {
        "expired" => "The watch token has expired, so the rest timer won't work. Open Callahan for the rebuild steps.",
        "expiring" => status.DaysLeft == 1
            ? "The watch token expires tomorrow. Open Callahan for the rebuild steps."
            : $"The watch token expires in {status.DaysLeft} days. Open Callahan for the rebuild steps.",
        _ => null,
    };
}
