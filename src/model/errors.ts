/**
 * Shared validation errors for task mutations.
 *
 * Kept in its own module so both `taskActions` and `logs` (and later UI
 * consumers) can classify invalid user input without importing API code.
 */
export class TaskValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "TaskValidationError";
    }
}
