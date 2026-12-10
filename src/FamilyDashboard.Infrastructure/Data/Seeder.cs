using FamilyDashboard.Core.Calendar;
using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Goals;
using FamilyDashboard.Core.Grocery;
using FamilyDashboard.Core.Members;
using FamilyDashboard.Core.School;
using FamilyDashboard.Core.Tasks;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Core.Trips;
using FamilyDashboard.Infrastructure.Calendar;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Data;

public static class Seeder
{
    /// <summary>Every install: MOE school periods and a starter packing list. Never overwrites.</summary>
    public static async Task SeedReferenceDataAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (!await db.SchoolPeriods.AnyAsync(ct))
        {
            db.SchoolPeriods.AddRange(SchoolCalendar.Moe2026YearEnd());
            db.SchoolPeriods.AddRange(SchoolCalendar.Moe2027());
        }
        if (!await db.PackingItems.AnyAsync(p => p.TripId == null, ct))
        {
            string[] items = ["Passports", "Chargers and adaptor", "Swimwear", "Sunscreen", "Medicines and inhaler", "Light jackets for the plane",
                              "Toiletries", "Snacks for the flight", "Local cash", "Books and headphones for the kids"];
            db.PackingItems.AddRange(items.Select((n, i) => new PackingItem { Name = n, SortOrder = i }));
        }
        if (!await db.PreTripTemplates.AnyAsync(ct))
        {
            db.PreTripTemplates.AddRange(
                new PreTripTaskTemplate { Title = "Check passports are valid 6 months past return", DaysBefore = 30 },
                new PreTripTaskTemplate { Title = "Buy travel insurance", DaysBefore = 14 },
                new PreTripTaskTemplate { Title = "Book airport transport", DaysBefore = 3 },
                new PreTripTaskTemplate { Title = "Ask a neighbour to collect parcels", DaysBefore = 2 });
        }
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Demo mode: a believable family and week, dated around today so the screens look alive.</summary>
    public static async Task SeedDemoAsync(AppDbContext db, CalendarWriter writer, ICalendarGateway gateway, TimeProvider clock, CancellationToken ct = default)
    {
        if (await db.Members.AnyAsync(ct)) return;
        var today = SgTime.Today(clock);
        var now = clock.GetUtcNow().UtcDateTime;
        DateTime At(int days, int h, int m = 0) => SgTime.ToUtc(today.AddDays(days), new TimeOnly(h, m));

        var haja = new Member { Name = "Haja", Colour = "#2B59C3", Role = MemberRole.Adult, GoogleEmail = "parent1@example.com", SortOrder = 0, TelegramChatId = 1001 };
        var mira = new Member { Name = "Mira", Colour = "#8A3FB8", Role = MemberRole.Adult, GoogleEmail = "parent2@example.com", SortOrder = 1 };
        var zara = new Member { Name = "Zara", Colour = "#D6336C", Role = MemberRole.Child, SchoolLevel = "P5", SortOrder = 2 };
        var ilyas = new Member { Name = "Ilyas", Colour = "#13896F", Role = MemberRole.Child, SchoolLevel = "P3", SortOrder = 3 };
        db.Members.AddRange(haja, mira, zara, ilyas);
        await db.SaveChangesAsync(ct);

        var tasks = new List<TaskItem>
        {
            new() { Title = "Return Zara's CCA consent form", AssigneeId = haja.Id, ChildTagId = zara.Id, DueAtUtc = At(-1, 9), ReminderAtUtc = At(-1, 8) },
            new() { Title = "Book aircon servicing", AssigneeId = haja.Id, DueAtUtc = At(0, 17), ReminderAtUtc = At(0, 16, 30) },
            new() { Title = "Buy swim goggles for Ilyas", AssigneeId = mira.Id, ChildTagId = ilyas.Id, DueAtUtc = At(0, 18), ReminderAtUtc = At(0, 17, 30) },
            new() { Title = "Order P5 and P3 books", AssigneeId = mira.Id, DueAtUtc = At(6, 9), DueAllDay = true, IsImportant = true, ReminderAtUtc = At(5, 9) },
            new() { Title = "Renew road tax", AssigneeId = haja.Id, DueAtUtc = At(13, 9), DueAllDay = true, IsImportant = true },
            new() { Title = "Student care form for next year", AssigneeId = mira.Id, ChildTagId = ilyas.Id, DueAtUtc = At(21, 9), DueAllDay = true, IsImportant = true },
            new() { Title = "Water the plants", AssigneeId = mira.Id, DueAtUtc = At(2, 9), Repeat = RepeatRule.Weekly },
            new() { Title = "Pick up school uniforms", AssigneeId = mira.Id, ChildTagId = zara.Id, DueAtUtc = At(-2, 12), DoneAtUtc = At(-2, 11), DoneById = mira.Id },
            new() { Title = "Pay piano deposit", AssigneeId = haja.Id, DueAtUtc = At(-3, 12), DoneAtUtc = At(-3, 10), DoneById = haja.Id },
        };
        foreach (var t in tasks) t.CreatedAtUtc = now;
        db.Tasks.AddRange(tasks);

        var terms = SchoolCalendar.TermStarts(SchoolCalendar.Moe2027());
        Fee Monthly(string payee, string purpose, decimal amount, int offset, PaymentMethod method, bool auto, Member? child = null)
        {
            var due = today.AddDays(offset);
            return new Fee { Payee = payee, Purpose = purpose, Amount = amount, Frequency = FeeFrequency.Monthly, DueDay = due.Day,
                             CurrentDue = due, Method = method, IsAutoDebit = auto, ChildTagId = child?.Id };
        }
        var tuitionDue = new DateOnly(today.Year, today.Month, 1);
        var tuition = new Fee { Payee = "Maths tuition", Purpose = "Zara, weekly class", Amount = 320, Frequency = FeeFrequency.Monthly, DueDay = 1,
                                CurrentDue = tuitionDue.AddMonths(1), LastPaidDate = tuitionDue, Method = PaymentMethod.BankTransfer, ChildTagId = zara.Id };
        var fees = new List<Fee>
        {
            tuition,
            Monthly("School fees", "Miscellaneous fees", 13, -1, PaymentMethod.Giro, true, ilyas),
            Monthly("Piano lessons", "Zara, Monday lessons", 240, 4, PaymentMethod.PayNow, false, zara),
            Monthly("Home internet", "Fibre plan", 49.90m, 10, PaymentMethod.Giro, true),
            Monthly("Student care", "Ilyas, after school", 380, 18, PaymentMethod.Giro, true, ilyas),
            new() { Payee = "Swim school", Purpose = "Ilyas, term lessons", Amount = 150, Frequency = FeeFrequency.Termly,
                    CurrentDue = FeeSchedule.FirstDue(new Fee { Frequency = FeeFrequency.Termly }, today, terms), Method = PaymentMethod.PayNow, ChildTagId = ilyas.Id },
            new() { Payee = "Car insurance", Purpose = "Renewal", Amount = 1180, Frequency = FeeFrequency.Yearly, DueDate = today.AddDays(44),
                    CurrentDue = today.AddDays(44), Method = PaymentMethod.Card },
        };
        db.Fees.AddRange(fees);
        await db.SaveChangesAsync(ct);
        db.FeePayments.Add(new FeePayment { FeeId = tuition.Id, CycleDue = tuitionDue, Amount = 320, PaidOn = tuitionDue, ConfirmedById = haja.Id });

        GroceryItem G(string name, string qty, Member by, bool isChecked = false, bool usual = false) =>
            new() { Name = name, Quantity = qty, Category = GroceryCategories.Guess(name), AddedById = by.Id, IsChecked = isChecked,
                    CheckedAtUtc = isChecked ? now.AddDays(-2) : null, IsUsual = usual, UpdatedAtUtc = now };
        db.Grocery.AddRange(
            G("Bananas", "1 bunch", haja), G("Kai lan", "2 packs", mira), G("Fresh milk", "2 L", mira, usual: true),
            G("Greek yoghurt", "1 tub", haja), G("Wholemeal bread", "1 loaf", haja, usual: true), G("Dishwashing liquid", "1", mira),
            G("Kitchen towels", "6 rolls", haja), G("Jasmine rice", "5 kg", mira, true, true), G("Tomatoes", "", haja, true), G("Cheddar", "", mira, true));

        Goal NewGoal(string title, string why, Member? owner, GoalCategory cat, DateOnly target, params (string T, int Days, bool Done)[] ms) => new()
        {
            Title = title, Why = why, OwnerMemberId = owner?.Id, Category = cat, TargetDate = target,
            Milestones = ms.Select((m, i) => new Milestone { Title = m.T, TargetDate = today.AddDays(m.Days), IsDone = m.Done, SortOrder = i,
                                                             DoneAtUtc = m.Done ? now.AddDays(m.Days) : null }).ToList(),
        };
        db.Goals.AddRange(
            NewGoal("Ilyas swims 50 m on his own", "So he is safe at any pool or beach.", ilyas, GoalCategory.Health, today.AddDays(100),
                ("Stage 1 badge", -150, true), ("Stage 2 badge", -60, true), ("Stage 3 test", 9, false), ("Stage 4 test", 60, false), ("50 m swim", 100, false)),
            NewGoal("Zara reads 30 books this year", "Reading for fun before P5 gets busy.", zara, GoalCategory.Education, today.AddDays(21),
                ("10 books", -240, true), ("20 books", -110, true), ("30 books", 21, false)),
            NewGoal("Redo the kids' bedroom", "Two desks before school starts.", null, GoalCategory.Home, today.AddDays(100),
                ("Pick a layout", -60, true), ("Get three quotes", -20, true), ("Choose contractor", 36, false), ("Works done", 100, false)),
            NewGoal("Six months of expenses set aside", "A buffer for surprises.", null, GoalCategory.Finance, today.AddDays(190),
                ("Two months", -300, true), ("Four months", -120, true), ("Six months", 190, false)));

        var packing = await db.PackingItems.Where(p => p.TripId == null).OrderBy(p => p.SortOrder).ToListAsync(ct);
        var penang = new Trip
        {
            Name = "Penang", Destination = "Penang, Malaysia", Start = today.AddDays(10), End = today.AddDays(14), Status = TripStatus.Booked, Budget = 2600,
            Travellers = new[] { haja, mira, zara, ilyas }.Select(m => new TripTraveller { MemberId = m.Id }).ToList(),
            Bookings =
            [
                new() { Type = "Flights", Provider = "Scoot", Note = "8:10 am, seats together", Date = today.AddDays(10), Cost = 960 },
                new() { Type = "Hotel", Provider = "Gurney Drive", Note = "4 nights, family room, breakfast", Date = today.AddDays(10), Cost = 880 },
                new() { Type = "Theme park", Provider = "Escape", Note = "4 tickets", Date = today.AddDays(12), Cost = 150 },
            ],
            Packing = packing.Select((p, i) => new PackingItem { Name = p.Name, SortOrder = i, IsPacked = i is 0 or 3 }).ToList(),
        };
        db.Trips.AddRange(
            penang,
            new Trip { Name = "Hokkaido", Destination = "Japan", Start = new DateOnly(2027, 6, 7), End = new DateOnly(2027, 6, 14), Status = TripStatus.Idea, Budget = 9000 },
            new Trip { Name = "Bintan", Destination = "Indonesia", Start = new DateOnly(2027, 9, 5), End = new DateOnly(2027, 9, 7), Status = TripStatus.Planning, Budget = 1600 },
            new Trip { Name = "Melaka", Destination = "Malaysia", Start = today.AddDays(-90), End = today.AddDays(-87), Status = TripStatus.Done });
        await db.SaveChangesAsync(ct);

        db.Tasks.AddRange(
            new TaskItem { Title = "Check passports (Penang)", AssigneeId = haja.Id, TripId = penang.Id, DueAtUtc = At(8, 9), DueAllDay = true, CreatedAtUtc = now },
            new TaskItem { Title = "Buy travel insurance (Penang)", AssigneeId = mira.Id, TripId = penang.Id, DueAtUtc = At(5, 9), DueAllDay = true, CreatedAtUtc = now },
            new TaskItem { Title = "Book airport taxi (Penang)", AssigneeId = haja.Id, TripId = penang.Id, DueAtUtc = At(-1, 9), DueAllDay = true, DoneAtUtc = At(-1, 10), DoneById = haja.Id, CreatedAtUtc = now });
        await db.SaveChangesAsync(ct);

        // App-owned events, written the same way the real app writes them.
        foreach (var t in db.Tasks.Local.Where(t => t.IsImportant)) await writer.SyncTaskAsync(t, ct);
        foreach (var f in fees) await writer.SyncFeeAsync(f, ct);
        await writer.SyncTripAsync(penang, ct);
        foreach (var p in await db.SchoolPeriods.ToListAsync(ct)) await writer.SyncSchoolPeriodAsync(p, ct);
        await db.SaveChangesAsync(ct);

        // Events "added in Google Calendar" by the family.
        async Task Ev(int day, int h, int m, int minutes, string title, string? place, params Member[] who) =>
            await gateway.UpsertAsync(new CalendarEvent
            {
                Calendar = CalendarKind.Family, Title = title, Location = place,
                Start = today.AddDays(day).ToDateTime(new TimeOnly(h, m)), End = today.AddDays(day).ToDateTime(new TimeOnly(h, m)).AddMinutes(minutes),
                MemberIds = who.Select(x => x.Id).ToList(),
            }, ct);
        await Ev(0, 7, 45, 240, "Holiday swim camp", "Kallang pool", ilyas);
        await Ev(0, 10, 30, 60, "Dentist check-up", "Novena", haja);
        await Ev(0, 14, 0, 60, "Piano lesson", "Home, online", zara);
        await Ev(0, 16, 30, 30, "Collect Ilyas from camp", "Kallang pool", mira, ilyas);
        await Ev(0, 19, 30, 150, "Dinner at Nana's", "Tampines");
        await Ev(-2, 19, 0, 60, "Yoga", null, mira);
        await Ev(-1, 10, 0, 120, "Art workshop", "Esplanade", zara);
        await Ev(1, 20, 0, 120, "Dinner out, just us", null, haja, mira);
        await Ev(2, 11, 0, 180, "Aryan's birthday party", "Bishan", ilyas);
        await Ev(3, 8, 0, 180, "Cycling, East Coast", "East Coast Park");
        await Ev(5, 9, 0, 60, "Swim stage 3 test", "Kallang pool", ilyas);
        await gateway.UpsertAsync(new CalendarEvent { Calendar = CalendarKind.Holidays, Title = "Christmas Day", AllDay = true,
            Start = new DateTime(today.Year, 12, 25), End = new DateTime(today.Year, 12, 26) }, ct);
        await gateway.UpsertAsync(new CalendarEvent { Calendar = CalendarKind.Holidays, Title = "New Year's Day", AllDay = true,
            Start = new DateTime(today.Year + 1, 1, 1), End = new DateTime(today.Year + 1, 1, 2) }, ct);
    }
}
