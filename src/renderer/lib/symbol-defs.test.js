import { describe, it, expect } from 'vitest';
import { isDeclarationLine } from './symbol-defs.js';

describe('isDeclarationLine', () => {
  it('detects function/const/class declarations (JS/TS)', () => {
    expect(isDeclarationLine('function foo() {', 'foo')).toBe(true);
    expect(isDeclarationLine('export async function foo(a) {', 'foo')).toBe(true);
    expect(isDeclarationLine('const foo = () => {', 'foo')).toBe(true);
    expect(isDeclarationLine('let foo = function () {', 'foo')).toBe(true);
    expect(isDeclarationLine('class Foo extends Bar {', 'Foo')).toBe(true);
  });

  it('detects python def/class', () => {
    expect(isDeclarationLine('def foo(self):', 'foo')).toBe(true);
    expect(isDeclarationLine('class Foo:', 'Foo')).toBe(true);
  });

  it('detects method definitions', () => {
    expect(isDeclarationLine('  foo(a, b) {', 'foo')).toBe(true);
    expect(isDeclarationLine('  provideDefinition(model, position): Loc {', 'provideDefinition')).toBe(true);
  });

  it('rejects plain calls and usages', () => {
    expect(isDeclarationLine('foo(123)', 'foo')).toBe(false);
    expect(isDeclarationLine('return foo + 1', 'foo')).toBe(false);
    expect(isDeclarationLine('const x = bar.foo;', 'foo')).toBe(false);
    expect(isDeclarationLine('if (cond) {', 'cond')).toBe(false);
  });

  it('does not match a method call as a method def (needs brace)', () => {
    expect(isDeclarationLine('this.foo(1, 2);', 'foo')).toBe(false);
  });

  it('handles empty input', () => {
    expect(isDeclarationLine('', 'foo')).toBe(false);
    expect(isDeclarationLine('x', '')).toBe(false);
  });
});
