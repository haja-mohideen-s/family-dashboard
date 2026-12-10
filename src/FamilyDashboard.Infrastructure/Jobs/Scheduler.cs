using FamilyDashboard.Core;
using FamilyDashboard.Core.Circulars;
using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Core.Trips;
using FamilyDashboard.Infrastructure.Calendar;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Services;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace FamilyDashboard.Infrastructure.Jobs;

/// <summary>
/// Runs every minute. Each job is idempotent: reminders carry SentAtUtc, daily jobs record a JobRun,
/// and calendar syncs only touch rows without an event id. A failing job is logged and doesn't stop the rest.
/// </summary>
public sealed class Scheduler(IServiceScopeFactory scopes, TimeProvider clock, ILogger<Scheduler> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1), clock);
        do
        {
            await RunOnceAsync(stoppingToken);
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    public async Task RunOnceAsync(CancellationToken ct)
    {
        using var scope = scopes.CreateScope();
        var jobs = scope.ServiceProvider.GetRequiredService<Jobs>();
        foreach (var (name, job) in jobs.All())
        {
            try { await job(ct); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex) { log.LogError(ex, "Job {Job} failed", name); }
        }
    }
}

public sealed class Jobs(
    IDbContextFactory<AppDbContext> dbf, IReminderSender sender, CalendarWriter calendar,
    IOptions<AppOptions> options, TimeProvider clock, ILogger<Jobs> log)
{
    private readonly AppOptions _o = options.Value;

    public IEnumerable<(string, Func<CancellationToken, Task>)> All() =>
    [
        ("task-reminders", SendDueRemindersAsync),
        ("morning-digest", MorningDigestAsync),
        ("calendar-catch-up", CalendarCatchUpAsync),
        ("goal-review", GoalReviewAsync),
        ("backup", BackupAsync),
        ("tidy", TidyAsync),
    ];

    private DateTime NowUtc => clock.GetUtcNow().UtcDateTime;

    /// <summary>Sends reminders that are due to the assignee's Telegram chat. Retries 3 times.</summary>
    public async Task SendDueRemindersAsync(CancellationToken ct)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var due = await db.Reminders.Where(r => r.SentAtUtc == null && r.DueAtUtc <= NowUtc && r.Attempts < 3)
            .OrderBy(r => r.DueAtUtc).Take(50).ToListAsync(ct);
        foreach (var r in due)
        {
            var member = await db.Members.FindAsync([r.MemberId], ct);
            if (member?.TelegramChatId is not { } chat)
            {
                r.Attempts = 3;
                r.LastError = "Not linked to Telegram";
                continue;
            }
            try
            {
                var text = r.Text + (_o.PublicUrl is { } url && r.TaskId is { } tid ? $"\n{url.TrimEnd('/')}/tasks#task-{tid}" : "");
                await sender.SendAsync(chat, text, ct);
                r.SentAtUtc = NowUtc;
            }
            catch (Exception ex)
            {
                r.Attempts++;
                r.LastError = ex.Message.Length > 300 ? ex.Message[..300] : ex.Message;
                log.LogWarning(ex, "Reminder {Id} failed (attempt {Attempt})", r.Id, r.Attempts);
            }
        }
        await db.SaveChangesAsync(ct);
    }

    /// <summary>At 7:00 Singapore time: each linked adult gets their day in one message.</summary>
    public async Task MorningDigestAsync(CancellationToken ct)
    {
        var now = SgTime.Now(clock);
        if (now.Hour != _o.MorningDigestHour) return;
        var today = DateOnly.FromDateTime(now);
        await using var db = await dbf.CreateDbContextAsync(ct);
        var key = today.ToString("yyyy-MM-dd");
        if (await db.JobRuns.AnyAsync(j => j.JobName == "morning-digest" && j.PeriodKey == key, ct)) return;

        var adults = await db.Members.Where(m => m.Role == MemberRole.Adult && m.TelegramChatId != null).ToListAsync(ct);
        var open = await db.Tasks.Where(t => t.DoneAtUtc == null && t.DueAtUtc != null).ToListAsync(ct);
        var fees = await db.Fees.Where(f => !f.IsArchived && f.CurrentDue != null).ToListAsync(ct);
        foreach (var adult in adults)
        {
            var mine = open.Where(t => t.AssigneeId == adult.Id && TaskRules.IsDueTodayOrOverdue(t, NowUtc)).ToList();
            var feesSoon = fees.Where(f => f.CurrentDue <= today.AddDays(3)).OrderBy(f => f.CurrentDue).ToList();
            if (mine.Count == 0 && feesSoon.Count == 0) continue;
            var lines = new List<string> { $"Good morning, {adult.Name}. {SgTime.ShortDate(today)}:" };
            lines.AddRange(mine.Select(t => $"• {t.Title}{(t.IsOverdue(NowUtc) ? " (overdue)" : "")}"));
            lines.AddRange(feesSoon.Select(f => $"• Fee: {f.Payee}, {SgTime.Countdown(today, f.CurrentDue!.Value).ToLowerInvariant()}"));
            try { await sender.SendAsync(adult.TelegramChatId!.Value, string.Join('\n', lines), ct); }
            catch (Exception ex) { log.LogWarning(ex, "Digest to {Member} failed", adult.Name); }
        }
        db.JobRuns.Add(new JobRun { JobName = "morning-digest", PeriodKey = key, CompletedAtUtc = NowUtc });
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Writes any calendar event that failed earlier: deadlines, fees and booked trips without an event id.</summary>
    public async Task CalendarCatchUpAsync(CancellationToken ct)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var today = SgTime.Today(clock);
        var deadlines = await db.Tasks.Where(t => t.IsImportant && t.DoneAtUtc == null && t.DueAtUtc != null && t.FamilyEventId == null).Take(20).ToListAsync(ct);
        foreach (var t in deadlines) await calendar.SyncTaskAsync(t, ct);
        var fees = await db.Fees.Where(f => !f.IsArchived && f.CurrentDue != null && f.PaymentsEventId == null).Take(20).ToListAsync(ct);
        foreach (var f in fees) await calendar.SyncFeeAsync(f, ct);
        var trips = await db.Trips.Include(t => t.Travellers).Where(t => t.Status == TripStatus.Booked && t.FamilyEventId == null).Take(10).ToListAsync(ct);
        foreach (var t in trips) await calendar.SyncTripAsync(t, ct);
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Makes sure the next quarterly goal review is on the Family calendar.</summary>
    public async Task GoalReviewAsync(CancellationToken ct)
    {
        var next = GoalReview.NextReview(SgTime.Today(clock));
        var key = next.ToString("yyyy-MM-dd");
        await using var db = await dbf.CreateDbContextAsync(ct);
        if (await db.JobRuns.AnyAsync(j => j.JobName == "goal-review" && j.PeriodKey == key, ct)) return;
        if (!await db.Goals.AnyAsync(ct)) return;
        if (await calendar.WriteGoalReviewAsync(next, ct) is null) return;
        db.JobRuns.Add(new JobRun { JobName = "goal-review", PeriodKey = key, CompletedAtUtc = NowUtc });
        await db.SaveChangesAsync(ct);
    }

    /// <summary>At 3 am: a copy of the database with VACUUM INTO, keeping the last N.</summary>
    public async Task BackupAsync(CancellationToken ct)
    {
        var now = SgTime.Now(clock);
        if (now.Hour != 3) return;
        var key = DateOnly.FromDateTime(now).ToString("yyyyMMdd");
        await using var db = await dbf.CreateDbContextAsync(ct);
        if (await db.JobRuns.AnyAsync(j => j.JobName == "backup" && j.PeriodKey == key, ct)) return;
        Directory.CreateDirectory(_o.BackupFolder);
        var target = Path.GetFullPath(Path.Combine(_o.BackupFolder, $"family-{key}.db"));
        if (!File.Exists(target))
        {
            await using var conn = new SqliteConnection(db.Database.GetConnectionString());
            await conn.OpenAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "VACUUM INTO $path";
            cmd.Parameters.AddWithValue("$path", target);
            await cmd.ExecuteNonQueryAsync(ct);
        }
        foreach (var old in new DirectoryInfo(_o.BackupFolder).GetFiles("family-*.db").OrderByDescending(f => f.Name).Skip(_o.BackupsToKeep))
            old.Delete();
        db.JobRuns.Add(new JobRun { JobName = "backup", PeriodKey = key, CompletedAtUtc = NowUtc });
        await db.SaveChangesAsync(ct);
        log.LogInformation("Backup written to {Path}", target);
    }

    /// <summary>Deletes circular drafts after 7 days and expired link and pairing codes.</summary>
    public async Task TidyAsync(CancellationToken ct)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var cutoff = NowUtc.AddDays(-7);
        await db.CircularDrafts.Where(d => d.CreatedAtUtc < cutoff).ExecuteDeleteAsync(ct);
        await db.TelegramLinkCodes.Where(c => c.ExpiresAtUtc < NowUtc).ExecuteDeleteAsync(ct);
        await db.WallPairingCodes.Where(c => c.ExpiresAtUtc < NowUtc).ExecuteDeleteAsync(ct);
        await db.Reminders.Where(r => r.SentAtUtc != null && r.SentAtUtc < NowUtc.AddDays(-30)).ExecuteDeleteAsync(ct);
    }
}
