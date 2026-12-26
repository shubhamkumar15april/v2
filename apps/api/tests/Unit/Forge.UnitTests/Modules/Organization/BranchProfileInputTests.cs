using System.Text.Json;
using Forge.Modules.Organization.Application.Branches;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Modules.Organization;

/// <summary>The PATCH /settings invoice profile, restating admin.ts <c>branchProfileInput()</c> tests.</summary>
public sealed class BranchProfileInputTests
{
    private static readonly BranchProfile Saved = new("12 MG Road", "forge@okaxis", "Forge Gym");

    private static JsonElement Body(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static string Rejection(string json) =>
        FluentActions.Invoking(() => BranchProfileInput.Read(Body(json), BranchProfile.Empty))
            .Should().Throw<ForgeProblemException>().Which.Message;

    [Fact]
    public void Absent_or_null_keeps_the_saved_value_and_blank_clears_it()
    {
        BranchProfileInput.Read(Body("{}"), Saved).Should().Be(Saved);
        BranchProfileInput.Read(Body("""{"address":null,"upiVpa":null}"""), Saved).Should().Be(Saved);
        BranchProfileInput.Read(Body("""{"upiVpa":"  ","upiPayeeName":""}"""), Saved)
            .Should().Be(new BranchProfile("12 MG Road", null, null));
    }

    [Fact]
    public void Values_are_trimmed_and_common_upi_ids_are_accepted()
    {
        BranchProfileInput.Read(Body("""{"upiVpa":" forge.gym-1@okhdfcbank ","address":" Pune "}"""), BranchProfile.Empty)
            .Should().Be(new BranchProfile("Pune", "forge.gym-1@okhdfcbank", null));
        BranchProfileInput.Read(Body("""{"upiVpa":"9876543210@ybl"}"""), BranchProfile.Empty).UpiVpa.Should().Be("9876543210@ybl");
    }

    [Theory]
    [InlineData("forge")]
    [InlineData("forge@")]
    [InlineData("@okaxis")]
    [InlineData("forge@1bank")]
    [InlineData("for ge@okaxis")]
    [InlineData("forge@ok axis")]
    [InlineData("-forge@okaxis")]
    public void Malformed_upi_ids_are_rejected(string upiVpa) =>
        Rejection(JsonSerializer.Serialize(new { upiVpa })).Should().Be("Invalid UPI ID.");

    [Fact]
    public void Lengths_and_types_use_the_shared_messages_address_first()
    {
        Rejection($$"""{"address":"{{new string('x', 501)}}","upiVpa":"bad"}""")
            .Should().Be("address is required and must be at most 500 characters.");
        Rejection($$"""{"upiPayeeName":"{{new string('x', 101)}}"}""")
            .Should().Be("upiPayeeName is required and must be at most 100 characters.");
        Rejection("""{"upiVpa":42}""").Should().Be("upiVpa is required and must be at most 255 characters.");
    }
}
