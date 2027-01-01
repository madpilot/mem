import { beforeEach, describe, expect, it } from 'vitest';
import { CommandKind, Destination, GO_WINDOW_MS, ListShortcuts } from './shortcuts.js';
import type { KeyPress } from './shortcuts.js';

const press = (key: string, modifiers: Partial<KeyPress> = {}): KeyPress => ({
  key,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...modifiers,
});

describe('ListShortcuts', () => {
  let shortcuts: ListShortcuts;
  const subject = (pressed: KeyPress, now = 0) => shortcuts.command(pressed, now);

  beforeEach(() => {
    shortcuts = new ListShortcuts();
  });

  it('steps with J and K, and the arrow keys', () => {
    expect(subject(press('j'))).toEqual({ kind: CommandKind.Step, by: 1 });
    expect(subject(press('ArrowUp'))).toEqual({ kind: CommandKind.Step, by: -1 });
  });

  it('grows the range with Shift, whatever Caps Lock says', () => {
    expect(subject(press('J', { shiftKey: true }))).toEqual({ kind: CommandKind.Extend, by: 1 });
    expect(subject(press('ArrowUp', { shiftKey: true }))).toEqual({
      kind: CommandKind.Extend,
      by: -1,
    });
  });

  it('jumps to the ends with Command and an arrow, or Control away from the Mac', () => {
    expect(subject(press('ArrowUp', { metaKey: true }))).toEqual({ kind: CommandKind.First });
    expect(subject(press('ArrowDown', { ctrlKey: true }))).toEqual({ kind: CommandKind.Last });
  });

  it('sets a priority from its digit', () => {
    expect(subject(press('2'))).toEqual({ kind: CommandKind.Priority, priority: 2 });
  });

  it('shows the shortcuts on ?', () => {
    expect(subject(press('?', { shiftKey: true }))).toEqual({ kind: CommandKind.ShowShortcuts });
  });

  it('searches on F, / or Command-F', () => {
    expect(subject(press('f'))).toEqual({ kind: CommandKind.Search });
    expect(subject(press('/'))).toEqual({ kind: CommandKind.Search });
    expect(subject(press('f', { metaKey: true }))).toEqual({ kind: CommandKind.Search });
  });

  it('leaves Option and unknown keys alone', () => {
    expect(subject(press('j', { altKey: true }))).toBeUndefined();
    expect(subject(press('b'))).toBeUndefined();
  });

  describe('after G', () => {
    beforeEach(() => {
      expect(subject(press('g'))).toEqual({ kind: CommandKind.AwaitDestination });
    });

    it('goes to the list the next letter names', () => {
      expect(subject(press('t'), 100)).toEqual({
        kind: CommandKind.Go,
        destination: Destination.Today,
      });
    });

    it('forgets G once its window has passed', () => {
      expect(subject(press('t'), GO_WINDOW_MS + 1)).toEqual({ kind: CommandKind.Schedule });
    });

    it('forgets G after any other key', () => {
      subject(press('x'), 10);

      expect(subject(press('t'), 20)).toEqual({ kind: CommandKind.Schedule });
    });
  });
});
