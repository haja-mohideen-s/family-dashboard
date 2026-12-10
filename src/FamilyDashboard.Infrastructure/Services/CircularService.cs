using System.Text.Json;
using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Circulars;
using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed record CircularConfirmation(
    CircularReading Reading,
    bool CreateActions,
    int ActionAssigneeId);

public sealed record CircularSaved(string Summary);

/// <summary>Photo to event: read → draft → adult checks → saved. Nothing is saved without the confirm step.</summary>
public sealed class CircularService(
    ICircularReader reader, IDbContextFactory<AppDbContext> dbf, CalendarAppService calendar,
    TaskService tasks, FeeService fees, TimeProvider clock)
{
    public const int MaxImageBytes = 8 * 1024 * 1024;

    private async Task<CircularContext> ContextAsync(CancellationToken ct)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var kids = await db.Members.AsNoTracking().Where(m => m.Role == MemberRole.Child).OrderBy(m => m.SortOrder)
            .Select(m => new { m.Name, m.SchoolLevel }).ToListAsync(ct);
        return new CircularContext(SgTime.Today(clock), kids.Select(k => (k.Name, k.SchoolLevel)).ToList());
    }

    public async Task<(int DraftId, CircularReading Reading)> ReadPhotoAsync(byte[] image, string contentType, int byMemberId, CancellationToken ct = default)
    {
        if (image.Length == 0 || image.Length > MaxImageBytes) throw new InvalidOperationException("Use a photo under 8 MB.");
        if (!contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("That file isn't a photo.");
        var reading = await reader.ReadImageAsync(image, contentType, await ContextAsync(ct), ct);
        return (await SaveDraftAsync(reading, byMemberId, ct), reading);
    }

    public async Task<(int DraftId, CircularReading Reading)> ReadTextAsync(string text, int byMemberId, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(text)) throw new InvalidOperationException("Paste the circular's text first.");
        if (text.Length > 20000) text = text[..20000];
        var reading = await reader.ReadTextAsync(text, await ContextAsync(ct), ct);
        return (await SaveDraftAsync(reading, byMemberId, ct), reading);
    }

    private async Task<int> SaveDraftAsync(CircularReading reading, int byMemberId, CancellationToken ct)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var draft = new CircularDraft
        {
            CreatedById = byMemberId, Status = DraftStatus.Draft, CreatedAtUtc = clock.GetUtcNow().UtcDateTime,
            ExtractedJson = JsonSerializer.Serialize(reading),
        };
        db.CircularDrafts.Add(draft);
        await db.SaveChangesAsync(ct);
        return draft.Id;
    }

    public async Task<CircularSaved> ConfirmAsync(int draftId, CircularConfirmation c, int byMemberId, CancellationToken ct = default)
    {
        var r = c.Reading;
        if (string.IsNullOrWhiteSpace(r.Title)) throw new InvalidOperationException("Give the event a title.");
        if (r.Date is null) throw new InvalidOperationException("Pick the event date.");

        await using var db = await dbf.CreateDbContextAsync(ct);
        var draft = await db.CircularDrafts.FindAsync([draftId], ct) ?? throw new InvalidOperationException("This draft has expired. Take the photo again.");
        if (draft.Status != DraftStatus.Draft) throw new InvalidOperationException("This draft was already saved or discarded.");
        var child = r.Child is null ? null : await db.Members.FirstOrDefaultAsync(m => m.Name == r.Child, ct);

        var allDay = r.StartTime is null;
        var start = r.Date.Value.ToDateTime(r.StartTime ?? TimeOnly.MinValue);
        var end = allDay ? start.AddDays(1) : r.Date.Value.ToDateTime(r.EndTime is { } e && e > r.StartTime ? e : r.StartTime!.Value.AddHours(1));
        await calendar.AddAsync(new CalendarEvent
        {
            Calendar = CalendarKind.School,
            Title = r.Title.Trim(),
            Start = start, End = end, AllDay = allDay,
            Location = r.Location,
            MemberIds = child is null ? [] : [child.Id],
            Description = "Added from a school circular.",
        }, ct);

        var made = new List<string> { $"{r.Title} on {SgTime.ShortDate(r.Date.Value)}" };
        if (c.CreateActions)
        {
            foreach (var a in r.Actions)
            {
                var due = a.DueDate ?? r.Date.Value.AddDays(-1);
                if (a.Kind == CircularActionKind.Fee && a.Amount is { } amount)
                {
                    await fees.SaveAsync(new Fee
                    {
                        Payee = r.Title.Trim(), Purpose = a.Title, Amount = amount, Frequency = FeeFrequency.OneOff,
                        DueDate = due, ChildTagId = child?.Id, Method = PaymentMethod.PayNow,
                    }, byMemberId, ct);
                    made.Add($"fee {FeeSchedule.Money(amount)} due {SgTime.ShortDate(due)}");
                }
                else
                {
                    await tasks.SaveAsync(new TaskItem
                    {
                        Title = a.Title, AssigneeId = c.ActionAssigneeId, ChildTagId = child?.Id,
                        DueAtUtc = SgTime.ToUtc(due, new TimeOnly(20, 0)), DueAllDay = true,
                        ReminderAtUtc = SgTime.ToUtc(due.AddDays(-1), new TimeOnly(20, 0)),
                    }, byMemberId, ct);
                    made.Add($"task \"{a.Title}\" due {SgTime.ShortDate(due)}");
                }
            }
        }
        draft.Status = DraftStatus.Saved;
        draft.ExtractedJson = JsonSerializer.Serialize(r);
        await db.SaveChangesAsync(ct);
        return new CircularSaved(string.Join(". ", made) + ".");
    }

    public async Task DiscardAsync(int draftId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var draft = await db.CircularDrafts.FindAsync([draftId], ct);
        if (draft is null) return;
        draft.Status = DraftStatus.Discarded;
        await db.SaveChangesAsync(ct);
    }
}
