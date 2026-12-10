using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.Safety;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Core.Trips;
using FamilyDashboard.Infrastructure.Calendar;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed class TripService(IDbContextFactory<AppDbContext> dbf, CalendarWriter calendar, ChangeNotifier notifier, TimeProvider clock)
{
    public async Task<List<Trip>> ListAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.Trips.AsNoTracking().Include(t => t.Travellers).Include(t => t.Bookings).Include(t => t.Packing)
            .AsSplitQuery().ToListAsync(ct);
    }

    public async Task<Trip?> GetAsync(int id, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var trip = await db.Trips.AsNoTracking().Include(t => t.Travellers).Include(t => t.Bookings).Include(t => t.Packing)
            .AsSplitQuery().FirstOrDefaultAsync(t => t.Id == id, ct);
        if (trip is not null)
        {
            trip.Packing = trip.Packing.OrderBy(p => p.SortOrder).ThenBy(p => p.Id).ToList();
            trip.Bookings = trip.Bookings.OrderBy(b => b.Date ?? DateOnly.MaxValue).ToList();
        }
        return trip;
    }

    /// <summary>Creates a trip, copying the master packing list and the pre-trip tasks.</summary>
    public async Task<Trip> CreateAsync(Trip draft, IReadOnlyList<int> travellerIds, int byMemberId, CancellationToken ct = default)
    {
        Validate(draft);
        await using var db = await dbf.CreateDbContextAsync(ct);
        var trip = new Trip
        {
            Name = draft.Name.Trim(), Destination = draft.Destination.Trim(), Start = draft.Start, End = draft.End,
            Status = draft.Status, Budget = draft.Budget,
            Travellers = travellerIds.Distinct().Select(id => new TripTraveller { MemberId = id }).ToList(),
        };
        var template = await db.PackingItems.Where(p => p.TripId == null).OrderBy(p => p.SortOrder).ToListAsync(ct);
        trip.Packing = template.Select(p => new PackingItem { Name = p.Name, SortOrder = p.SortOrder }).ToList();
        db.Trips.Add(trip);
        await db.SaveChangesAsync(ct);

        if (trip.Start is { } start)
        {
            var adults = await db.Members.Where(m => m.Role == MemberRole.Adult).OrderBy(m => m.SortOrder).Select(m => m.Id).ToListAsync(ct);
            var templates = await db.PreTripTemplates.ToListAsync(ct);
            foreach (var t in templates)
            {
                var due = start.AddDays(-Math.Max(t.DaysBefore, 0));
                if (due < SgTime.Today(clock)) due = SgTime.Today(clock);
                db.Tasks.Add(new TaskItem
                {
                    Title = $"{t.Title} ({trip.Name})",
                    AssigneeId = t.DefaultAssigneeId ?? (adults.Contains(byMemberId) ? byMemberId : adults.FirstOrDefault()),
                    DueAtUtc = SgTime.ToUtc(due, new TimeOnly(9, 0)),
                    DueAllDay = true,
                    ReminderAtUtc = SgTime.ToUtc(due, new TimeOnly(9, 0)),
                    TripId = trip.Id,
                    CreatedAtUtc = clock.GetUtcNow().UtcDateTime,
                });
            }
            await db.SaveChangesAsync(ct);
        }
        await calendar.SyncTripAsync(trip, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId, trip.Name);
        notifier.Publish(Topics.Tasks, byMemberId);
        return trip;
    }

    public async Task UpdateAsync(Trip edited, IReadOnlyList<int> travellerIds, int byMemberId, CancellationToken ct = default)
    {
        Validate(edited);
        await using var db = await dbf.CreateDbContextAsync(ct);
        var trip = await db.Trips.Include(t => t.Travellers).FirstOrDefaultAsync(t => t.Id == edited.Id, ct)
                   ?? throw new InvalidOperationException("That trip was deleted.");
        trip.Name = edited.Name.Trim();
        trip.Destination = edited.Destination.Trim();
        trip.Start = edited.Start;
        trip.End = edited.End;
        trip.Status = edited.Status;
        trip.Budget = edited.Budget;
        trip.Travellers.Clear();
        foreach (var id in travellerIds.Distinct()) trip.Travellers.Add(new TripTraveller { TripId = trip.Id, MemberId = id });
        await db.SaveChangesAsync(ct);
        await calendar.SyncTripAsync(trip, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId, trip.Name);
    }

    public async Task SetStatusAsync(int tripId, TripStatus status, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var trip = await db.Trips.Include(t => t.Travellers).FirstOrDefaultAsync(t => t.Id == tripId, ct);
        if (trip is null) return;
        if (status == TripStatus.Booked && (trip.Start is null || trip.End is null))
            throw new InvalidOperationException("Pick the trip dates before marking it booked.");
        trip.Status = status;
        await calendar.SyncTripAsync(trip, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId, trip.Name);
    }

    public async Task DeleteAsync(int tripId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var trip = await db.Trips.FindAsync([tripId], ct);
        if (trip is null) return;
        trip.Status = TripStatus.Idea;
        await calendar.SyncTripAsync(trip, ct);
        db.Tasks.RemoveRange(db.Tasks.Where(t => t.TripId == tripId && t.DoneAtUtc == null));
        db.Trips.Remove(trip);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId);
        notifier.Publish(Topics.Tasks, byMemberId);
    }

    public async Task TogglePackedAsync(int itemId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var item = await db.PackingItems.FindAsync([itemId], ct);
        if (item is null) return;
        item.IsPacked = !item.IsPacked;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId);
    }

    /// <summary>Adds to a trip's packing list, or to the master template when tripId is null.</summary>
    public async Task AddPackingAsync(int? tripId, string name, int byMemberId, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(name)) return;
        await using var db = await dbf.CreateDbContextAsync(ct);
        var max = await db.PackingItems.Where(p => p.TripId == tripId).Select(p => (int?)p.SortOrder).MaxAsync(ct) ?? 0;
        db.PackingItems.Add(new PackingItem { TripId = tripId, Name = name.Trim(), SortOrder = max + 1 });
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId);
    }

    public async Task RemovePackingAsync(int itemId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var item = await db.PackingItems.FindAsync([itemId], ct);
        if (item is null) return;
        db.PackingItems.Remove(item);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId);
    }

    public async Task<List<PackingItem>> PackingTemplateAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.PackingItems.AsNoTracking().Where(p => p.TripId == null).OrderBy(p => p.SortOrder).ToListAsync(ct);
    }

    public async Task<List<PreTripTaskTemplate>> PreTripTemplatesAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.PreTripTemplates.AsNoTracking().OrderByDescending(p => p.DaysBefore).ToListAsync(ct);
    }

    public async Task AddPreTripTemplateAsync(string title, int daysBefore, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(title)) return;
        await using var db = await dbf.CreateDbContextAsync(ct);
        db.PreTripTemplates.Add(new PreTripTaskTemplate { Title = title.Trim(), DaysBefore = Math.Clamp(daysBefore, 0, 365) });
        await db.SaveChangesAsync(ct);
    }

    public async Task RemovePreTripTemplateAsync(int id, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var t = await db.PreTripTemplates.FindAsync([id], ct);
        if (t is null) return;
        db.PreTripTemplates.Remove(t);
        await db.SaveChangesAsync(ct);
    }

    public async Task AddBookingAsync(Booking booking, int byMemberId, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(booking.Type) && string.IsNullOrWhiteSpace(booking.Provider))
            throw new InvalidOperationException("Say what was booked.");
        SensitiveNumberGuard.Ensure(booking.Note, "Booking note");
        SensitiveNumberGuard.Ensure(booking.Provider, "Provider");
        await using var db = await dbf.CreateDbContextAsync(ct);
        db.Bookings.Add(new Booking
        {
            TripId = booking.TripId, Type = booking.Type.Trim(), Provider = booking.Provider.Trim(),
            Note = string.IsNullOrWhiteSpace(booking.Note) ? null : booking.Note.Trim(), Date = booking.Date, Cost = booking.Cost,
        });
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId);
    }

    public async Task RemoveBookingAsync(int id, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var b = await db.Bookings.FindAsync([id], ct);
        if (b is null) return;
        db.Bookings.Remove(b);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Trips, byMemberId);
    }

    private static void Validate(Trip t)
    {
        if (string.IsNullOrWhiteSpace(t.Name)) throw new InvalidOperationException("Give the trip a name.");
        if (t.Start is { } s && t.End is { } e && e < s) throw new InvalidOperationException("The trip ends before it starts.");
        if (t.Status == TripStatus.Booked && (t.Start is null || t.End is null))
            throw new InvalidOperationException("Pick the trip dates before marking it booked.");
    }
}
