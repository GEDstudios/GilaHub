import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The service worker is plain JS that nothing else imports, so a helper deleted while it's still
 * called would only show on a phone, as notifications that never appear. TypeScript reads it here
 * and says if any name it uses doesn't exist.
 */
describe('the service worker', () => {
  it('uses no name that is not defined', () => {
    const file = resolve(__dirname, '../../src/sw/sw.js');
    // What the build fills in (vite.config.ts).
    const source = `var __PRECACHE__ = [], __FONTS__ = {};\n${readFileSync(file, 'utf8')}`;
    const options: ts.CompilerOptions = { allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.webworker.d.ts'], skipLibCheck: true, types: [] };
    const host = ts.createCompilerHost(options);
    const read = host.getSourceFile.bind(host);
    host.getSourceFile = (name, target, ...rest) => (name === file ? ts.createSourceFile(name, source, target, true, ts.ScriptKind.JS) : read(name, target, ...rest));
    const program = ts.createProgram([file], options, host);
    // 2304 "Cannot find name", 2552 "…did you mean".
    const missing = ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file?.fileName === file && (d.code === 2304 || d.code === 2552))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
    expect(missing).toEqual([]);
  });
});
