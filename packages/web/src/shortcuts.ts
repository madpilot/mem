/** What a key asks a list to do. */
export enum CommandKind {
  /** Picks the task `by` places down the list, or up when negative. */
  Step = 'step',
  /** Grows or shrinks the picked range `by` places, down or up. */
  Extend = 'extend',
  First = 'first',
  Last = 'last',
  Open = 'open',
  /** Drops a bulk selection, or closes the open task. */
  Back = 'back',
  Delete = 'delete',
  Complete = 'complete',
  /** Starts picking several tasks with the open one, or adds or removes the one the keys are on. */
  TogglePicked = 'togglePicked',
  Schedule = 'schedule',
  ClearDoDate = 'clearDoDate',
  Priority = 'priority',
  ChoosePriority = 'choosePriority',
  Move = 'move',
  /** Shows or hides the sub-tasks of the task the keys are on. */
  ToggleSubTasks = 'toggleSubTasks',
  /** Opens the list's own "Add task" row. */
  AddInList = 'addInList',
  QuickAdd = 'quickAdd',
  ToggleSidebar = 'toggleSidebar',
  Go = 'go',
  /** Moves Upcoming `by` weeks on, or back when negative. */
  Week = 'week',
  ShowShortcuts = 'showShortcuts',
  /** Puts the cursor in the search field. */
  Search = 'search',
  /** Takes back the change the banner offers to undo. */
  Undo = 'undo',
  /** G, waiting for the letter that says where to go. */
  AwaitDestination = 'awaitDestination',
}

export enum Destination {
  Inbox = 'inbox',
  Today = 'today',
  Upcoming = 'upcoming',
}

export type Command =
  | { kind: CommandKind.Step | CommandKind.Extend | CommandKind.Week; by: number }
  | { kind: CommandKind.Priority; priority: number }
  | { kind: CommandKind.Go; destination: Destination }
  | {
      kind: Exclude<
        CommandKind,
        | CommandKind.Step
        | CommandKind.Extend
        | CommandKind.Week
        | CommandKind.Priority
        | CommandKind.Go
      >;
    };

/** A key as the browser reports it, with its modifiers. */
export type KeyPress = {
  key: string;
  shiftKey: boolean;
  /** Command on a Mac. */
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
};

/** How long G waits for the letter that says where to go, in milliseconds. */
export const GO_WINDOW_MS = 1500;

const DESTINATIONS: Record<string, Destination | undefined> = {
  i: Destination.Inbox,
  t: Destination.Today,
  u: Destination.Upcoming,
};

const PLAIN: Record<string, Command | undefined> = {
  j: { kind: CommandKind.Step, by: 1 },
  k: { kind: CommandKind.Step, by: -1 },
  e: { kind: CommandKind.Complete },
  x: { kind: CommandKind.TogglePicked },
  t: { kind: CommandKind.Schedule },
  1: { kind: CommandKind.Priority, priority: 1 },
  2: { kind: CommandKind.Priority, priority: 2 },
  3: { kind: CommandKind.Priority, priority: 3 },
  4: { kind: CommandKind.Priority, priority: 4 },
  y: { kind: CommandKind.ChoosePriority },
  v: { kind: CommandKind.Move },
  a: { kind: CommandKind.AddInList },
  q: { kind: CommandKind.QuickAdd },
  m: { kind: CommandKind.ToggleSidebar },
  f: { kind: CommandKind.Search },
  '/': { kind: CommandKind.Search },
  arrowup: { kind: CommandKind.Step, by: -1 },
  arrowdown: { kind: CommandKind.Step, by: 1 },
  enter: { kind: CommandKind.Open },
  escape: { kind: CommandKind.Back },
  delete: { kind: CommandKind.Delete },
  backspace: { kind: CommandKind.Delete },
};

const SHIFTED: Record<string, Command | undefined> = {
  j: { kind: CommandKind.Extend, by: 1 },
  k: { kind: CommandKind.Extend, by: -1 },
  e: { kind: CommandKind.ToggleSubTasks },
  t: { kind: CommandKind.ClearDoDate },
  arrowup: { kind: CommandKind.Extend, by: -1 },
  arrowdown: { kind: CommandKind.Extend, by: 1 },
  arrowleft: { kind: CommandKind.Week, by: -1 },
  arrowright: { kind: CommandKind.Week, by: 1 },
};

const COMMANDED: Record<string, Command | undefined> = {
  arrowup: { kind: CommandKind.First },
  arrowdown: { kind: CommandKind.Last },
  z: { kind: CommandKind.Undo },
  // Takes over the browser's find, as the Mac app's Search replaces Find.
  f: { kind: CommandKind.Search },
};

/**
 * The keys a task list answers to while no field has the cursor, after Todoist's and the Mac
 * app's: single letters for the common changes, and G then a letter to go to a list.
 */
export class ListShortcuts {
  private goPressedAt: number | undefined;

  /** The command for the key, or undefined when the list should leave the key alone. */
  command(press: KeyPress, now: number): Command | undefined {
    const goPressedAt = this.goPressedAt;
    this.goPressedAt = undefined;
    const key = press.key.toLowerCase();
    // Control stands in for Command away from the Mac.
    const commanded = press.metaKey || press.ctrlKey;
    if (press.altKey) {
      return undefined;
    }
    if (goPressedAt !== undefined && now - goPressedAt <= GO_WINDOW_MS && !commanded) {
      const destination = DESTINATIONS[key];
      return destination === undefined ? undefined : { kind: CommandKind.Go, destination };
    }
    if (commanded) {
      return press.shiftKey ? undefined : COMMANDED[key];
    }
    // Shift-/ types ?, so the key itself says it.
    if (key === '?') {
      return { kind: CommandKind.ShowShortcuts };
    }
    if (press.shiftKey) {
      return SHIFTED[key];
    }
    if (key === 'g') {
      this.goPressedAt = now;
      return { kind: CommandKind.AwaitDestination };
    }
    return PLAIN[key];
  }
}
