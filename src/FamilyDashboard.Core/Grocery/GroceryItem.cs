using System.Text.RegularExpressions;

namespace FamilyDashboard.Core.Grocery;

public class GroceryItem
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Quantity { get; set; } = "";
    public string Category { get; set; } = GroceryCategories.Pantry;
    public int AddedById { get; set; }
    public bool IsChecked { get; set; }
    public DateTime? CheckedAtUtc { get; set; }
    /// <summary>A usual item stays in Recent after "Clear checked".</summary>
    public bool IsUsual { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
}

public static partial class GroceryCategories
{
    public const string Produce = "Produce";
    public const string Dairy = "Dairy and eggs";
    public const string MeatFish = "Meat and fish";
    public const string Bakery = "Bakery";
    public const string Pantry = "Pantry";
    public const string Frozen = "Frozen";
    public const string Drinks = "Drinks";
    public const string Household = "Household";
    public const string Personal = "Personal care";

    /// <summary>Display order, roughly the order of a walk through the supermarket.</summary>
    public static readonly IReadOnlyList<string> All = [Produce, MeatFish, Dairy, Bakery, Pantry, Frozen, Drinks, Household, Personal];

    private static readonly (string Category, string[] Words)[] Keywords =
    [
        (Dairy, ["milk", "egg", "cheese", "cheddar", "yoghurt", "yogurt", "butter", "cream"]),
        (Produce, ["apple", "banana", "orange", "grape", "pear", "mango", "papaya", "kai lan", "kailan", "bok choy", "spinach", "lettuce",
                   "tomato", "onion", "garlic", "ginger", "potato", "carrot", "cucumber", "chilli", "lime", "lemon", "veg", "fruit", "avocado", "broccoli"]),
        (MeatFish, ["chicken", "beef", "mutton", "lamb", "fish", "salmon", "prawn", "sotong", "mince", "sausage"]),
        (Bakery, ["bread", "bun", "roti", "loaf", "croissant", "cake", "wrap"]),
        (Frozen, ["frozen", "ice cream", "nuggets", "dumpling"]),
        (Drinks, ["juice", "coffee", "tea", "milo", "water", "soda", "cordial"]),
        (Household, ["detergent", "dishwashing", "soap", "towel", "tissue", "toilet", "bin bag", "trash bag", "foil", "cling", "sponge", "bleach", "softener"]),
        (Personal, ["shampoo", "toothpaste", "toothbrush", "sunscreen", "plaster", "lotion", "deodorant", "floss"]),
    ];

    public static string Guess(string name)
    {
        var n = name.ToLowerInvariant();
        foreach (var (category, words) in Keywords)
            if (words.Any(n.Contains)) return category;
        return Pantry;
    }

    [GeneratedRegex(@"^\s*(?<qty>\d+(?:\.\d+)?\s*(?:x|kg|g|l|ml|pack|packs|pcs|tray|trays|bunch|rolls|loaf|loaves)?)\s+(?<name>.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex LeadingQuantity();

    [GeneratedRegex(@"^(?<name>.+?)\s+(?:x\s*)?(?<qty>\d+(?:\.\d+)?\s*(?:kg|g|l|ml|pack|packs|pcs|tray|trays|bunch|rolls)?)\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex TrailingQuantity();

    /// <summary>"2 x milk" → (Milk, 2); "eggs 1 tray" → (Eggs, 1 tray); "bread" → (Bread, "").</summary>
    public static (string Name, string Quantity) Parse(string input)
    {
        var text = input.Trim();
        string name = text, qty = "";
        var m = LeadingQuantity().Match(text);
        if (m.Success) { name = m.Groups["name"].Value; qty = m.Groups["qty"].Value; }
        else if (TrailingQuantity().Match(text) is { Success: true } t) { name = t.Groups["name"].Value; qty = t.Groups["qty"].Value; }
        qty = Regex.Replace(qty.Trim(), @"\s*x$", "", RegexOptions.IgnoreCase);
        name = name.Trim();
        if (name.Length > 0) name = char.ToUpperInvariant(name[0]) + name[1..];
        return (name, qty);
    }
}
