import { createDb } from '@fc/db';

export function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function requireFlag(argv: string[], name: string): string {
  const v = flag(argv, name);
  if (!v) {
    console.error(`--${name} is required`);
    process.exit(1);
  }
  return v;
}

export function openDb() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  return createDb(url);
}
