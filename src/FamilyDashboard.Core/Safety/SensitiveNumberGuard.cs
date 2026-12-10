using System.Text.RegularExpressions;

namespace FamilyDashboard.Core.Safety;

/// <summary>
/// The app stores no bank, card or account numbers. Free-text fields are checked for long digit runs
/// (with or without spaces or dashes) and refused with a plain explanation.
/// </summary>
public static partial class SensitiveNumberGuard
{
    // 9 or more digits, allowing single spaces or dashes between them (card, bank account, NRIC-like numbers).
    [GeneratedRegex(@"(?:\d[ -]?){9,}\d?")]
    private static partial Regex LongNumber();

    public const string Message = "This looks like an account or card number. The app doesn't store those: leave it out.";

    public static bool LooksSensitive(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return false;
        foreach (Match m in LongNumber().Matches(text))
        {
            var digits = m.Value.Count(char.IsDigit);
            if (digits >= 9) return true;
        }
        return false;
    }

    public static void Ensure(string? text, string field)
    {
        if (LooksSensitive(text)) throw new SensitiveDataException(field);
    }
}

public sealed class SensitiveDataException(string field) : Exception(SensitiveNumberGuard.Message)
{
    public string Field { get; } = field;
}
