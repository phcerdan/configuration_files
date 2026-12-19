// Adapted from herdrdev/herdr-layout-examples, tmux-prefix (Apache-2.0).
// The mod waits silently. Its scoped bindings live in keys.json so Herdr's
// native Keybinds dialog can list and search them alongside direct shortcuts.
import { View, div } from "gpui-kit";
import { agents, closeOverlay, focused, hc, keys, layouts, nextCommand, notify, openOverlay, panes, props, run, setShared, shared, spaces } from "herdr";

const REPEAT_MS = 500;
// In the stock layout there is no Board header to observe focus. A named,
// content-sized view has zero area and never asks for keyboard focus.
function observeMain() {
  openOverlay({ mod: "board", props: { role: "history" }, kind: "window",
    key: "board-agent-history", frame: "none", keep: true, at: { x: 0, y: 0 } });
}

function jumpAgent(last) {
  const list = agents();
  const focus = focused();
  const here = focus?.shown ?? focus?.terminal;
  let target;
  if (last) {
    const recent = shared("board.recentAgents") ?? [];
    target = recent.find(id => id !== here && list.some(a => a.address === id));
  } else {
    const start = list.findIndex(a => a.address === here) + 1;
    const others = [...list.slice(start), ...list.slice(0, start)].filter(a => a.address !== here);
    target = (others.find(a => a.status === "blocked") ?? others.find(a => a.status === "done"))?.address;
  }
  if (!target) return notify({ title: last ? "No previous agent available" : "No other agents need attention", timeout: 1800 });
  if (shared("layout") === "board") return run("board.visit:" + target);
  run("agent.focus", { terminal: target });
}

const BOARD = {
  toggle_grid: "toggle-grid",
  toggle_grid_membership: "toggle-current",
  toggle_agent_cards: "toggle-cards",
  select_agent: "choose-agent",
  open_workspace: "workspace",
};
const ACTIONS = {
  shortcuts_help: ["app.help"],
  search_pane: ["terminal.search"],
  rename_space: ["space.rename"],
  rename_tab: ["tab.rename"],
  new_tab: ["tab.new"],
  split_right: ["pane.split", { direction: "right" }],
  split_down: ["pane.split", { direction: "down" }],
  close_pane: ["pane.close"],
  next_tab: ["tab.next"],
  previous_tab: ["tab.prev"],
  focus_left: ["pane.go", { direction: "left" }, true],
  focus_down: ["pane.go", { direction: "down" }, true],
  focus_up: ["pane.go", { direction: "up" }, true],
  focus_right: ["pane.go", { direction: "right" }, true],
  next_space: ["space.next", {}, true],
  previous_space: ["space.prev", {}, true],
  zoom_pane: ["pane.zoom"],
  minimize_window: ["window.minimize"],
};
for (let index = 1; index <= 10; index++) ACTIONS["tab_" + index] = ["tab.select", { index }];

function forwardKey(e, key) {
  if (["enter", "tab", "backspace", "left", "right", "up", "down", "space"].includes(e.key)) return e.key;
  if (key === " ") return "space";
  if (/^[A-Z]$/.test(key)) return `shift+${key.toLowerCase()}`;
  if (key.length === 1 && "abcdefghijklmnopqrstuvwxyz0123456789`\\[],=-.';/".includes(key)) return key === "\\" ? "backslash" : key;
  return null;
}

export default class TmuxPrefix extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.repeat = false;
    this.closed = false;
    this.generation = 0;
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const command = await nextCommand();
        this.dispatch(command, cx);
      }
    });
  }

  dismiss() {
    this.closed = true;
    closeOverlay(props().overlay);
  }

  send(key, cx) {
    const terminal = focused()?.terminal;
    if (!terminal) return this.dismiss();
    const pending = hc(["keys", terminal, key]);
    cx.spawn(async () => {
      const result = await pending;
      if (result.code !== 0) console.log(`tmux-prefix: ${result.stderr}`);
    });
    this.dismiss();
  }

  choose(mode) {
    this.dismiss();
    openOverlay({ mod: "tmux-choose", props: { mode }, kind: "dialog", width: 610, height: mode === "new-space" ? 344 : 430 });
  }

  toggleDashboard() {
    const target = shared("layout") === "board" ? "main" : "board";
    const terminal = focused()?.terminal;
    this.dismiss();
    if (!layouts().includes(target)) return notify({ title: "Missing Herdr layout: " + target });
    if (target === "board") {
      // The Board header can focus a tile only once the new layout has loaded.
      setShared("board.requestGrid", Date.now());
      return run("layout.switch", { name: target });
    }
    // A tile's source can be in a different space from the active workspace.
    const source = terminal && panes().find(p => p.terminal === terminal);
    run("layout.switch", { name: target });
    if (source) run("pane.focus", { pane: source.pane });
    observeMain();
  }

  closeTab() {
    const space = spaces().find(s => s.active);
    const tab = space?.tabs.find(t => t.active);
    this.dismiss();
    if (!tab) return;
    if (space.tabs.length === 1) {
      // Herdr already asks before closing the last tab and its space.
      return run("tab.close", { id: tab.id });
    }
    openOverlay({
      mod: "confirm", kind: "dialog", width: 420, height: 190,
      props: {
        title: "Close tab?",
        detail: `Closing “${tab.name}” in ${space.name} (${space.machine || "local"}) ends all terminals in that tab.`,
        command: { name: "tab.close", args: { id: tab.id } },
      },
    });
  }

  dispatch(command, cx) {
    if (this.closed) return;
    const action = command.replace(/^ctrl\+a\./, "");
    if (action === "next_agent_needing_attention" || action === "last_agent") {
      this.dismiss();
      return jumpAgent(action === "last_agent");
    }
    if (action === "toggle_dashboard_layout") return this.toggleDashboard();
    if (Object.hasOwn(BOARD, action)) {
      this.dismiss();
      if (shared("layout") === "board") return run("board." + BOARD[action]);
      return notify({ title: "Switch to the Board layout to use this shortcut." });
    }
    if (action === "new_space") return this.choose("new-space");
    if (action === "select_space") return this.choose("space");
    if (action === "select_tab") return this.choose("tab");
    if (action === "close_tab") return this.closeTab();
    if (action === "send_prefix") return this.send("ctrl+a", cx);
    if (action === "cancel" || !Object.hasOwn(ACTIONS, action)) return this.dismiss();
    const [name, args = {}, repeatable = false] = ACTIONS[action];
    if (!repeatable) this.dismiss();
    if (shared("layout") === "board" && name === "pane.go") run("board." + args.direction);
    else if (shared("layout") === "board" && name === "pane.zoom") run("board.zoom");
    else run(name, args);
    if (repeatable) {
      this.repeat = true;
      const generation = ++this.generation;
      cx.timer.after(REPEAT_MS, () => {
        if (!this.closed && this.generation === generation) this.dismiss();
      });
    }
  }

  key(e, cx) {
    cx.stop_propagation();
    if (this.closed) return;
    const m = e.modifiers;
    if (e.key === "escape") return this.dismiss();
    if (m.control && e.key === "a") return this.send("ctrl+a", cx);
    if (m.control || m.alt || m.platform) return this.dismiss();

    // On some layouts, shifted symbols arrive as text rather than a key
    // command. Resolve them from the same mappings as the native reference.
    const key = ["tab", "space"].includes(e.key) ? e.key :
      e.key_char || (m.shift && e.key.length === 1 ? e.key.toUpperCase() : e.key);
    const stroke = /^[A-Z]$/.test(key) ? "shift-" + key.toLowerCase() : key;
    const match = keys().find(k => k.section === "mod:tmux-prefix" && k.keys === stroke);
    if (match?.action.startsWith("tmux-prefix.")) {
      return this.dispatch(match.action.slice("tmux-prefix.".length), cx);
    }
    const forwarded = this.repeat && forwardKey(e, key);
    if (forwarded) return this.send(forwarded, cx);
    this.dismiss();
  }

  render() {
    return div().id("tmux-prefix").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx));
  }
}
