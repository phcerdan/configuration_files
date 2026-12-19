// Keep this view outside tmux-prefix so typing a search never runs a prefix command.
import { View, div } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { closeOverlay, focused, machines, pickFolder, props, run, shared, spaces, theme } from "herdr";

class NewSpace {
  constructor(cx) {
    this.handle = cx.focus_handle();
    const focus = focused();
    const address = focus?.shown ?? focus?.terminal;
    // A grid tile can be on a different machine from the active workspace.
    this.machine = address ? (address.includes("/") ? address.split("/")[0] : "")
      : spaces().find(s => s.active)?.machine ?? "";
    this.folders = new Map();
    this.name = InputState.new({ placeholder: "Use the folder name" });
    this.folder = InputState.new({ value: focus?.cwd ?? "", placeholder: "Default directory on this machine" });
    this.field = this.name;
    for (const input of [this.name, this.folder]) {
      input.on("focus", (_, cx) => { this.field = input; cx.notify(); });
      input.on("submit", () => this.create());
    }
    this.name.focus();
    cx.timer.after(100, () => { if (!this.closed) this.field.focus(); });
  }

  targets() {
    return machines().filter(m => m.layout === "ready").map(m => m.name ?? "");
  }

  cycle(step, cx) {
    const targets = this.targets();
    if (!targets.length) return;
    const i = targets.indexOf(this.machine);
    const next = targets[i < 0 ? 0 : (i + step + targets.length) % targets.length];
    if (next === this.machine) return;
    this.folders.set(this.machine, this.folder.value());
    this.machine = next;
    this.folder.set_value(this.folders.get(next) ?? "");
    this.field.focus();
    cx.notify();
  }

  browse(cx) {
    cx.spawn(async cx => {
      try {
        const path = await pickFolder({ prompt: "Choose a directory for the new space" });
        if (path && !this.closed && !this.machine) this.folder.set_value(path);
      } catch {
        this.error = "Unable to open the folder picker. Enter the path below.";
      }
      if (!this.closed) { this.folder.focus(); cx.notify(); }
    });
  }

  cancel() {
    this.closed = true;
    closeOverlay(props().overlay);
  }

  create() {
    if (this.closed || !this.targets().includes(this.machine)) return;
    const args = { machine: this.machine, folder: this.folder.value().trim(), name: this.name.value().trim() };
    this.cancel();
    run("space.new", args);
    // Show the new shell without changing which terminals belong to the grid.
    if (shared("layout") === "board") run("layout.select", { stack: "board-views", child: "live-terminals" });
  }

  key(e, cx) {
    if (!["escape", "tab", "up", "down"].includes(e.key)) return;
    cx.stop_propagation();
    if (e.key === "escape") return this.cancel();
    if (e.key === "tab") return (this.field === this.name ? this.folder : this.name).focus();
    this.cycle(e.key === "down" ? 1 : -1, cx);
  }

  render() {
    const t = theme();
    const ready = this.targets().includes(this.machine);
    const label = s => div().text_size(12).text_color(t.muted).child(s);
    const field = input => Input.new(input).h(36).flex_1().min_w(0).px(10).rounded(6).border_1()
      .border_color(input === this.field ? t.accent : t.input).bg(t.background).text_color(t.foreground);
    const button = (id, title, action, primary = false) => h_flex().id(id).h(32).px(12).rounded(6)
      .flex_none().items_center().cursor_pointer().bg(primary ? t.accent : t.background)
      .text_color(primary ? t.accent_foreground : t.foreground)
      .hover(el => el.bg(primary ? t.solid : t.hover).text_color(primary ? t.solid_foreground : t.foreground))
      .on_click((_, cx) => action(cx)).child(title);
    return v_flex().id("new-space").track_focus(this.handle).size_full().p(18).gap(8)
      .bg(t.popover).text_color(t.foreground).text_size(13).on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(16).font_semibold().child("New space"))
        .child(label("↑ ↓  Machine     Tab  Switch field     Esc  Cancel")))
      .child(label("Machine"))
      .child(h_flex().h(34).gap(8).items_center()
        .child(button("prev", "‹", cx => this.cycle(-1, cx)))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(this.machine || "Local computer"))
        .child(div().text_size(12).text_color(ready ? t.done : t.blocked).child(ready ? "Ready" : "Unavailable"))
        .child(button("next", "›", cx => this.cycle(1, cx))))
      .child(label("Space name (optional)"))
      .child(h_flex().h(36).child(field(this.name)))
      .child(label(this.machine ? "Directory on " + this.machine : "Directory on this computer"))
      .child(h_flex().h(36).items_center().gap(8).child(field(this.folder))
        .when(!this.machine, el => el.child(button("browse", "Browse…", cx => this.browse(cx)))))
      .child(div().flex_1())
      .child(h_flex().items_center().gap(8)
        .child(label(this.error || (ready ? "Enter to create" : "Choose a connected machine.")).flex_1())
        .child(button("cancel", "Cancel", () => this.cancel()))
        .when(ready, el => el.child(button("create", "Create space", () => this.create(), true))));
  }
}

export default class Choose extends View {
  init(_props, cx) {
    if (props()?.mode === "new-space") {
      this.form = new NewSpace(cx);
      return;
    }
    this.tabs = props()?.mode === "tab";
    this.filter = "";
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.index = Math.max(0, this.rows().findIndex(r => r.active));
    this.input = InputState.new({ placeholder: this.tabs ? "Filter by tab, space or machine…" : "Filter by space or machine…" });
    this.input.on("change", (_, cx) => {
      this.filter = this.input.value().trim().toLowerCase();
      this.index = 0;
      this.scroll.scroll_to_item(0);
      cx.notify();
    });
    this.input.on("submit", () => this.go(this.rows()[this.index]));
    this.input.focus();
    cx.timer.after(100, () => {
      this.input.focus();
      if (this.rows().length) this.scroll.scroll_to_item(this.index);
      cx.notify();
    });
  }

  rows() {
    const words = this.filter.split(/\s+/);
    return spaces().flatMap(s => {
      const machine = s.machine || "local";
      if (!this.tabs) return [{
        id: s.id, name: s.name, active: s.active, machine,
        detail: s.tabs.length + (s.tabs.length === 1 ? " tab" : " tabs"),
      }];
      return s.tabs.map(t => ({
        id: t.id, name: t.named ? t.name : "Tab " + t.index, active: s.active && t.active,
        machine, detail: s.name + (t.settled ? " · settled" : ""),
      }));
    }).filter(row => {
      const text = [row.machine, row.name, row.detail].join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    });
  }

  go(row) {
    if (!row) return;
    closeOverlay(props().overlay);
    run(this.tabs ? "tab.select" : "space.select", { id: row.id });
  }

  render() {
    if (this.form) return this.form.render();
    const t = theme();
    const rows = this.rows();
    this.index = Math.max(0, Math.min(this.index, rows.length - 1));
    return v_flex().id("tmux-choose").track_focus(this.handle)
      .size_full().min_h(0).p(16).gap(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") return closeOverlay(props().overlay);
        const delta = e.key === "down" ? 1 : e.key === "up" ? -1 : 0;
        if (!delta || !rows.length) return;
        cx.stop_propagation();
        this.index = (this.index + delta + rows.length) % rows.length;
        this.scroll.scroll_to_item(this.index);
        cx.notify();
      })
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(15).font_semibold().child(this.tabs ? "Select tab" : "Select space"))
        .child(div().text_color(t.dim).text_size(12).child("↑ ↓ move    Enter select    Esc cancel")))
      .child(Input.new(this.input).h(36).flex_none().px(10).rounded(8).border_1()
        .border_color(t.accent).bg(t.background).text_color(t.foreground))
      .child(v_flex().id("choices").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .when(!rows.length, el => el.child(div().p(10).text_color(t.muted).child("No matches")))
        .children(rows.map((row, i) => h_flex().id("choice-" + row.id)
          .h(34).flex_none().px(9).gap(10).items_center().rounded(6).cursor_pointer()
          .when(i === this.index, el => el.bg(t.hover))
          .hover(el => el.bg(t.hover)).on_click(() => this.go(row))
          .child(div().w(14).text_color(t.accent).child(i === this.index ? "›" : ""))
          .child(div().flex_1().min_w(0).truncate().when(row.active, el => el.font_semibold())
            .child(row.name + (row.active ? "  •" : "")))
          .child(div().max_w(160).truncate().text_color(t.muted).child(row.detail))
          .child(div().w(130).truncate().text_color(t.accent).child(row.machine)))));
  }
}
