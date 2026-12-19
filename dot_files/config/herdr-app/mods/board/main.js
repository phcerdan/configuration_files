// Local dark dashboard based on herdrdev/herdr-layout-examples/board.
// Grid references and focus history stay in local Herdr state.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, spaces, panes, props, run, setAgentOrder, focused, layout, shared, setShared, nextCommand, openOverlay, closeOverlay } from "herdr";

const C = { ink: "#dce1eb", muted: "#a6b0c1", line: "#343d4c", bg: "#14181f", panel: "#202630",
  dark: "#191e26", accent: "#b9afff", active: "#343052", edge: "#7066ad", hover: "#303947" };
const states = [
  ["blocked", "Needs you", "#efb869", "#392d20"],
  ["working", "Working", "#b1a3ff", "#322c4a"],
  ["done", "Done", "#70cfab", "#1c3632"],
  ["idle", "Idle", "#a6b0c1", "#29323e"],
];
const number = (n, label) => n + " " + label + (n === 1 ? "" : "s");
const dot = color => div().size(7).rounded(4).bg(color).flex_none();
const text = (label, color = C.muted, size = 12) => div().min_w(0).truncate().text_size(size).text_color(color).child(label);
function button(id, label, action, active = false) {
  return h_flex().id(id).h(25).px(9).flex_none().items_center().rounded(6).border_1()
    .bg(active ? C.active : C.panel).border_color(active ? C.edge : C.line)
    .text_size(11.5).text_color(active ? C.accent : C.ink).cursor_pointer()
    .hover(el => el.bg(C.hover).border_color(C.accent))
    .on_click((_, cx) => { cx.stop_propagation(); action(); }).child(label);
}

const STACK = "board-views", GRID = "board-grid", LIVE = "live-terminals";
const machine = address => address.includes("/") ? address.split("/")[0] : "local";
const token = address => [...address].map(c => c.codePointAt(0).toString(16)).join("-");
const termId = address => "grid-t-" + token(address);
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
}
function addresses(node) {
  if (node?.content?.terminal) return [node.content.terminal];
  return (node?.children ?? []).flatMap(addresses);
}
function state() {
  const tree = layout();
  const stack = find(tree, STACK);
  const grid = find(stack, GRID);
  const members = addresses(grid);
  return { tree, stack, grid, members, showing: stack?.active === GRID };
}

function tile(address) {
  const tag = token(address);
  return { id: "tile-" + tag, type: "column", background: C.dark, radius: 7, resizable: false, children: [
    { id: "head-" + tag, type: "block", size: { px: 36 },
      content: { mod: "board", props: { role: "tile", address } } },
    { id: termId(address), type: "block", content: { terminal: address }, background: C.dark },
  ] };
}

function makeGrid(items) {
  if (!items.length) return { id: GRID, type: "block", content: { mod: "board", props: { role: "empty" } } };
  const n = items.length, rowCount = n <= 3 ? 1 : Math.ceil(Math.sqrt(n / 1.5));
  const rows = [];
  let i = 0;
  while (i < n) {
    const count = Math.ceil((n - i) / (rowCount - rows.length));
    rows.push({ id: "grid-row-" + rows.length, type: "row", gap: 8,
      children: items.slice(i, i + count).map(tile) });
    i += count;
  }
  return { id: GRID, type: "column", gap: 8, children: rows };
}

// Switching stack children leaves the repo tab and the dashboard selection intact.
function workspace(address) {
  const s = state();
  if (!s.stack) return;
  if (s.showing) run("layout.select", { stack: STACK, child: LIVE });
  const source = address && panes().find(p => p.terminal === address);
  if (source) run("pane.focus", { pane: source.pane });
  else if (address && agents().some(a => a.address === address)) run("agent.focus", { terminal: address });
}
function dashboard(address) {
  const s = state();
  if (!s.stack) return;
  const target = s.members.includes(address) ? address : s.members[0];
  if (zoomed(s) && !visibleGrid(s).flat().includes(target)) return replaceGrid(s.members, target, true);
  if (!s.showing) run("layout.select", { stack: STACK, child: GRID });
  if (target) run("pane.focus", { terminal: target });
}
function visit(address) {
  if (state().members.includes(address)) dashboard(address);
  else workspace(address);
}

// Read focus on render so clicks and commands follow the same path. Ignore
// normal shells and the temporary source pane while a grid is mounting.
function rememberAgent(focus, list) {
  const here = focus?.shown ?? focus?.terminal;
  if (!here || !list.some(a => a.address === here)) return;
  const history = shared("board.recentAgents") ?? [];
  if (history[0] === here) return;
  const previous = history.find(id => list.some(a => a.address === id));
  setShared("board.recentAgents", previous ? [here, previous] : [here]);
}
function replaceGrid(items, prefer, show) {
  const s = state();
  if (!s.stack || !s.grid || shared("layout") !== "board") return;
  const list = [...new Set(items)];
  s.stack.children = s.stack.children.map(child => child.id === GRID ? makeGrid(list) : child);
  s.stack.active = show && list.length ? GRID : LIVE;
  run("layout.set", { layout: s.tree });
  if (s.stack.active === GRID) run("pane.focus", { terminal: list.includes(prefer) ? prefer : list[0] });
}
function toggle(address, keepView = false) {
  if (!address) return;
  const { members, showing } = state();
  if (members.includes(address)) {
    const rest = members.filter(t => t !== address);
    replaceGrid(rest, focused()?.terminal, showing);
    // Keep keyboard input on the same terminal when the last tile disappears.
    if (showing && !rest.length) {
      const source = panes().find(p => p.terminal === address);
      if (source) run("pane.focus", { pane: source.pane });
    }
  } else {
    replaceGrid([...members, address], keepView ? focused()?.terminal : address, showing || !keepView);
  }
}

// Herdr's pane.go and pane.zoom only handle real tab panes. Grid tiles are
// layout terminal blocks, so navigate their rows and zoom by hiding siblings.
function visibleGrid(s) {
  return (s.grid?.children ?? []).filter(r => !r.hidden)
    .map(r => r.children.filter(tile => !tile.hidden).flatMap(addresses)).filter(row => row.length);
}
function zoomed(s) {
  return visibleGrid(s).flat().length < s.members.length;
}
function move(direction) {
  const s = state();
  if (!s.showing) return run("pane.go", { direction });
  const rows = visibleGrid(s);
  const here = focused()?.terminal;
  const y = rows.findIndex(row => row.includes(here));
  if (y < 0) return dashboard();
  const x = rows[y].indexOf(here);
  let dest;
  if (direction === "left" || direction === "right") {
    dest = rows[y][x + (direction === "left" ? -1 : 1)];
  } else {
    const row = rows[y + (direction === "up" ? -1 : 1)];
    if (row) dest = row[Math.floor((x + 0.5) * row.length / rows[y].length)];
  }
  if (dest) run("pane.focus", { terminal: dest });
}
function zoom() {
  const s = state();
  if (!s.showing) return run("pane.zoom");
  const here = focused()?.terminal;
  if (!s.members.includes(here) || s.members.length < 2) return;
  const expand = !zoomed(s);
  for (const row of s.grid.children) {
    row.hidden = expand && !addresses(row).includes(here);
    for (const tile of row.children) tile.hidden = expand && !addresses(tile).includes(here);
  }
  run("layout.set", { layout: s.tree });
  run("pane.focus", { terminal: here });
}
function command(cmd) {
  if (shared("layout") !== "board") return;
  if (cmd.startsWith("visit:")) {
    const address = cmd.slice(6);
    if (agents().some(a => a.address === address)) visit(address);
    return;
  }
  const here = focused()?.terminal;
  switch (cmd) {
    case "toggle-grid": return state().showing ? workspace(here) : dashboard(here);
    case "toggle-cards": return run("layout.toggle", { id: "board-cards" });
    case "toggle-current": return toggle(here);
    case "dashboard": return dashboard(here);
    case "workspace": return workspace(here);
    case "visit-current": return visit(here);
    case "zoom": return zoom();
    case "left": case "right": case "up": case "down": return move(cmd);
    case "choose-agent":
      return openOverlay({ mod: "board", props: { role: "picker" }, kind: "dialog", width: 690, height: 440 });
  }
}
function titleFor(address) {
  const agent = agents().find(a => a.address === address);
  const pane = panes().find(p => p.terminal === address);
  const space = spaces().find(s => s.tabs.some(t => t.id === pane?.tab));
  const tab = space?.tabs.find(t => t.id === pane?.tab);
  const name = agent?.space_name ?? space?.name ?? machine(address);
  const task = agent?.tab_name ?? tab?.name;
  const app = agent?.program?.name ?? pane?.program?.name ?? "Terminal";
  return { agent, pane, name, title: [name, task, app].filter(Boolean).join("  /  ") };
}

// Show terminal addresses only when two agents would otherwise look identical.
function cardLabels(list, spaces) {
  const named = new Set(spaces.flatMap(s => s.tabs.filter(t => t.named).map(t => t.id)));
  const counts = new Map();
  const labels = list.map(a => {
    const name = [a.space_name, named.has(a.tab) && a.tab_name, a.pane_name].filter(Boolean).join(" / ");
    const program = a.program?.name || "Agent";
    const key = name + " · " + program;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { name, program, key };
  });
  return new Map(list.map((a, i) => {
    const { name, program, key } = labels[i];
    return [a.address, {
      name, detail: counts.get(key) > 1 ? program + " · " + a.address : program,
      tooltip: [name, program, "Tab " + a.tab_index, a.address].join(" · "),
    }];
  }));
}

// A focusable filter keeps Space available as an action while typing.
class AgentPicker {
  constructor(cx) {
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.query = "";
    this.selected = focused()?.terminal;
    this.handle.focus();
    cx.timer.after(80, () => {
      this.handle.focus();
      const i = this.rows().findIndex(a => a.address === this.selected);
      if (i > 0) this.scroll.scroll_to_item(i);
    });
  }
  rows() {
    const q = this.query.toLowerCase();
    return agents().filter(a => [a.space_name, a.tab_name, a.program?.name, a.title, a.pane_name,
      a.app, a.status, a.address, machine(a.address)].some(v => v?.toLowerCase().includes(q)))
      .sort((a, b) => a.address.localeCompare(b.address));
  }
  open(address) {
    if (!address) return;
    closeOverlay(props().overlay);
    visit(address);
  }
  key(e, cx) {
    cx.stop_propagation();
    const rows = this.rows();
    let i = Math.max(0, rows.findIndex(a => a.address === this.selected));
    const row = rows[i];
    if (e.key === "escape") return closeOverlay(props().overlay);
    if (e.key === "enter") return this.open(row?.address);
    if (e.key === "space" || e.key_char === " ") {
      if (row && !e.is_held) toggle(row.address, true);
      return;
    }
    if (e.key === "up" || e.key === "down") {
      if (!rows.length) return;
      i = (i + (e.key === "up" ? -1 : 1) + rows.length) % rows.length;
      this.selected = rows[i].address;
    } else {
      const char = e.key_char || e.key;
      if (e.key === "backspace") this.query = [...this.query].slice(0, -1).join("");
      else if (e.keystroke === "ctrl-u") this.query = "";
      else if (!e.modifiers.control && !e.modifiers.platform && [...char].length === 1) this.query += char;
      else return;
      i = 0;
      this.selected = this.rows()[0]?.address;
    }
    this.scroll.scroll_to_item(i);
    cx.notify();
  }
  render() {
    const rows = this.rows();
    if (!rows.some(a => a.address === this.selected)) this.selected = rows[0]?.address;
    const { members } = state();
    return v_flex().id("agents-picker").track_focus(this.handle).size_full().min_h(0)
      .bg(C.dark).p(16).gap(10).on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().items_center().justify_between()
        .child(text("Select agent", C.ink, 16).font_semibold()).child(text(number(rows.length, "agent"))))
      .child(h_flex().h(36).flex_none().items_center().px(10).rounded(6).border_1().border_color(C.edge).bg(C.bg)
        .child(text(this.query ? this.query + "▏" : "Type to filter by repo, tab, machine, status or agent…", this.query ? C.ink : C.muted, 13)))
      .child(v_flex().id("results").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!rows.length, el => el.child(text(this.query ? "No matching agents" : "No agents running", C.muted, 13).p(10)))
        .children(rows.map(a => {
          const [, label, color] = states.find(s => s[0] === a.status) ?? states[3];
          const selected = this.selected === a.address;
          const inGrid = members.includes(a.address);
          return h_flex().id("result-" + a.address).h(50).flex_none().items_center().px(10).gap(8).rounded(6)
            .bg(selected ? C.active : C.dark).cursor_pointer().hover(el => el.bg(C.hover))
            .on_click(() => this.open(a.address)).child(dot(color)).child(text(label, color).w(80))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(text([a.space_name, a.tab_name, a.pane_name].filter(Boolean).join("  /  "), C.ink, 13).font_semibold())
              .child(text([a.program?.name, a.address].filter(Boolean).join("  ·  "), C.muted, 11)))
            .child(button("grid-" + a.address, inGrid ? "Hide from Grid" : "Show in Grid", () => {
              this.selected = a.address;
              toggle(a.address, true);
            }, inGrid));
        })))
      .child(text("↑ ↓  Move       Space  Show / hide in grid       Enter  Focus       Esc  Cancel", C.muted, 12));
  }
}

export default class Board extends View {
  init(_p, cx) {
    const role = props()?.role;
    if (role === "picker") {
      this.picker = new AgentPicker(cx);
      return;
    }
    // Exactly one visible listener, even when the cards are collapsed.
    if (role !== "header") return;
    // Consume a one-shot request from the prefix mod. Ignore stale requests
    // after a failed switch or restart. No terminal ID is saved here.
    const requested = shared("board.requestGrid");
    if (requested) {
      setShared("board.requestGrid", null);
      if (Date.now() - requested < 10000) dashboard(focused()?.terminal);
    }
    // The app removes a terminal block on confirmed exit. Reflow leftover
    // headers only then. A disconnected machine must keep its references.
    cx.timer.every(2000, () => {
      if (shared("layout") !== "board") return;
      const s = state();
      const count = s.grid?.children?.reduce((n, r) => n + (r.children?.length ?? 0), 0);
      if (count > s.members.length) replaceGrid(s.members, focused()?.terminal, s.showing);
    });
    cx.spawn(async () => {
      for (;;) {
        command(await nextCommand());
      }
    });
  }

  card(a, label, color, selected, current) {
    const id = "agent-" + a.address;
    return h_flex().id(id).w_full().h(38).pr(6).items_center().flex_none().rounded(6).overflow_hidden()
      .bg(current ? "#29283d" : C.panel).border_1().border_color(current ? C.edge : C.line)
      .child(div().w(3).h_full().bg(color).flex_none())
      .child(h_flex().id("go-" + id).flex_1().min_w(0).h_full().px(9).items_center().gap(9)
        .cursor_pointer().tooltip(label.tooltip).hover(el => el.bg(C.hover)).on_click(() => visit(a.address))
        .child(text(label.name, C.ink, 13).font_semibold())
        .child(text(label.detail, C.muted, 11.5)))
      .child(button("add-" + id, selected ? "Hide from Grid" : "Show in Grid", () => toggle(a.address), selected));
  }

  render() {
    if (this.picker) return this.picker.render();
    const { role, address, pane } = props() ?? {};
    if (role === "history") {
      rememberAgent(focused(), agents());
      return div().size(0);
    }
    const list = agents(), allSpaces = spaces();
    const active = allSpaces.find(s => s.active);
    const tab = active?.tabs.find(t => t.active);
    const focus = focused();
    const { tree, members, showing } = state();
    if (role === "header" && (!showing || !focus?.pane)) rememberAgent(focus, list);
    const selected = members.includes(focus?.terminal);
    if (role === "header") return h_flex().size_full().bg(C.panel).px(22).gap(12).items_center()
      .child(h_flex().gap(3).items_center().children([14, 21, 17].map(h => div().w(4).h(h).rounded(2).bg(C.accent))))
      .child(text("Agent board", C.ink, 17).font_semibold())
      .child(text(number(list.length, "agent") + " across " + number(allSpaces.length, "space")))
      .child(div().flex_1()).child(dot("#70cfab")).child(text("Live updates"));
    if (role === "terminals") {
      const noCards = find(tree, "board-cards")?.hidden;
      return h_flex().size_full().px(12).items_center().gap(9).bg(C.panel)
        .child(button("dashboard", "Dashboard  " + members.length, () => dashboard(focus?.terminal), showing))
        .child(button("workspace", "Live workspace", () => workspace(focus?.terminal), !showing))
        .child(div().w(1).h(16).bg(C.line))
        .child(text(showing ? number(members.length, "terminal") + (zoomed(state()) ? "  ·  Zoomed  ·  Ctrl+A z to restore" : "  ·  Hidden terminals keep running") :
          [active?.machine ?? "local", active?.name, tab?.name].filter(Boolean).join("  /  ")).flex_1())
        .when(!showing && !!focus?.terminal, el => el.child(button("current", selected ? "Hide from Grid" : "Show in Grid",
          () => toggle(focus.terminal), selected)))
        .child(button("cards", noCards ? "Show cards" : "Hide cards", () => run("layout.toggle", { id: "board-cards" })));
    }
    if (role === "empty") return v_flex().size_full().bg(C.dark).gap(8).items_center().justify_center()
      .child(text("Choose terminals for your dashboard", C.ink, 16).font_semibold())
      .child(text("Click Show in Grid on an agent card or in Live workspace."))
      .child(button("back", "Live workspace", () => workspace()));
    if (role === "tile") {
      const info = titleFor(address);
      const here = focus?.terminal === address;
      const color = states.find(s => s[0] === info.agent?.status)?.[2] ?? C.muted;
      return h_flex().size_full().items_center().px(9).gap(7).bg(here ? C.active : C.panel)
        .border_b(1).border_color(here ? C.accent : C.line)
        .child(dot(color)).child(text(info.title, C.ink, 12).flex_1().font_semibold())
        .child(text(address, C.muted, 11))
        .child(button("open-" + address, "Open", () => workspace(address)))
        .child(button("hide-" + address, "Hide from Grid", () => toggle(address)));
    }
    if (role === "pane") {
      const p = panes().find(x => x.pane === pane);
      return h_flex().size_full().px(12).gap(8).items_center().bg(C.panel)
        .child(dot(states.find(s => s[0] === p?.status)?.[2] ?? C.muted))
        .child(text(p?.program?.name ?? "Terminal"));
    }
    setAgentOrder(states.flatMap(([key]) => list.filter(a => a.status === key).map(a => a.address)));
    const labels = cardLabels(list, allSpaces);
    return h_flex().size_full().px(16).py(6).gap(12).bg(C.bg).children(states.map(([key, label, color, wash]) => {
      const cards = list.filter(a => a.status === key);
      return v_flex().flex_1().min_w(0).h_full().gap(5)
        .child(h_flex().h(24).items_center().gap(8).px(3).child(dot(color))
          .child(text(label, C.ink, 13).font_semibold())
          .child(div().px(6).py(2).rounded(5).bg(wash).text_size(11).text_color(color).child(String(cards.length))))
        .child(v_flex().id("col-" + key).flex_1().min_h(0).overflow_y_scrollbar().gap(5)
          .children(cards.map(a => this.card(a, labels.get(a.address), color, members.includes(a.address), focus?.terminal === a.address))));
    }));
  }
}
