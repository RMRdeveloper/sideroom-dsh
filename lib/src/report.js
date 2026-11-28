export function reportError(error, warn = console.warn) {
    const message = error instanceof Error ? error.message : String(error);
    warn(`sideroom-dsh: ${message}`);
}
