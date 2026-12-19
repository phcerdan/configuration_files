// Run from the repository root with Node 18+ using node --test tests/herdr.test.mjs
// Only the checked-in template and mods are read. No Herdr process is needed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../dot_files/config/herdr-app/", import.meta.url);
const read = file => readFileSync(new URL(file, root), "utf8");
const bindings = JSON.parse(read("keys.json"));
const template = JSON.parse(read("mods/board/board.json"));
const terminals = ["alpha/t1", "beta/t1", "t2", "gamma/t3"];

// Replace the native imports with a small in-memory Herdr host. Run the actual
// handlers, including the prefix key lookup and Board header startup.
function loadMod(name, host, exports) {
  const code = read("mods/" + name + "/main.js")
    .replace(/^import .*$/gm, "").replace("export default class", "class");
  return Function(...Object.keys(host), code + "\nreturn " + exports)(...Object.values(host));
}

function session() {
  const shared = { layout: "board" };
  const panes = terminals.map((terminal, i) => ({ terminal, pane: "pane-" + i }));
  const agents = terminals.map(address => ({ address, status: "idle" }));
  const notifications = [];
  const searches = [];
  // Only the header and the focus observer render in these tests.
  const element = new Proxy({}, { get: () => () => element });
  let observingMain = false;
  const cx = {
    spawn() {}, stop_propagation() {}, notify() {}, timer: { every() {}, after() {} },
    focus_handle: () => ({ focus() {} }),
  };
  let tree = structuredClone(template), terminal = terminals[0], overlay;
  let workspaceTerminal = terminal;
  const host = {
    View: class {}, ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
    layout: () => structuredClone(tree), layouts: () => ["main", "board"],
    shared: key => shared[key], setShared: (key, value) => { shared[key] = value; },
    props: () => ({ role: shared.layout === "board" ? "header" : "history" }),
    focused: () => ({ terminal }), spaces: () => [], div: () => element, h_flex: () => element,
    panes: () => panes, agents: () => agents, notify: n => notifications.push(n.title),
    openOverlay(spec) {
      if (spec.props.role === "history") observingMain = true;
      else overlay = spec.props.role ?? spec.props.mode;
    },
    closeOverlay: () => { overlay = null; },
    keys: () => Object.entries(bindings["mod:tmux-prefix"])
      .map(([keys, action]) => ({ section: "mod:tmux-prefix", keys, action })),
    run(name, args) {
      if (name.startsWith("board.")) return board.command(name.slice(6));
      switch (name) {
        case "terminal.search": searches.push(terminal); break;
        case "layout.set": tree = args.layout; break;
        case "layout.select": board.find(tree, args.stack).active = args.child; break;
        case "layout.toggle": {
          const node = board.find(tree, args.id);
          node.hidden = !node.hidden;
          break;
        }
        case "layout.switch":
          // Herdr initially focuses its workspace pane, which can differ from
          // the selected grid tile. The mod must explicitly focus the source.
          if (args.name === "main") terminal = workspaceTerminal;
          shared.layout = args.name;
          if (args.name === "board") new board.Board().init({}, cx);
          break;
        case "agent.focus":
        case "pane.focus":
          terminal = args.terminal ?? panes.find(p => p.pane === args.pane).terminal;
          if (args.pane) workspaceTerminal = terminal;
          renderFocus();
          break;
        default: assert.fail("Unexpected command " + name);
      }
    },
  };
  const board = loadMod("board", host, "{ Board, AgentPicker, state, find, command, visibleGrid, replaceGrid }");
  const Prefix = loadMod("tmux-prefix", host, "TmuxPrefix");
  function renderFocus() {
    if (shared.layout === "board" || observingMain) new board.Board().render();
  }
  renderFocus();
  return {
    board, shared, cx, agents, notifications, searches,
    focus(value) { terminal = workspaceTerminal = value; renderFocus(); },
    current: () => terminal, overlay: () => overlay,
    press(key, event = {}) {
      new Prefix().key({ key, key_char: { tab: "\t", space: " " }[key], modifiers: {}, ...event }, cx);
    },
    move: key => host.run(bindings["layout:board"]["ctrl-" + key]),
  };
}

test("prefix C opens the new space dialog and lowercase c still makes a tab", () => {
  const s = session();
  s.press("c", { modifiers: { shift: true } });
  assert.equal(s.overlay(), "new-space");
  assert.equal(bindings["mod:tmux-prefix"].c, "tmux-prefix.ctrl+a.new_tab");
});

function spaceDialog(layout = "board") {
  const calls = [];
  const machines = [{ name: null, layout: "ready" }, { name: "offline", layout: "unavailable" },
    { name: "alpha", layout: "ready" }];
  const cx = { focus_handle() {}, notify() {}, stop_propagation() {}, timer: { after() {} } };
  const InputState = {
    new({ value = "" }) {
      const events = {};
      return {
        on(name, fn) { events[name] = fn; }, focus() { events.focus({}, cx); },
        submit() { events.submit({}, cx); }, value: () => value, set_value(v) { value = v; },
      };
    },
  };
  const Choose = loadMod("tmux-choose", {
    View: class {}, InputState, machines: () => machines, shared: () => layout,
    spaces: () => [{ active: true, machine: null }],
    focused: () => ({ terminal: "alpha/t1", cwd: "/srv/demo" }),
    props: () => ({ mode: "new-space", overlay: "dialog" }),
    closeOverlay: id => calls.push(["close", id]), run: (cmd, args) => calls.push([cmd, args]),
  }, "Choose");
  const chooser = new Choose();
  chooser.init({}, cx);
  return { form: chooser.form, machines, calls, key: key => chooser.form.key({ key }, cx) };
}

test("new space uses the grid tile's machine and opens Live workspace once", () => {
  const { form, calls, key } = spaceDialog();
  assert.equal(form.machine, "alpha");
  assert.equal(form.folder.value(), "/srv/demo");
  key("tab");
  assert.equal(form.field, form.folder);
  form.folder.set_value("/srv/another repo");
  form.name.set_value("  New project  ");
  form.folder.submit();
  form.create();
  assert.deepEqual(calls, [
    ["close", "dialog"],
    ["space.new", { machine: "alpha", name: "New project", folder: "/srv/another repo" }],
    ["layout.select", { stack: "board-views", child: "live-terminals" }],
  ]);
});

test("new space keeps paths per machine and skips offline hosts", () => {
  const { form, calls, key } = spaceDialog("main");
  key("up");
  assert.equal(form.machine, "");
  assert.equal(form.folder.value(), "");
  form.folder.set_value("C:/Projects");
  key("down");
  assert.equal(form.folder.value(), "/srv/demo");
  key("down");
  form.name.submit();
  assert.deepEqual(calls, [["close", "dialog"], ["space.new", { machine: "", folder: "C:/Projects", name: "" }]]);
});

test("a disconnect or Esc never creates a space on a fallback machine", () => {
  const { form, calls, machines, key } = spaceDialog();
  machines[2].layout = "unavailable";
  form.create();
  assert.deepEqual(calls, []);
  key("escape");
  machines[2].layout = "ready";
  form.create();
  assert.deepEqual(calls, [["close", "dialog"]]);
});

test("compact cards hide automatic tab numbers and distinguish otherwise identical agents", () => {
  const { cardLabels } = loadMod("board", { View: class {} }, "{ cardLabels }");
  const spaces = [{ tabs: [{ id: "first", named: false }, { id: "second", named: true }] }];
  const a = { address: "t1", space_name: "example", tab: "first", tab_name: "1", tab_index: 1, program: { name: "Codex" } };
  const b = { ...a, address: "t2", tab: "second", tab_name: "Tests", tab_index: 2 };
  const labels = cardLabels([a, b], spaces);
  assert.equal(labels.get("t1").name, "example");
  assert.equal(labels.get("t1").detail, "Codex");
  assert.match(labels.get("t1").tooltip, /Tab 1 .*t1/);
  assert.equal(labels.get("t2").name, "example / Tests");
  const duplicates = cardLabels([a, { ...a, address: "t3" }], spaces);
  assert.notEqual(duplicates.get("t1").detail, duplicates.get("t3").detail);
});

test("portable template is empty and shortcut scopes stay distinct", () => {
  const { board } = session();
  assert.deepEqual(board.state().members, []);
  assert.equal(bindings.terminal["ctrl-a"], "mod.open:tmux-prefix");
  const keys = bindings["mod:tmux-prefix"];
  assert.equal(keys.s, "tmux-prefix.ctrl+a.select_space");
  assert.equal(keys.x, "tmux-prefix.ctrl+a.close_pane");
  assert.equal(keys.t, undefined);
});

test("prefix / searches the focused pane or grid tile, including shifted slash", () => {
  const s = session();
  assert.equal(bindings.terminal["ctrl-shift-f"], "terminal.search");
  assert.equal(bindings["mod:tmux-prefix"]["?"], "tmux-prefix.ctrl+a.shortcuts_help");
  s.press("/");
  s.board.replaceGrid(terminals, terminals[2], true);
  s.press("7", { key_char: "/", modifiers: { shift: true } });
  assert.deepEqual(s.searches, [terminals[0], terminals[2]]);
});

test("e cycles through blocked agents, then falls back to unseen completions", () => {
  const s = session();
  s.agents[1].status = "done";
  s.agents[2].status = s.agents[3].status = "blocked";
  s.board.replaceGrid([terminals[0], terminals[2]], terminals[0], true);
  s.press("e");
  assert.equal(s.current(), terminals[2]);
  assert.equal(s.board.state().showing, true);
  s.press("e");
  assert.equal(s.current(), terminals[3]);
  assert.equal(s.board.state().showing, false);
  s.press("e");
  assert.equal(s.current(), terminals[2]);
  s.agents[2].status = "working";
  s.agents[3].status = "idle";
  s.press("e");
  assert.equal(s.current(), terminals[1]);
  s.press("e");
  assert.equal(s.notifications.length, 1);
  assert.equal(s.current(), terminals[1]);
});

test("Space swaps the last two agents across layouts, ignoring shells and repeated focus", () => {
  const s = session();
  s.press("space");
  assert.equal(s.notifications.length, 1);
  s.focus(terminals[1]);
  s.focus(terminals[1]);
  s.focus("plain-shell");
  s.press("space");
  assert.equal(s.current(), terminals[1]);
  s.press("space");
  assert.equal(s.current(), terminals[0]);
  s.press("space");
  assert.equal(s.current(), terminals[1]);
  s.press("tab");
  s.focus(terminals[2]);
  s.focus(terminals[3]);
  s.press("space");
  assert.equal(s.current(), terminals[2]);
  s.agents.pop();
  s.press("space");
  assert.equal(s.notifications.length, 2);
  assert.equal(s.current(), terminals[2]);
});

test("Tab visits the source pane and restores the matching grid tile", () => {
  const s = session();
  s.board.replaceGrid(terminals, terminals[1], true);
  s.press("tab");
  assert.equal(s.shared.layout, "main");
  assert.equal(s.current(), terminals[1]);
  s.focus(terminals[2]);
  s.press("tab");
  assert.equal(s.shared.layout, "board");
  assert.equal(s.board.state().showing, true);
  assert.equal(s.current(), terminals[2]);
  assert.deepEqual(s.board.state().members, terminals);
  assert.equal(s.shared["board.requestGrid"], null);
});

test("returning from an unlisted terminal opens the grid without adding it", () => {
  const s = session();
  s.press("f");
  s.press("enter");
  assert.equal(s.board.state().showing, false);
  s.press("tab");
  s.focus(terminals[1]);
  s.press("tab");
  assert.equal(s.board.state().showing, true);
  assert.deepEqual(s.board.state().members, [terminals[0]]);
  assert.equal(s.current(), terminals[0]);
});

test("f, g and b toggle membership, workspace and cards independently", () => {
  const s = session();
  s.press("f");
  s.press("g");
  assert.equal(s.board.state().showing, false);
  s.press("b");
  assert.equal(s.board.find(s.board.state().tree, "board-cards").hidden, true);
  s.press("g");
  assert.equal(s.board.state().showing, true);
  s.press("f");
  assert.deepEqual(s.board.state().members, []);
  assert.equal(s.board.state().showing, false);
  assert.equal(s.current(), terminals[0]);
});

test("grid reflow keeps every terminal in order and every block ID unique", () => {
  const { board } = session();
  for (let count = 1; count <= 13; count++) {
    const items = Array.from({ length: count }, (_, i) => "example/t" + i);
    board.replaceGrid(items, items[0], true);
    const state = board.state();
    assert.deepEqual(board.visibleGrid(state).flat(), items);
    const seen = new Set();
    function check(node) {
      assert.ok(node.id && !seen.has(node.id), "Invalid or duplicate ID " + node.id);
      seen.add(node.id);
      for (const child of node.children ?? []) check(child);
    }
    check(state.tree);
  }
});

test("navigation and zoom preserve the other terminals", () => {
  const s = session();
  s.board.replaceGrid(terminals, terminals[0], true);
  for (const [key, i] of [["l", 1], ["j", 3], ["h", 2], ["k", 0]]) {
    s.move(key);
    assert.equal(s.current(), terminals[i]);
  }
  s.press("z");
  assert.deepEqual(s.board.visibleGrid(s.board.state()), [[terminals[0]]]);
  s.press("z");
  assert.deepEqual(s.board.visibleGrid(s.board.state()).flat(), terminals);
});

test("agent search and Space keep the picker open until Enter or Escape", () => {
  const s = session();
  s.press("a");
  assert.equal(s.overlay(), "picker");
  const picker = new s.board.AgentPicker(s.cx);
  const press = key => picker.key({ key, modifiers: {} }, s.cx);
  [..."beta"].forEach(press);
  press("space");
  assert.equal(s.overlay(), "picker");
  assert.deepEqual(s.board.state().members, [terminals[1]]);
  press("enter");
  assert.equal(s.overlay(), null);
  assert.equal(s.current(), terminals[1]);
  s.press("a");
  new s.board.AgentPicker(s.cx).key({ key: "escape" }, s.cx);
  assert.equal(s.overlay(), null);
});
