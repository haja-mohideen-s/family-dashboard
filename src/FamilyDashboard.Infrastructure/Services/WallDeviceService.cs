using System.Security.Cryptography;
using System.Text;
using FamilyDashboard.Core;
using FamilyDashboard.Infrastructure.Data;
using Microsoft.EntityFrameworkCore;

namespace FamilyDashboard.Infrastructure.Services;

/// <summary>
/// The kitchen tablet signs in once with a pairing code and gets a long-lived, read-only, revocable token.
/// Only the token's hash is stored.
/// </summary>
public sealed class WallDeviceService(IDbContextFactory<AppDbContext> dbf, TimeProvider clock)
{
    public static readonly TimeSpan PairingLifetime = TimeSpan.FromMinutes(10);

    public async Task<WallPairingCode> NewPairingCodeAsync(string deviceName, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var code = new WallPairingCode
        {
            Code = RandomNumberGenerator.GetInt32(100000, 1000000).ToString(),
            DeviceName = string.IsNullOrWhiteSpace(deviceName) ? "Kitchen tablet" : deviceName.Trim(),
            ExpiresAtUtc = clock.GetUtcNow().UtcDateTime + PairingLifetime,
        };
        db.WallPairingCodes.Add(code);
        await db.SaveChangesAsync(ct);
        return code;
    }

    /// <summary>Exchanges a pairing code for a device token. Returns null when the code is wrong or expired.</summary>
    public async Task<(int DeviceId, string Token)?> PairAsync(string code, CancellationToken ct = default)
    {
        code = new string((code ?? "").Where(char.IsDigit).ToArray());
        await using var db = await dbf.CreateDbContextAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var pairing = await db.WallPairingCodes.FirstOrDefaultAsync(c => c.Code == code && c.ExpiresAtUtc > now, ct);
        if (pairing is null) return null;
        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
        var device = new WallDevice { Name = pairing.DeviceName, TokenHash = Hash(token), CreatedAtUtc = now, LastSeenAtUtc = now };
        db.WallDevices.Add(device);
        db.WallPairingCodes.Remove(pairing);
        await db.SaveChangesAsync(ct);
        return (device.Id, token);
    }

    /// <summary>True when the token belongs to a device that hasn't been revoked.</summary>
    public async Task<bool> ValidateAsync(int deviceId, string token, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var device = await db.WallDevices.FindAsync([deviceId], ct);
        if (device is null || device.RevokedAtUtc is not null) return false;
        if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(device.TokenHash), Encoding.UTF8.GetBytes(Hash(token)))) return false;
        var now = clock.GetUtcNow().UtcDateTime;
        if (device.LastSeenAtUtc is null || now - device.LastSeenAtUtc > TimeSpan.FromMinutes(30))
        {
            device.LastSeenAtUtc = now;
            await db.SaveChangesAsync(ct);
        }
        return true;
    }

    public async Task<List<WallDevice>> ListAsync(CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        return await db.WallDevices.AsNoTracking().Where(d => d.RevokedAtUtc == null).OrderBy(d => d.CreatedAtUtc).ToListAsync(ct);
    }

    public async Task RevokeAsync(int deviceId, CancellationToken ct = default)
    {
        await using var db = await dbf.CreateDbContextAsync(ct);
        var device = await db.WallDevices.FindAsync([deviceId], ct);
        if (device is null) return;
        device.RevokedAtUtc = clock.GetUtcNow().UtcDateTime;
        await db.SaveChangesAsync(ct);
    }

    private static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
