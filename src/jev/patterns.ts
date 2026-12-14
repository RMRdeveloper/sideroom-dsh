export const SKIP_DIRECTORIES: ReadonlySet<string> = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'build',
  'coverage',
]);

export const SENSITIVE_NAME
  = /secret|credential|password|token|private.?key|api.?key|auth.?key/iu;

export const CODE_COMMENT_PATTERN
  = /\/\*[\s\S]*?\*\/|^[ \t]*\/\/[^\n]*$/gmu;

export const IMPORT_PATTERNS: readonly RegExp[] = [
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|[^\n;]+)\s*from\s*['"](\.[^'"]+)['"]/gmu,
  /^[ \t]*import\s*['"](\.[^'"]+)['"]/gmu,
  /^[ \t]*(?:(?:const|let|var)\s+[\w{} ,]+\s*=\s*)?require\s*\(\s*['"](\.[^'"]+)['"]/gmu,
];

export const SPECIFIER_IMPORT_PATTERNS: readonly RegExp[] = [
  /^[ \t]*(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|[^\n;]+)\s*from\s*['"]([^.'"][^'"]*)['"]/gmu,
  /^[ \t]*import\s*['"]([^.'"][^'"]*)['"]/gmu,
  /^[ \t]*(?:(?:const|let|var)\s+[\w{} ,]+\s*=\s*)?require\s*\(\s*['"]([^.'"][^'"]*)['"]/gmu,
];

export const PYTHON_IMPORT_PATTERN
  = /^[ \t]*from\s+(\.+)([\w.]*)\s+import\b/gmu;
