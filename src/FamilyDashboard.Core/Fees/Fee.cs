namespace FamilyDashboard.Core.Fees;

public enum FeeFrequency { Monthly, Termly, Yearly, OneOff }

public enum PaymentMethod { Giro, PayNow, BankTransfer, Card }

public class Fee
{
    public int Id { get; set; }
    public string Payee { get; set; } = "";
    public string Purpose { get; set; } = "";
    public int? ChildTagId { get; set; }
    public decimal Amount { get; set; }
    public FeeFrequency Frequency { get; set; }
    /// <summary>Monthly fees: day of month 1–31. Days past the end of a short month fall on its last day.</summary>
    public int? DueDay { get; set; }
    /// <summary>Yearly and one-off fees: the date. Termly fees: ignored (term start dates are used).</summary>
    public DateOnly? DueDate { get; set; }
    public PaymentMethod Method { get; set; }
    public bool IsAutoDebit { get; set; }
    public DateOnly? LastPaidDate { get; set; }
    /// <summary>The due date of the open cycle. Null when a one-off fee is paid.</summary>
    public DateOnly? CurrentDue { get; set; }
    /// <summary>"Not yet" on an auto-debit: don't ask again before this date.</summary>
    public DateOnly? AskAgainOn { get; set; }
    public string? Notes { get; set; }
    public bool IsArchived { get; set; }
    /// <summary>The event (or recurring series) on the Payments calendar.</summary>
    public string? PaymentsEventId { get; set; }

    public bool IsClosed => CurrentDue is null;

    public static string MethodName(PaymentMethod m) => m switch
    {
        PaymentMethod.Giro => "GIRO",
        PaymentMethod.PayNow => "PayNow",
        PaymentMethod.BankTransfer => "Bank transfer",
        PaymentMethod.Card => "Card",
        _ => m.ToString(),
    };

    public static string FrequencyName(FeeFrequency f) => f switch
    {
        FeeFrequency.OneOff => "One-off",
        _ => f.ToString(),
    };
}

public class FeePayment
{
    public int Id { get; set; }
    public int FeeId { get; set; }
    public DateOnly CycleDue { get; set; }
    public decimal Amount { get; set; }
    public DateOnly PaidOn { get; set; }
    public int ConfirmedById { get; set; }
}
