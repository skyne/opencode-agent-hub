export function authMiddleware(envToken?: string) {
  const token = envToken || process.env.AUTH_TOKEN || 'dev-token';
  return async (c: any, next: any) => {
    const auth = c.req.header('Authorization');
    if (!auth || !auth.startsWith('Bearer ')) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const provided = auth.slice(7);
    if (provided !== token) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    await next();
  };
}

export function getAuthToken(): string {
  return process.env.AUTH_TOKEN || 'dev-token';
}
