using Forge.SharedKernel.Common;

namespace Forge.UnitTests.SharedKernel;

public sealed class MoneyTests
{
    [Fact]
    public void Arithmetic_stays_in_minor_units()
    {
        var total = new Money(1250, "INR").Add(new Money(750, "INR")).Subtract(new Money(2001, "INR"));
        total.MinorUnits.Should().Be(-1);
        total.IsNegative.Should().BeTrue();
    }

    [Fact]
    public void Cross_currency_arithmetic_is_rejected()
    {
        var act = () => new Money(100, "INR").Add(new Money(100, "USD"));
        act.Should().Throw<InvalidOperationException>().WithMessage("*Currency mismatch*");
    }

    [Theory]
    [InlineData("inr")]
    [InlineData("RUPEE")]
    [InlineData("")]
    public void Currency_must_be_iso_4217(string currency)
    {
        var act = () => new Money(1, currency);
        act.Should().Throw<ArgumentException>();
    }

    [Fact]
    public void Overflow_is_detected() =>
        FluentActions.Invoking(() => new Money(long.MaxValue, "INR").Add(new Money(1, "INR"))).Should().Throw<OverflowException>();
}
