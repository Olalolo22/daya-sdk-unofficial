/**
 * A tiny JSON Schema checker covering only what our tool schemas use
 * (object, string, integer, number, boolean, array, enum, required, pattern,
 * additionalProperties: false). Keeps the MCP server dependency-free.
 */

export interface JsonSchema {
  type?: 'object' | 'string' | 'integer' | 'number' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: readonly (string | number)[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  items?: JsonSchema;
  additionalProperties?: boolean;
}

export function validate(schema: JsonSchema, value: unknown, path = 'arguments'): string[] {
  const errors: string[] = [];

  if (schema.type) {
    const ok =
      (schema.type === 'object' && value !== null && typeof value === 'object' && !Array.isArray(value)) ||
      (schema.type === 'array' && Array.isArray(value)) ||
      (schema.type === 'string' && typeof value === 'string') ||
      (schema.type === 'boolean' && typeof value === 'boolean') ||
      (schema.type === 'number' && typeof value === 'number' && Number.isFinite(value)) ||
      (schema.type === 'integer' && Number.isInteger(value));
    if (!ok) {
      errors.push(`${path} must be ${schema.type === 'integer' ? 'an integer' : `a ${schema.type}`}`);
      return errors;
    }
  }

  if (schema.enum && !schema.enum.includes(value as string | number)) {
    errors.push(`${path} must be one of: ${schema.enum.join(', ')}`);
  }
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) {
    errors.push(`${path} has an invalid format`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} must be <= ${schema.maximum}`);
  }

  if (schema.type === 'object' && value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (obj[key] === undefined) errors.push(`${path}.${key} is required`);
    }
    for (const [key, child] of Object.entries(obj)) {
      const childSchema = schema.properties?.[key];
      if (!childSchema) {
        if (schema.additionalProperties === false) errors.push(`${path}.${key} is not a known field`);
        continue;
      }
      if (child === undefined) continue;
      errors.push(...validate(childSchema, child, `${path}.${key}`));
    }
  }

  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    value.forEach((item, i) => errors.push(...validate(schema.items as JsonSchema, item, `${path}[${i}]`)));
  }

  return errors;
}
