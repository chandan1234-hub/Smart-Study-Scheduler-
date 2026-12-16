export function parseRequest(schema, input) {
  const result = schema.safeParse(input);

  if (!result.success) {
    const error = new Error('Invalid request data');
    error.code = 'VALIDATION_ERROR';
    error.details = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
      rule: issue.code,
    }));
    throw error;
  }

  return result.data;
}
