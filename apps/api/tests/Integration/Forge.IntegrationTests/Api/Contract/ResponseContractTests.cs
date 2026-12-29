using System.Text.Json;

namespace Forge.IntegrationTests.Api.Contract;

/// <summary>The same cases as <c>response-contract.test.ts</c>, so the two checkers agree.</summary>
public sealed class ResponseContractTests
{
    private const string Page =
        """
        {"type":"object","required":["items"],"properties":{
          "items":{"type":"array","items":{"$ref":"#/components/schemas/Item"}},
          "best":{"oneOf":[{"type":"null"},{"$ref":"#/components/schemas/Item"}]},
          "total":{"type":["integer","string"],"format":"int64"},
          "count":{"type":"integer","format":"int32"}}}
        """;

    private static IReadOnlyList<string> Check(string schema, string body, int status = 200, string mediaType = "application/json") =>
        new ResponseContract(JsonDocument.Parse(
            """
            {"paths":{"/api/v1/things":{"get":{"responses":{"200":{"content":{"application/json":{"schema":SCHEMA}}},"404":{"$ref":"#/components/responses/NotFound"}}}}},
             "components":{"responses":{"NotFound":{"content":{"application/problem+json":{"schema":{"$ref":"#/components/schemas/Item"}}}}},
             "schemas":{"Item":{"type":"object","required":["id"],"properties":{"id":{"type":"string"},"note":{"type":"string"}}}}}}
            """.Replace("SCHEMA", schema, StringComparison.Ordinal)).RootElement).Faults("GET", "/api/v1/things", status, mediaType, body);

    [Theory]
    [InlineData("""{"items":[{"id":"a","note":"b"}],"best":null,"total":"5","count":1}""")]
    [InlineData("""{"items":[],"best":{"id":"a"},"total":5}""")]
    public void Accepts_an_answer_that_matches(string body) => Check(Page, body).Should().BeEmpty();

    [Theory]
    [InlineData("{}", "$.items: missing")]
    [InlineData("""{"items":[{}]}""", "$.items[0].id: missing")]
    [InlineData("""{"items":[{"id":1}]}""", "$.items[0].id: integer, the contract says string")]
    [InlineData("""{"items":null}""", "$.items: null, the contract says array")]
    [InlineData("""{"items":[{"id":"a","phone":"1"}]}""", "$.items[0].phone: not in the contract")]
    [InlineData("""{"items":[],"best":{}}""", "$.best.id: missing")]
    [InlineData("""{"items":[],"count":1.5}""", "$.count: number, the contract says integer")]
    [InlineData("""{"items":[],"count":2147483648}""", "$.count: too large for int32")]
    public void Reports_a_fault(string body, string fault) => Check(Page, body).Should().Equal(fault);

    [Fact]
    public void Reports_a_status_the_contract_does_not_list()
    {
        Check(Page, "{}", 201).Should().Equal("status 201 is not in the contract");
        Check(Page, "{}", 409).Should().Equal("status 409 is not in the contract");
    }

    [Fact]
    public void Compares_a_shared_error_answer()
    {
        Check(Page, """{"id":"a"}""", 404, "application/problem+json").Should().BeEmpty();
        Check(Page, "{}", 404, "application/problem+json").Should().Equal("$.id: missing");
        Check(Page, """{"id":"a"}""", 404).Should().Equal("content type application/json is not in the contract");
    }

    [Fact]
    public void Reports_a_content_type_the_contract_does_not_list() =>
        Check(Page, "a,b", mediaType: "text/csv").Should().Equal("content type text/csv is not in the contract");

    [Fact]
    public void Refuses_a_schema_keyword_it_does_not_know()
    {
        var check = () => Check("""{"anyOf":[]}""", "{}");
        check.Should().Throw<InvalidOperationException>().WithMessage("*anyOf*");
    }
}
