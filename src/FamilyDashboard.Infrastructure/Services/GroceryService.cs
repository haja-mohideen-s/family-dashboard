using FamilyDashboard.Core.Grocery;
using FamilyDashboard.Infrastructure.Data;
using FamilyDashboard.Infrastructure.Live;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

public sealed class GroceryService(IDbContextFactory<AppDbContext> dbf, ChangeNotifier notifier, TimeProvider clock)
{
    public async Task<List<GroceryItem>> ListAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.Grocery.AsNoTracking().OrderBy(g => g.Name).ToListAsync(ct);
    }

    /// <summary>Adds "2 x milk" style input. An item already in Recent is put back instead of duplicated.</summary>
    public async Task<GroceryItem?> AddAsync(string input, int byMemberId, string? category = null, CancellationToken ct = default)
    {
        var (name, qty) = GroceryCategories.Parse(input);
        if (name.Length == 0) return null;
        if (name.Length > 80) name = name[..80];
        await using var db = await dbf.CreateDbContextAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var existing = await db.Grocery.FirstOrDefaultAsync(g => g.Name.ToLower() == name.ToLower(), ct);
        if (existing is not null)
        {
            existing.IsChecked = false;
            existing.CheckedAtUtc = null;
            if (qty.Length > 0) existing.Quantity = qty;
            existing.AddedById = byMemberId;
            existing.UpdatedAtUtc = now;
        }
        else
        {
            existing = new GroceryItem
            {
                Name = name, Quantity = qty, Category = category ?? GroceryCategories.Guess(name),
                AddedById = byMemberId, UpdatedAtUtc = now,
            };
            db.Grocery.Add(existing);
        }
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Grocery, byMemberId, $"added {name.ToLowerInvariant()}");
        return existing;
    }

    /// <summary>Ticks an item off (it moves to Recent) or puts it back on the list.</summary>
    public async Task SetCheckedAsync(int id, bool isChecked, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var item = await db.Grocery.FindAsync([id], ct);
        if (item is null) return;
        item.IsChecked = isChecked;
        item.CheckedAtUtc = isChecked ? clock.GetUtcNow().UtcDateTime : null;
        if (!isChecked) item.AddedById = byMemberId;
        item.UpdatedAtUtc = clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Grocery, byMemberId, $"{(isChecked ? "ticked" : "re-added")} {item.Name.ToLowerInvariant()}");
    }

    public async Task SetCategoryAsync(int id, string category, int byMemberId, CancellationToken ct = default)
    {
        if (!GroceryCategories.All.Contains(category)) return;
        await using var db = await dbf.CreateDbContextAsync(ct);
        var item = await db.Grocery.FindAsync([id], ct);
        if (item is null) return;
        item.Category = category;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Grocery, byMemberId);
    }

    public async Task SetUsualAsync(int id, bool usual, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var item = await db.Grocery.FindAsync([id], ct);
        if (item is null) return;
        item.IsUsual = usual;
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Grocery, byMemberId);
    }

    /// <summary>After shopping: removes ticked items. Usual items stay in Recent for one-tap re-add.</summary>
    public async Task<int> ClearCheckedAsync(int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var gone = await db.Grocery.Where(g => g.IsChecked && !g.IsUsual).ToListAsync(ct);
        db.Grocery.RemoveRange(gone);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Grocery, byMemberId, "cleared ticked items");
        return gone.Count;
    }

    public async Task DeleteAsync(int id, int byMemberId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var item = await db.Grocery.FindAsync([id], ct);
        if (item is null) return;
        db.Grocery.Remove(item);
        await db.SaveChangesAsync(ct);
        notifier.Publish(Topics.Grocery, byMemberId);
    }
}
