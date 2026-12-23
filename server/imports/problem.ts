/** Why a file was not read, in words for the writer. */
export class ImportError extends Error {
  /** Whether trying again later can help. */
  busy: boolean;
  constructor(message: string, busy = false) {
    super(message);
    this.busy = busy;
  }
}
