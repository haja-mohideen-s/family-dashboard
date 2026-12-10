using FamilyDashboard.Core.Members;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed class MemberService(IDbContextFactory<AppDbContext> dbf, ChangeNotifier notifier)
{
    public async Task<List<Member>> AllAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.Members.AsNoTracking().OrderBy(m => m.SortOrder).ThenBy(m => m.Id).ToListAsync(ct);
    }

    public async Task<bool> IsSetUpAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.Members.AnyAsync(m => m.Role == MemberRole.Adult && m.GoogleEmail != null, ct);
    }

    /// <summary>The adult allowed to sign in with this Google email, or null.</summary>
    public async Task<Member?> FindAdultByEmailAsync(string email, CancellationToken ct = default)
    {
        var normalised = email.Trim().ToLowerInvariant();
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.Members.AsNoTracking()
            .FirstOrDefaultAsync(m => m.Role == MemberRole.Adult && m.GoogleEmail == normalised, ct);
    }

    /// <summary>First run: creates the family. Emails are stored lower-case.</summary>
    public async Task SetUpFamilyAsync(IReadOnlyList<Member> members, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        if (await db.Members.AnyAsync(ct)) throw new InvalidOperationException("The family is already set up.");
        var order = 0;
        foreach (var m in members)
        {
            Validate(m);
            m.GoogleEmail = m.IsAdult ? m.GoogleEmail?.Trim().ToLowerInvariant() : null;
            m.SortOrder = order++;
            db.Members.Add(m);
        }
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Members);
    }

    public async Task UpdateAsync(Member edited, CancellationToken ct = default)
    {
        Validate(edited);
        await using var db = await dbf.CreateDbContextAsync(ct);
        var m = await db.Members.FindAsync([edited.Id], ct) ?? throw new InvalidOperationException("That member no longer exists.");
        if (await db.Members.AnyAsync(x => x.Id != m.Id && x.Colour == edited.Colour, ct))
            throw new InvalidOperationException("Someone else already has that colour.");
        m.Name = edited.Name.Trim();
        m.Colour = edited.Colour;
        m.SchoolLevel = string.IsNullOrWhiteSpace(edited.SchoolLevel) ? null : edited.SchoolLevel.Trim();
        if (m.IsAdult && !string.IsNullOrWhiteSpace(edited.GoogleEmail)) m.GoogleEmail = edited.GoogleEmail.Trim().ToLowerInvariant();
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Members);
    }

    public async Task UnlinkTelegramAsync(int memberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var m = await db.Members.FindAsync([memberId], ct);
        if (m is null) return;
        m.TelegramChatId = null;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Members);
    }

    private static void Validate(Member m)
    {
        if (string.IsNullOrWhiteSpace(m.Name)) throw new InvalidOperationException("Give every member a name.");
        if (m.IsAdult && (string.IsNullOrWhiteSpace(m.GoogleEmail) || !m.GoogleEmail.Contains('@')))
            throw new InvalidOperationException($"{m.Name} needs the Google email they sign in with.");
        if (!System.Text.RegularExpressions.Regex.IsMatch(m.Colour, "^#[0-9A-Fa-f]{6}$"))
            throw new InvalidOperationException("Pick a colour from the list.");
    }
}
