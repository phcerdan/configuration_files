// Keep this view outside tmux-prefix so typing a search never runs a prefix command.
import { View, div } from "gpui-kit";
import { Input, InputState, ScrollHandle, h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, run, spaces, theme } from "herdr";

export default class Choose extends View {
  init(_props, cx) {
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
