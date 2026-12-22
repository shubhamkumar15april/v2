using Forge.Modules.Privacy.Domain;
using NodaTime;

namespace Forge.UnitTests.Modules.Privacy;

public sealed class RetentionPolicyTests
{
    [Theory]
    [InlineData(2028, 2, 29, 2025, 2, 28)]
    [InlineData(2028, 3, 1, 2025, 3, 1)]
    [InlineData(2026, 12, 15, 2023, 12, 15)]
    public void Cutoff_is_three_years_back_like_postgres_interval_arithmetic(int y, int m, int d, int ey, int em, int ed) =>
        RetentionPolicy.LastEndCutoff(new LocalDate(y, m, d)).Should().Be(new LocalDate(ey, em, ed));
}
