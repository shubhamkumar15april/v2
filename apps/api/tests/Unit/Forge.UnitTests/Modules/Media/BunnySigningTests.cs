using Forge.Modules.Media.Domain;

namespace Forge.UnitTests.Modules.Media;

/// <summary>Bunny Stream's documented signing formulas, checked against vectors computed independently with Node's crypto.</summary>
public sealed class BunnySigningTests
{
    private const string LibraryId = "98765";
    private const string VideoId = "0f9a7c3e-1111-4a2b-9c3d-abcdefabcdef";
    private const long Expires = 1767225600;

    [Fact]
    public void Tus_signature_is_sha256_of_library_key_expiry_and_video()
    {
        BunnySigning.TusSignature(LibraryId, "a1b2c3d4-api-key-0000-111122223333", Expires, VideoId)
            .Should().Be("8c0a478130586697237e0995aa981800f2bb72d4bde6b0d78fd4d40d328fd0ed");
    }

    [Fact]
    public void Embed_token_is_sha256_of_token_key_video_and_expiry()
    {
        BunnySigning.EmbedToken("token-key-5f2e9d7c-aaaa-bbbb", VideoId, Expires)
            .Should().Be("e3650990346a1ae6d8c531a454424e2f07793cb5e3b23e17276f440c6d62bb3e");
        BunnySigning.EmbedUrl(LibraryId, VideoId, "token-key-5f2e9d7c-aaaa-bbbb", Expires)
            .Should().Be($"https://iframe.mediadelivery.net/embed/98765/{VideoId}?token=e3650990346a1ae6d8c531a454424e2f07793cb5e3b23e17276f440c6d62bb3e&expires=1767225600");
    }

    [Theory]
    [InlineData(0, "created")]
    [InlineData(1, "processing")]
    [InlineData(2, "processing")]
    [InlineData(3, "processing")]
    [InlineData(4, "ready")]
    [InlineData(5, "failed")]
    [InlineData(6, "failed")]
    [InlineData(9, "processing")]
    public void Bunny_status_codes_map_to_forge_states(int bunny, string expected) =>
        MediaStatus.FromBunny(bunny).Should().Be(expected);
}
