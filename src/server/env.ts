/** The local Supabase database started by `npm run db:start`. */
export const LOCAL_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54422/postgres";

function required(name: string, localDefault: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${name} must be set in production.`);
  }
  return localDefault;
}

export function databaseUrl(): string {
  return required("DATABASE_URL", LOCAL_DATABASE_URL);
}
