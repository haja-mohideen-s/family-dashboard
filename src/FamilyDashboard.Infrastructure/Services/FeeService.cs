using FamilyDashboard.Core.Fees;
using FamilyDashboard.Core.Safety;
using FamilyDashboard.Core.School;
using FamilyDashboard.Core.Time;
using FamilyDashboard.Infrastructure.Calendar;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed record FeeBoard(List<Fee> Fees, List<FeePayment> Payments, FeeTotals Totals, IReadOnlyList<DateOnly> TermStarts);

public sealed class FeeService(IDbContextFactory<AppDbContext> dbf, CalendarWriter calendar, ChangeNotifier notifier, TimeProvider clock)
{
    public async Task<FeeBoard> BoardAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var fees = await db.Fees.AsNoTracking().Where(f => !f.IsArchived).ToListAsync(ct);
        var payments = await db.FeePayments.AsNoTracking().ToListAsync(ct);
        var terms = await TermStartsAsync(db, ct);
        var today = SgTime.Today(clock);
        var totals = FeeSchedule.Totals(fees, payments, today, terms);
        return new FeeBoard(fees.OrderBy(f => f.CurrentDue ?? DateOnly.MaxValue).ThenBy(f => f.Payee).ToList(), payments, totals, terms);
    }

    private static async Task<IReadOnlyList<DateOnly>> TermStartsAsync(AppDbContext db, CancellationToken ct) =>
        SchoolCalendar.TermStarts(await db.SchoolPeriods.AsNoTracking().ToListAsync(ct));

    public async Task<Fee> SaveAsync(Fee edited, int byMemberId, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(edited.Payee)) throw new InvalidOperationException("Who is the fee paid to?");
        if (edited.Amount <= 0) throw new InvalidOperationException("Enter the amount in SGD.");
        if (edited.Frequency == FeeFrequency.Monthly && edited.DueDay is not (>= 1 and <= 31)) throw new InvalidOperationException("Pick the day of the month it's due.");
        if (edited.Frequency is FeeFrequency.Yearly or FeeFrequency.OneOff && edited.DueDate is null) throw new InvalidOperationException("Pick the due date.");
        SensitiveNumberGuard.Ensure(edited.Notes, "Notes");
        SensitiveNumberGuard.Ensure(edited.Purpose, "Purpose");
        SensitiveNumberGuard.Ensure(edited.Payee, "Payee");

        await using var db = await dbf.CreateDbContextAsync(ct);
        var terms = await TermStartsAsync(db, ct);
        var today = SgTime.Today(clock);
        Fee fee;
        var scheduleChanged = true;
        if (edited.Id == 0)
        {
            fee = new Fee();
            db.Fees.Add(fee);
        }
        else
        {
            fee = await db.Fees.FindAsync([edited.Id], ct) ?? throw new InvalidOperationException("That fee was deleted.");
            scheduleChanged = fee.Frequency != edited.Frequency || fee.DueDay != edited.DueDay || fee.DueDate != edited.DueDate;
        }
        fee.Payee = edited.Payee.Trim();
        fee.Purpose = edited.Purpose?.Trim() ?? "";
        fee.ChildTagId = edited.ChildTagId;
        fee.Amount = Math.Round(edited.Amount, 2);
        fee.Frequency = edited.Frequency;
        fee.DueDay = edited.Frequency == FeeFrequency.Monthly ? edited.DueDay : null;
        fee.DueDate = edited.Frequency is FeeFrequency.Yearly or FeeFrequency.OneOff ? edited.DueDate : null;
        fee.Method = edited.Method;
        fee.IsAutoDebit = edited.IsAutoDebit;
        fee.Notes = string.IsNullOrWhiteSpace(edited.Notes) ? null : edited.Notes.Trim();
        if (scheduleChanged)
        {
            var from = fee.LastPaidDate is { } paid && paid >= today ? paid.AddDays(1) : today;
            fee.CurrentDue = fee.Frequency == FeeFrequency.OneOff ? fee.DueDate : FeeSchedule.FirstDue(fee, from, terms);
        }
        await db.SaveChangesAsync(ct);
        await calendar.SyncFeeAsync(fee, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Fees, byMemberId);
        return fee;
    }

    /// <summary>"Mark paid" or "Yes, it went through". Returns the payment so it can be undone.</summary>
    public async Task<FeePayment> MarkPaidAsync(int feeId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var fee = await db.Fees.FindAsync([feeId], ct) ?? throw new InvalidOperationException("That fee was deleted.");
        var terms = await TermStartsAsync(db, ct);
        var payment = FeeSchedule.MarkPaid(fee, SgTime.Today(clock), byMemberId, terms);
        db.FeePayments.Add(payment);
        await db.SaveChangesAsync(ct);
        await calendar.SyncFeeAsync(fee, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Fees, byMemberId, fee.Payee);
        return payment;
    }

    public async Task UndoPaidAsync(int paymentId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var payment = await db.FeePayments.FindAsync([paymentId], ct);
        if (payment is null) return;
        var fee = await db.Fees.FindAsync([payment.FeeId], ct);
        if (fee is null) return;
        var previous = await db.FeePayments.Where(p => p.FeeId == fee.Id && p.Id != payment.Id)
            .OrderByDescending(p => p.PaidOn).Select(p => (DateOnly?)p.PaidOn).FirstOrDefaultAsync(ct);
        FeeSchedule.UndoPaid(fee, payment, previous);
        db.FeePayments.Remove(payment);
        await db.SaveChangesAsync(ct);
        await calendar.SyncFeeAsync(fee, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Fees, byMemberId, fee.Payee);
    }

    /// <summary>"Not yet" on an auto-debit: ask again tomorrow.</summary>
    public async Task NotYetAsync(int feeId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var fee = await db.Fees.FindAsync([feeId], ct);
        if (fee is null) return;
        fee.AskAgainOn = SgTime.Today(clock).AddDays(1);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Fees, byMemberId);
    }

    public async Task ArchiveAsync(int feeId, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var fee = await db.Fees.FindAsync([feeId], ct);
        if (fee is null) return;
        fee.IsArchived = true;
        await calendar.SyncFeeAsync(fee, ct);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Fees, byMemberId);
    }
}
