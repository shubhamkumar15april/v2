using System.Globalization;
using System.Text;

namespace Forge.SharedKernel.Identity;

/// <summary>
/// Whether a password is easy to guess (OWASP ASVS 2.1.7). Mirror of <c>domain/password.ts</c>: change both together.
/// </summary>
public static class PasswordStrength
{
    /// <summary>Words that open lists of common passwords, and words anybody would try on a gym's own app.</summary>
    private static readonly string[] CommonWords =
    [
        "administrator", "password", "passcode", "sunshine", "princess", "football", "baseball", "superman", "starwars",
        "whatever", "computer", "internet", "iloveyou", "changeme", "reception", "trustno", "welcome", "letmein", "charlie",
        "michael", "jessica", "freedom", "cricket", "krishna", "fitness", "workout", "manager", "trainer", "default",
        "monkey", "dragon", "master", "shadow", "secret", "ganesh", "qwerty", "batman", "summer", "winter", "spring",
        "autumn", "member", "access", "hello", "login", "admin", "india", "money", "owner", "staff", "guest", "forge",
        "jesus", "pass", "love", "user", "test", "temp", "gym", "god",
    ];

    private static readonly string[] Rows =
        ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "1qaz2wsx3edc4rfv5tgb"];

    private static readonly string[] Runs = [.. Rows, .. Rows.Select(row => new string([.. row.Reverse()]))];

    private static readonly string[] Words = [.. CommonWords.Select(Plain)];

    /// <summary>
    /// Takes away what a guesser tries first (common words, number and keyboard rows, the person's own name and address) and
    /// asks whether enough is left. <paramref name="about"/> is what is known of the person: email address, name, gym.
    /// </summary>
    public static bool EasyToGuess(string password, params IReadOnlyList<string> about)
    {
        ArgumentNullException.ThrowIfNull(password);
        ArgumentNullException.ThrowIfNull(about);
        var own = about.SelectMany(text => WordsOf(text.ToLowerInvariant())).Where(word => word.Length >= 4).Select(Plain).OrderByDescending(word => word.Length);
        var left = Plain(WithoutRuns(password.ToLowerInvariant()));
        foreach (var word in own.Concat(Words))
        {
            left = left.Replace(word, " ", StringComparison.Ordinal);
        }

        return left.EnumerateRunes().Where(IsLetterOrNumber).Sum(rune => rune.Utf16SequenceLength) < 6;
    }

    /// <summary>One character for each character: p@ssw0rd and password read the same.</summary>
    private static string Plain(string text) => string.Create(text.Length, text, (span, source) =>
    {
        for (var i = 0; i < source.Length; i++)
        {
            span[i] = source[i] switch
            {
                '@' or '4' => 'a',
                '8' => 'b',
                '3' => 'e',
                '9' => 'g',
                '1' or '!' or '|' or 'l' => 'i',
                '0' => 'o',
                '$' or '5' => 's',
                '7' or '+' => 't',
                var other => other,
            };
        }
    });

    /// <summary>Blanks out alphabet, number and keyboard rows of four or more, and one character repeated three times or more.</summary>
    private static string WithoutRuns(string text)
    {
        var left = new StringBuilder(text.Length);
        for (var at = 0; at < text.Length;)
        {
            var length = 1;
            while (at + length < text.Length && text[at + length] == text[at])
            {
                length++;
            }

            if (length < 3)
            {
                length = 1;
                while (at + length < text.Length && IsPartOfRow(text.Substring(at, length + 1)))
                {
                    length++;
                }

                length = length < 4 ? 1 : length;
            }

            left.Append(length == 1 ? text[at] : ' ');
            at += length;
        }

        return left.ToString();
    }

    private static bool IsPartOfRow(string part) => Runs.Any(run => run.Contains(part, StringComparison.Ordinal));

    private static IEnumerable<string> WordsOf(string text)
    {
        var word = new StringBuilder();
        foreach (var rune in text.EnumerateRunes())
        {
            if (IsLetterOrNumber(rune))
            {
                word.Append(rune.ToString());
            }
            else if (word.Length > 0)
            {
                yield return word.ToString();
                word.Clear();
            }
        }

        if (word.Length > 0)
        {
            yield return word.ToString();
        }
    }

    /// <summary>The <c>\p{L}</c> and <c>\p{N}</c> of the TypeScript original.</summary>
    private static bool IsLetterOrNumber(Rune rune) => Rune.GetUnicodeCategory(rune) is
        UnicodeCategory.UppercaseLetter or UnicodeCategory.LowercaseLetter or UnicodeCategory.TitlecaseLetter or UnicodeCategory.ModifierLetter
        or UnicodeCategory.OtherLetter or UnicodeCategory.DecimalDigitNumber or UnicodeCategory.LetterNumber or UnicodeCategory.OtherNumber;
}
