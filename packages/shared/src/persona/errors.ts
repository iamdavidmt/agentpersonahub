export class PersonaImportError extends Error {
  constructor(public readonly errors: string[]) {
    super(`Invalid persona bundle: ${errors.join(' ')}`)
    this.name = 'PersonaImportError'
  }
}
