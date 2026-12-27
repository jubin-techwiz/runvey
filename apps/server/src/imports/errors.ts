import { HttpError } from '../errors.ts';

// The text was read, but it isn't a definition Runvey can import (422).
export class InvalidDefinitionError extends HttpError {
  constructor(message: string) {
    super(422, 'INVALID_DEFINITION', message);
    this.name = 'InvalidDefinitionError';
  }
}

export const NOT_A_DEFINITION = "This file isn't an OpenAPI or Postman definition.";
