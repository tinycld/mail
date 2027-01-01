import { FerrobaseError } from '@ferrobase/client'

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
