import { FerrobaseError } from '@ferrobase/client'
import { UserError } from '@tinycld/core/client/lib/user-error'

export const isCode = (error: unknown, code: string) =>
    error instanceof FerrobaseError && error.code === code

/**
 * A refusal of the server as the error of one field of a form, for `handleMutationErrorsWithForm`. `texts` has the field
 * and the text for each code. Another error goes on as it is.
 */
export function asFieldError(error: unknown, texts: Record<string, [string, string]>) {
    if (!(error instanceof FerrobaseError)) return error
    const found = texts[error.code]
    return found ? { errors: { [found[0]]: found[1] } } : error
}

/** The text of the refusal of an address that exists. The refusal does not say which of several domains has it. */
export function takenText(localPart: string, domainNames: readonly string[]) {
    if (domainNames.length !== 1) return 'One of these addresses exists already'
    return `${localPart}@${domainNames[0]} exists already`
}

// The limits of one write. A delete of a mailbox removes all its rows in one, and the database keeps all of them when it
// passes a limit
const DELETE_LIMITS = ['hook_timeout', 'write_too_large', 'timeout']

/** The error of a delete of a mailbox, with a text for the user when the mailbox is past a limit. */
export function deleteFailure(error: unknown) {
    if (!DELETE_LIMITS.some(code => isCode(error, code))) return error
    return new UserError('The mailbox was not deleted. It is too large to delete here.', {
        cause: error,
    })
}
