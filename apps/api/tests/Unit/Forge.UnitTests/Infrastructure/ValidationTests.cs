using FluentValidation;
using Forge.Application.Common;
using Forge.Infrastructure.Options;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Infrastructure;

public sealed class ValidationTests
{
    private static ForgeOptions Valid()
    {
        var options = TestOptions.Create();
        options.Database.Runtime = "Host=db;Username=forge_runtime";
        return options;
    }

    [Fact]
    public void Default_configuration_with_secret_and_database_is_valid() =>
        new ForgeOptionsValidator().Validate(Valid()).IsValid.Should().BeTrue();

    [Theory]
    [InlineData("app-secret", "Forge:AppSecret must contain 32 base64url-encoded random bytes.")]
    [InlineData("runtime", "Forge:Database:Runtime (the forge_runtime connection) is required.")]
    [InlineData("jwt-with-binding", "Forge:AccessTokens:Enabled requires Forge:Supabase:RequireAuthBinding=false (JWT sessions follow the Identity cutover).")]
    [InlineData("binding-without-url", "Forge:Supabase:Url must be an absolute http(s) URL while RequireAuthBinding is enabled.")]
    [InlineData("jwt-without-key", "Forge:AccessTokens:SigningKeys must contain the active key 'jwt-v1'.")]
    [InlineData("short-jwt-key", "Forge:AccessTokens:SigningKeys:jwt-v1 must be at least 32 base64url-encoded bytes.")]
    [InlineData("missing-mfa-key", "Forge:Mfa:Keys must contain the active MFA key 'mfa-v2'.")]
    [InlineData("bad-proxy", "Forge:Http:KnownProxies entry 'nginx' is not an IP address.")]
    [InlineData("bad-network", "Forge:Http:KnownNetworks entry '10.0.0.0/99' is not a CIDR network.")]
    public void Misconfiguration_is_reported_with_the_setting_name(string scenario, string message)
    {
        var o = Valid();
        switch (scenario)
        {
            case "app-secret": o.AppSecret = "short"; break;
            case "runtime": o.Database.Runtime = string.Empty; break;
            case "jwt-with-binding":
                o.AccessTokens.Enabled = true;
                o.AccessTokens.SigningKeys["jwt-v1"] = ParityVectors.AppSecretValue;
                o.Supabase.RequireAuthBinding = true;
                o.Supabase.Url = new Uri("https://x.supabase.co");
                o.Supabase.PublishableKey = "k";
                break;
            case "binding-without-url": o.Supabase.RequireAuthBinding = true; o.Supabase.PublishableKey = "k"; break;
            case "jwt-without-key": o.AccessTokens.Enabled = true; break;
            case "short-jwt-key": o.AccessTokens.SigningKeys["jwt-v1"] = "c2hvcnQ"; break;
            case "missing-mfa-key": o.Mfa.KeyId = "mfa-v2"; break;
            case "bad-proxy": o.Http.KnownProxies.Add("nginx"); break;
            case "bad-network": o.Http.KnownNetworks.Add("10.0.0.0/99"); break;
        }

        new ForgeOptionsValidator().Validate(o).Errors.Select(e => e.ErrorMessage).Should().Contain(message);
    }

    private sealed record CreatePlan(string Name, long PriceMinor);

    private sealed class CreatePlanValidator : AbstractValidator<CreatePlan>
    {
        public CreatePlanValidator()
        {
            RuleFor(p => p.Name).NotEmpty().WithMessage("name is required and must be at most 200 characters.");
            RuleFor(p => p.PriceMinor).GreaterThan(0).WithMessage("priceMinor must be a whole number between 1 and 9007199254740991.");
        }
    }

    [Fact]
    public async Task First_failing_rule_becomes_the_bff_422_problem()
    {
        var act = () => new CreatePlanValidator().ValidateOrThrowAsync(new CreatePlan(string.Empty, 0));
        (await act.Should().ThrowAsync<ForgeProblemException>())
            .Which.Should().Match<ForgeProblemException>(p => p.Status == 422 && p.Code == "validation-error"
                && p.Message == "name is required and must be at most 200 characters.");

        (await new CreatePlanValidator().ValidateOrThrowAsync(new CreatePlan("Gold", 99900))).Name.Should().Be("Gold");
    }
}
