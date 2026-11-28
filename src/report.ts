export type WarningSink = (message: string) => void;

export function reportError(
  error: unknown,
  warn: WarningSink = console.warn,
): void {
  const message = error instanceof Error ? error.message : String(error);
  warn(`sideroom-dsh: ${message}`);
}
