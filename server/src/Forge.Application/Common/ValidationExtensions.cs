using FluentValidation;
using Forge.SharedKernel.Problems;

namespace Forge.Application.Common;

/// <summary>
/// Bridges FluentValidation to the BFF error contract: the first failing rule becomes a 422 <c>validation-error</c>
/// whose <c>detail</c> is that rule's message (the BFF reports one field at a time, in field order).
/// </summary>
public static class ValidationExtensions
{
    public static async Task<T> ValidateOrThrowAsync<T>(this IValidator<T> validator, T instance, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(validator);
        var result = await validator.ValidateAsync(instance, cancellationToken).ConfigureAwait(false);
        if (!result.IsValid)
        {
            throw Problem.Invalid(result.Errors[0].ErrorMessage);
        }

        return instance;
    }
}
