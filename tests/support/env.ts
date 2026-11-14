export function getTestEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    throw new Error(`Missing required test environment variable: ${name}`);
  }
  return value;
}
