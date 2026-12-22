using System.Text;

namespace Forge.Modules.CsvImport.Domain;

/// <summary>
/// The subset of csv-parse 6 (sync) that forge-csv-preview used: <c>{ bom, trim, skip_empty_lines,
/// relax_column_count }</c> with the default comma delimiter and double-quote quoting. Rows may have any number of
/// fields; blank and whitespace-only lines are skipped; whitespace around a quoted field is dropped; a quote inside an
/// unquoted field, text after a closing quote, or an unclosed quote is malformed.
/// </summary>
public static class CsvRecords
{
    /// <summary>Parses <paramref name="text"/>; throws <see cref="FormatException"/> when it is malformed.</summary>
    public static IReadOnlyList<string[]> Parse(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var records = new List<string[]>();
        var record = new List<string>();
        var field = new StringBuilder();
        var quoted = false;
        var closed = false;
        var start = text.StartsWith('﻿') ? 1 : 0;

        void EndField()
        {
            record.Add(closed ? field.ToString() : field.ToString().TrimEnd(Trimmable));
            field.Clear();
            closed = false;
        }

        void EndRecord()
        {
            if (record.Count == 0 && field.Length == 0 && !closed)
            {
                return;
            }

            EndField();
            records.Add([.. record]);
            record.Clear();
        }

        for (var i = start; i < text.Length; i++)
        {
            var c = text[i];
            if (quoted)
            {
                if (c != '"')
                {
                    field.Append(c);
                }
                else if (i + 1 < text.Length && text[i + 1] == '"')
                {
                    field.Append('"');
                    i++;
                }
                else
                {
                    quoted = false;
                    closed = true;
                }

                continue;
            }

            switch (c)
            {
                case ',':
                    EndField();
                    break;
                case '\r' or '\n':
                    EndRecord();
                    if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n')
                    {
                        i++;
                    }

                    break;
                case '"' when closed || field.Length > 0:
                    throw new FormatException("Invalid quote.");
                case '"':
                    quoted = true;
                    break;
                default:
                    if (Array.IndexOf(Trimmable, c) >= 0)
                    {
                        if (!closed && field.Length > 0)
                        {
                            field.Append(c);
                        }
                    }
                    else if (closed)
                    {
                        throw new FormatException("Invalid closing quote.");
                    }
                    else
                    {
                        field.Append(c);
                    }

                    break;
            }
        }

        if (quoted)
        {
            throw new FormatException("Quote not closed.");
        }

        EndRecord();
        return records;
    }

    private static readonly char[] Trimmable = [' ', '\t', '\f'];
}
