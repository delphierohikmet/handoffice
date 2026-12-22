use crate::theme::Theme;
use gpui::{
    App, Bounds, ClipboardItem, Context, CursorStyle, Element, ElementId, ElementInputHandler,
    Entity, EntityInputHandler, EventEmitter, FocusHandle, Focusable, GlobalElementId,
    InspectorElementId, KeyBinding, LayoutId, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, PaintQuad, Pixels, Point, Role, ScrollEvent, SharedString, Style, TextAlign,
    TextRun, UTF16Selection, UnderlineStyle, Window, WrappedLine, actions, div, fill, point,
    prelude::*, px, relative, size,
};
use std::ops::Range;
use std::rc::Rc;
use unicode_segmentation::UnicodeSegmentation;

actions!(
    handoffice_input,
    [
        Backspace,
        Delete,
        Left,
        Right,
        Up,
        Down,
        SelectLeft,
        SelectRight,
        SelectUp,
        SelectDown,
        SelectAll,
        Home,
        End,
        Paste,
        Cut,
        Copy,
        Enter,
        Newline,
        Submit,
        Cancel,
    ]
);

pub fn bind_input_keys(cx: &mut App) {
    let ctx = Some("TextInput");
    #[cfg(target_os = "macos")]
    let (k_all, k_paste, k_copy, k_cut, k_submit) =
        ("cmd-a", "cmd-v", "cmd-c", "cmd-x", "cmd-enter");
    #[cfg(not(target_os = "macos"))]
    let (k_all, k_paste, k_copy, k_cut, k_submit) =
        ("ctrl-a", "ctrl-v", "ctrl-c", "ctrl-x", "ctrl-enter");

    cx.bind_keys([
        KeyBinding::new("backspace", Backspace, ctx),
        KeyBinding::new("delete", Delete, ctx),
        KeyBinding::new("left", Left, ctx),
        KeyBinding::new("right", Right, ctx),
        KeyBinding::new("up", Up, ctx),
        KeyBinding::new("down", Down, ctx),
        KeyBinding::new("shift-left", SelectLeft, ctx),
        KeyBinding::new("shift-right", SelectRight, ctx),
        KeyBinding::new("shift-up", SelectUp, ctx),
        KeyBinding::new("shift-down", SelectDown, ctx),
        KeyBinding::new(k_all, SelectAll, ctx),
        KeyBinding::new(k_paste, Paste, ctx),
        KeyBinding::new(k_copy, Copy, ctx),
        KeyBinding::new(k_cut, Cut, ctx),
        KeyBinding::new("home", Home, ctx),
        KeyBinding::new("end", End, ctx),
        KeyBinding::new("enter", Enter, ctx),
        KeyBinding::new("shift-enter", Newline, ctx),
        KeyBinding::new(k_submit, Submit, ctx),
        KeyBinding::new("escape", Cancel, ctx),
    ]);
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextInputEvent {
    Changed,
    Submit,
    Cancel,
}

#[derive(Clone)]
struct LineGeo {
    byte_start: usize,
    byte_end: usize,
    y: Pixels,
    height: Pixels,
    line: Rc<WrappedLine>,
}

pub struct TextInput {
    focus_handle: FocusHandle,
    content: String,
    placeholder: SharedString,
    multiline: bool,
    min_height: Pixels,
    max_height: Pixels,
    theme: Theme,
    selected_range: Range<usize>,
    selection_reversed: bool,
    marked_range: Option<Range<usize>>,
    is_selecting: bool,
    scroll_y: Pixels,
    last_lines: Vec<LineGeo>,
    last_bounds: Option<Bounds<Pixels>>,
    last_line_height: Pixels,
    last_content_height: Pixels,
}

impl EventEmitter<TextInputEvent> for TextInput {}

impl TextInput {
    pub fn new(
        cx: &mut Context<Self>,
        placeholder: impl Into<SharedString>,
        multiline: bool,
        theme: Theme,
    ) -> Self {
        let (min_height, max_height) = if multiline {
            (px(72.), px(180.))
        } else {
            (px(32.), px(32.))
        };
        Self {
            focus_handle: cx.focus_handle().tab_stop(true),
            content: String::new(),
            placeholder: placeholder.into(),
            multiline,
            min_height,
            max_height,
            theme,
            selected_range: 0..0,
            selection_reversed: false,
            marked_range: None,
            is_selecting: false,
            scroll_y: px(0.),
            last_lines: Vec::new(),
            last_bounds: None,
            last_line_height: px(20.),
            last_content_height: px(20.),
        }
    }

    pub fn set_theme(&mut self, theme: Theme) {
        self.theme = theme;
    }

    pub fn set_placeholder(&mut self, placeholder: impl Into<SharedString>) {
        self.placeholder = placeholder.into();
    }

    pub fn set_heights(&mut self, min_height: Pixels, max_height: Pixels) {
        self.min_height = min_height;
        self.max_height = max_height;
    }

    pub fn text(&self) -> &str {
        &self.content
    }

    pub fn set_text(&mut self, text: impl Into<String>, cx: &mut Context<Self>) {
        self.content = text.into();
        let end = self.content.len();
        self.selected_range = end..end;
        self.selection_reversed = false;
        self.marked_range = None;
        self.scroll_y = px(0.);
        cx.notify();
    }

    pub fn clear(&mut self, window: &Window, cx: &mut Context<Self>) {
        self.content.clear();
        self.selected_range = 0..0;
        self.selection_reversed = false;
        self.marked_range = None;
        self.scroll_y = px(0.);
        window.notify_text_input_changed(&self.focus_handle);
        cx.emit(TextInputEvent::Changed);
        cx.notify();
    }

    fn clamp_boundary(&self, idx: usize) -> usize {
        let mut i = idx.min(self.content.len());
        while i > 0 && !self.content.is_char_boundary(i) {
            i -= 1;
        }
        i
    }

    fn clamp_range(&self, range: &Range<usize>) -> Range<usize> {
        let s = self.clamp_boundary(range.start);
        let e = self.clamp_boundary(range.end.max(s));
        s..e
    }

    fn cursor_offset(&self) -> usize {
        if self.selection_reversed {
            self.selected_range.start
        } else {
            self.selected_range.end
        }
    }

    fn move_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        let offset = self.clamp_boundary(offset);
        self.selected_range = offset..offset;
        self.selection_reversed = false;
        self.ensure_cursor_visible();
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn select_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        let offset = self.clamp_boundary(offset);
        if self.selection_reversed {
            self.selected_range.start = offset;
        } else {
            self.selected_range.end = offset;
        }
        if self.selected_range.end < self.selected_range.start {
            self.selection_reversed = !self.selection_reversed;
            self.selected_range = self.selected_range.end..self.selected_range.start;
        }
        self.ensure_cursor_visible();
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn ensure_cursor_visible(&mut self) {
        if !self.multiline {
            self.scroll_y = px(0.);
            return;
        }
        let Some(bounds) = self.last_bounds else {
            return;
        };
        let view_h = bounds.size.height;
        if let Some(pos) = self.position_for_offset(self.cursor_offset()) {
            let lh = self.last_line_height;
            if pos.y < self.scroll_y {
                self.scroll_y = pos.y;
            } else if pos.y + lh > self.scroll_y + view_h {
                self.scroll_y = (pos.y + lh - view_h).max(px(0.));
            }
        }
        let max_scroll = (self.last_content_height - view_h).max(px(0.));
        if self.scroll_y > max_scroll {
            self.scroll_y = max_scroll;
        }
        if self.scroll_y < px(0.) {
            self.scroll_y = px(0.);
        }
    }

    fn offset_from_utf16(&self, offset: usize) -> usize {
        let mut utf8 = 0;
        let mut utf16 = 0;
        for ch in self.content.chars() {
            if utf16 >= offset {
                break;
            }
            utf16 += ch.len_utf16();
            utf8 += ch.len_utf8();
        }
        utf8
    }

    fn offset_to_utf16(&self, offset: usize) -> usize {
        let clamped = self.clamp_boundary(offset);
        self.content[..clamped].encode_utf16().count()
    }

    fn range_to_utf16(&self, range: &Range<usize>) -> Range<usize> {
        let r = self.clamp_range(range);
        self.offset_to_utf16(r.start)..self.offset_to_utf16(r.end)
    }

    fn range_from_utf16(&self, range_utf16: &Range<usize>) -> Range<usize> {
        self.offset_from_utf16(range_utf16.start)..self.offset_from_utf16(range_utf16.end)
    }

    fn previous_boundary(&self, offset: usize) -> usize {
        let offset = self.clamp_boundary(offset);
        self.content
            .grapheme_indices(true)
            .rev()
            .find_map(|(idx, _)| (idx < offset).then_some(idx))
            .unwrap_or(0)
    }

    fn next_boundary(&self, offset: usize) -> usize {
        let offset = self.clamp_boundary(offset);
        self.content
            .grapheme_indices(true)
            .find_map(|(idx, _)| (idx > offset).then_some(idx))
            .unwrap_or(self.content.len())
    }

    fn position_for_offset(&self, offset: usize) -> Option<Point<Pixels>> {
        if self.content.is_empty() {
            return Some(point(px(0.), px(0.)));
        }
        let target = self.clamp_boundary(offset);
        for geo in &self.last_lines {
            if target >= geo.byte_start && target <= geo.byte_end {
                let rel = target - geo.byte_start;
                if let Some(p) = geo.line.position_for_index(rel, self.last_line_height) {
                    return Some(point(p.x, geo.y + p.y));
                }
                return Some(point(px(0.), geo.y));
            }
        }
        let last = self.last_lines.last()?;
        Some(point(px(0.), last.y))
    }

    fn offset_for_local_point(&self, local: Point<Pixels>) -> usize {
        if self.content.is_empty() || self.last_lines.is_empty() {
            return 0;
        }
        let content_y = local.y + self.scroll_y;
        if content_y < px(0.) {
            return 0;
        }
        for geo in &self.last_lines {
            if content_y < geo.y + geo.height {
                let rel_pos = point(local.x.max(px(0.)), (content_y - geo.y).max(px(0.)));
                let rel = match geo
                    .line
                    .closest_index_for_position(rel_pos, self.last_line_height)
                {
                    Ok(i) | Err(i) => i,
                };
                return self
                    .clamp_boundary(geo.byte_start + rel.min(geo.byte_end - geo.byte_start));
            }
        }
        self.content.len()
    }

    fn move_vertical(&self, delta_rows: i32) -> usize {
        let cur = self.cursor_offset();
        let Some(pos) = self.position_for_offset(cur) else {
            return cur;
        };
        let target_y = if delta_rows < 0 {
            (pos.y - self.last_line_height * (-delta_rows) as f32).max(px(0.))
        } else {
            pos.y + self.last_line_height * delta_rows as f32
        };
        let content_pt = point(
            pos.x,
            target_y - self.scroll_y + self.last_line_height * 0.25,
        );
        self.offset_for_local_point(content_pt)
    }

    fn line_start_end(&self, offset: usize) -> (usize, usize) {
        let cur = self.clamp_boundary(offset);
        let start = self.content[..cur].rfind('\n').map(|i| i + 1).unwrap_or(0);
        let end = self.content[cur..]
            .find('\n')
            .map(|i| cur + i)
            .unwrap_or(self.content.len());
        (start, end)
    }

    fn left(&mut self, _: &Left, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            self.move_to(self.previous_boundary(self.cursor_offset()), window, cx);
        } else {
            self.move_to(self.selected_range.start, window, cx);
        }
    }

    fn right(&mut self, _: &Right, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            self.move_to(self.next_boundary(self.selected_range.end), window, cx);
        } else {
            self.move_to(self.selected_range.end, window, cx);
        }
    }

    fn up(&mut self, _: &Up, window: &mut Window, cx: &mut Context<Self>) {
        if self.multiline {
            self.move_to(self.move_vertical(-1), window, cx);
        } else {
            self.move_to(0, window, cx);
        }
    }

    fn down(&mut self, _: &Down, window: &mut Window, cx: &mut Context<Self>) {
        if self.multiline {
            self.move_to(self.move_vertical(1), window, cx);
        } else {
            self.move_to(self.content.len(), window, cx);
        }
    }

    fn select_left(&mut self, _: &SelectLeft, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.previous_boundary(self.cursor_offset()), window, cx);
    }

    fn select_right(&mut self, _: &SelectRight, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.next_boundary(self.cursor_offset()), window, cx);
    }

    fn select_up(&mut self, _: &SelectUp, window: &mut Window, cx: &mut Context<Self>) {
        if self.multiline {
            self.select_to(self.move_vertical(-1), window, cx);
        }
    }

    fn select_down(&mut self, _: &SelectDown, window: &mut Window, cx: &mut Context<Self>) {
        if self.multiline {
            self.select_to(self.move_vertical(1), window, cx);
        }
    }

    fn select_all(&mut self, _: &SelectAll, window: &mut Window, cx: &mut Context<Self>) {
        self.selected_range = 0..self.content.len();
        self.selection_reversed = false;
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn home(&mut self, _: &Home, window: &mut Window, cx: &mut Context<Self>) {
        let (start, _) = self.line_start_end(self.cursor_offset());
        self.move_to(start, window, cx);
    }

    fn end(&mut self, _: &End, window: &mut Window, cx: &mut Context<Self>) {
        let (_, end) = self.line_start_end(self.cursor_offset());
        self.move_to(end, window, cx);
    }

    fn backspace(&mut self, _: &Backspace, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            let prev = self.previous_boundary(self.cursor_offset());
            if self.cursor_offset() == prev {
                return;
            }
            self.select_to(prev, window, cx);
        }
        self.replace_text_in_range(None, "", window, cx);
    }

    fn delete(&mut self, _: &Delete, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected_range.is_empty() {
            let next = self.next_boundary(self.cursor_offset());
            if self.cursor_offset() == next {
                return;
            }
            self.select_to(next, window, cx);
        }
        self.replace_text_in_range(None, "", window, cx);
    }

    fn enter(&mut self, _: &Enter, window: &mut Window, cx: &mut Context<Self>) {
        if self.multiline {
            self.replace_text_in_range(None, "\n", window, cx);
        } else {
            cx.emit(TextInputEvent::Submit);
        }
    }

    fn newline(&mut self, _: &Newline, window: &mut Window, cx: &mut Context<Self>) {
        if self.multiline {
            self.replace_text_in_range(None, "\n", window, cx);
        }
    }

    fn submit(&mut self, _: &Submit, _window: &mut Window, cx: &mut Context<Self>) {
        cx.emit(TextInputEvent::Submit);
    }

    fn cancel(&mut self, _: &Cancel, _window: &mut Window, cx: &mut Context<Self>) {
        cx.emit(TextInputEvent::Cancel);
    }

    fn paste(&mut self, _: &Paste, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            let clean = if self.multiline {
                text.replace("\r\n", "\n").replace('\r', "\n")
            } else {
                text.replace("\r\n", " ").replace(['\r', '\n'], " ")
            };
            self.replace_text_in_range(None, &clean, window, cx);
        }
    }

    fn copy(&mut self, _: &Copy, _window: &mut Window, cx: &mut Context<Self>) {
        let range = self.clamp_range(&self.selected_range);
        if !range.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(self.content[range].to_string()));
        }
    }

    fn cut(&mut self, _: &Cut, window: &mut Window, cx: &mut Context<Self>) {
        let range = self.clamp_range(&self.selected_range);
        if !range.is_empty() {
            cx.write_to_clipboard(ClipboardItem::new_string(self.content[range].to_string()));
            self.replace_text_in_range(None, "", window, cx);
        }
    }

    fn on_mouse_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.focus_handle.focus(window, cx);
        self.is_selecting = true;
        window.request_virtual_keyboard();
        let offset = if let Some(bounds) = self.last_bounds {
            self.offset_for_local_point(point(
                event.position.x - bounds.left(),
                event.position.y - bounds.top(),
            ))
        } else {
            0
        };
        if event.modifiers.shift {
            self.select_to(offset, window, cx);
        } else {
            self.move_to(offset, window, cx);
        }
    }

    fn on_mouse_up(&mut self, _: &MouseUpEvent, _window: &mut Window, _cx: &mut Context<Self>) {
        self.is_selecting = false;
    }

    fn on_mouse_move(
        &mut self,
        event: &MouseMoveEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.is_selecting
            && let Some(bounds) = self.last_bounds
        {
            let offset = self.offset_for_local_point(point(
                event.position.x - bounds.left(),
                event.position.y - bounds.top(),
            ));
            self.select_to(offset, window, cx);
        }
    }

    fn on_scroll_wheel(
        &mut self,
        event: &ScrollEvent,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if !self.multiline {
            return;
        }
        let Some(bounds) = self.last_bounds else {
            return;
        };
        let delta = event.delta.pixel_delta(self.last_line_height);
        let max_scroll = (self.last_content_height - bounds.size.height).max(px(0.));
        self.scroll_y = (self.scroll_y - delta.y).max(px(0.)).min(max_scroll);
        cx.notify();
    }
}

impl EntityInputHandler for TextInput {
    fn text_for_range(
        &mut self,
        range_utf16: Range<usize>,
        actual_range: &mut Option<Range<usize>>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<String> {
        let range = self.clamp_range(&self.range_from_utf16(&range_utf16));
        actual_range.replace(self.range_to_utf16(&range));
        Some(self.content[range].to_string())
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<UTF16Selection> {
        Some(UTF16Selection {
            range: self.range_to_utf16(&self.selected_range),
            reversed: self.selection_reversed,
        })
    }

    fn set_selected_text_range(
        &mut self,
        range_utf16: Range<usize>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.selected_range = self.clamp_range(&self.range_from_utf16(&range_utf16));
        self.selection_reversed = false;
        self.ensure_cursor_visible();
        window.notify_text_selection_changed(&self.focus_handle);
        cx.notify();
    }

    fn text_length_utf16(
        &mut self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<usize> {
        Some(self.content.encode_utf16().count())
    }

    fn marked_text_range(
        &self,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Range<usize>> {
        self.marked_range.as_ref().map(|r| self.range_to_utf16(r))
    }

    fn unmark_text(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.marked_range = None;
        window.notify_text_input_changed(&self.focus_handle);
        cx.notify();
    }

    fn replace_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let raw_range = range_utf16
            .as_ref()
            .map(|r| self.range_from_utf16(r))
            .or_else(|| self.marked_range.clone())
            .unwrap_or_else(|| self.selected_range.clone());
        let range = self.clamp_range(&raw_range);

        let clean = if self.multiline {
            new_text.replace("\r\n", "\n").replace('\r', "\n")
        } else {
            new_text.replace("\r\n", " ").replace(['\r', '\n'], " ")
        };

        self.content.replace_range(range.clone(), &clean);
        let cursor = range.start + clean.len();
        self.selected_range = cursor..cursor;
        self.selection_reversed = false;
        self.marked_range = None;
        self.ensure_cursor_visible();
        window.notify_text_input_changed(&self.focus_handle);
        cx.emit(TextInputEvent::Changed);
        cx.notify();
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        range_utf16: Option<Range<usize>>,
        new_text: &str,
        new_selected_range_utf16: Option<Range<usize>>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let raw_range = range_utf16
            .as_ref()
            .map(|r| self.range_from_utf16(r))
            .or_else(|| self.marked_range.clone())
            .unwrap_or_else(|| self.selected_range.clone());
        let range = self.clamp_range(&raw_range);

        self.content.replace_range(range.clone(), new_text);
        if !new_text.is_empty() {
            self.marked_range = Some(range.start..range.start + new_text.len());
        } else {
            self.marked_range = None;
        }
        let insertion_start_utf16 = self.offset_to_utf16(range.start);
        let inserted_len_utf16 = new_text.encode_utf16().count();
        self.selected_range = new_selected_range_utf16
            .map(|sel| {
                self.clamp_range(&self.range_from_utf16(
                    &(insertion_start_utf16 + sel.start.min(inserted_len_utf16)
                        ..insertion_start_utf16 + sel.end.min(inserted_len_utf16)),
                ))
            })
            .unwrap_or_else(|| range.start + new_text.len()..range.start + new_text.len());
        self.selection_reversed = false;
        self.ensure_cursor_visible();
        window.notify_text_input_changed(&self.focus_handle);
        cx.emit(TextInputEvent::Changed);
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<Bounds<Pixels>> {
        let range = self.clamp_range(&self.range_from_utf16(&range_utf16));
        let start = self.position_for_offset(range.start)?;
        let end = self.position_for_offset(range.end)?;
        let lh = self.last_line_height;
        Some(Bounds::from_corners(
            point(
                bounds.left() + start.x,
                bounds.top() + start.y - self.scroll_y,
            ),
            point(
                bounds.left() + end.x + px(1.),
                bounds.top() + end.y + lh - self.scroll_y,
            ),
        ))
    }

    fn selection_bounds_for_range(
        &mut self,
        range_utf16: Range<usize>,
        bounds: Bounds<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Vec<Bounds<Pixels>> {
        self.bounds_for_range(range_utf16, bounds, window, cx)
            .into_iter()
            .collect()
    }

    fn character_index_for_point(
        &mut self,
        pt: Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<Self>,
    ) -> Option<usize> {
        let local = self.last_bounds?.localize(&pt)?;
        Some(self.offset_to_utf16(self.offset_for_local_point(local)))
    }
}

impl Focusable for TextInput {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

struct InputTextElement {
    input: Entity<TextInput>,
}

struct PrepaintState {
    lines: Vec<LineGeo>,
    selection_quads: Vec<PaintQuad>,
    cursor: Option<PaintQuad>,
    line_height: Pixels,
    content_height: Pixels,
}

impl Element for InputTextElement {
    type RequestLayoutState = ();
    type PrepaintState = PrepaintState;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.size.width = relative(1.).into();
        style.size.height = relative(1.).into();
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let input = self.input.read(cx);
        let style = window.text_style();
        let font = style.font();
        let font_size = style.font_size.to_pixels(window.rem_size());
        let line_height = px(20.);
        let scroll_y = input.scroll_y;
        let multiline = input.multiline;
        let theme = input.theme;
        let wrap_width = if multiline {
            Some(bounds.size.width.max(px(20.)))
        } else {
            None
        };

        let is_empty = input.content.is_empty();
        let display_text = if is_empty {
            input.placeholder.to_string()
        } else {
            input.content.clone()
        };
        let text_color = if is_empty {
            theme.ink_subtle.into()
        } else {
            theme.ink.into()
        };
        let marked = if is_empty {
            None
        } else {
            input.marked_range.clone()
        };
        let selected = input.clamp_range(&input.selected_range);
        let cursor_off = input.cursor_offset();

        let base_run = TextRun {
            len: display_text.len(),
            font,
            color: text_color,
            background_color: None,
            underline: None,
            strikethrough: None,
        };

        let runs = if let Some(m) = marked.as_ref() {
            let ms = m.start.min(display_text.len());
            let me = m.end.min(display_text.len());
            vec![
                TextRun {
                    len: ms,
                    ..base_run.clone()
                },
                TextRun {
                    len: me.saturating_sub(ms),
                    underline: Some(UnderlineStyle {
                        color: Some(text_color),
                        thickness: px(1.),
                        wavy: false,
                    }),
                    ..base_run.clone()
                },
                TextRun {
                    len: display_text.len().saturating_sub(me),
                    ..base_run
                },
            ]
            .into_iter()
            .filter(|r| r.len > 0)
            .collect()
        } else if !display_text.is_empty() {
            vec![base_run]
        } else {
            Vec::new()
        };

        let mut lines = Vec::new();
        let mut y = px(0.);
        let mut byte_cursor = 0usize;

        if display_text.is_empty() {
            // Keep zero-line fallback simple.
        } else if let Ok(shaped) = window.text_system().shape_text(
            SharedString::from(display_text.clone()),
            font_size,
            &runs,
            wrap_width,
            None,
        ) {
            // Map each paragraph split on '\n' back to its byte range in display_text.
            let raw_parts: Vec<&str> = display_text.split('\n').collect();
            for (idx, line) in shaped.into_iter().enumerate() {
                let len = raw_parts.get(idx).map(|s| s.len()).unwrap_or(line.len());
                let start = byte_cursor;
                let end = (start + len).min(display_text.len());
                let h = line.size(line_height).height.max(line_height);
                lines.push(LineGeo {
                    byte_start: start,
                    byte_end: end,
                    y,
                    height: h,
                    line: Rc::new(line),
                });
                y += h;
                byte_cursor = (end + 1).min(display_text.len());
            }
        }

        let content_height = y.max(line_height);

        // Selection highlight quads.
        let mut selection_quads = Vec::new();
        let sel_bg = if theme.dark {
            gpui::rgba(0x5cb8a244)
        } else {
            gpui::rgba(0x2f7d6b30)
        };
        if !is_empty && !selected.is_empty() {
            for geo in &lines {
                let s = selected.start.max(geo.byte_start);
                let e = selected.end.min(geo.byte_end);
                if s < e {
                    let rel_s = s - geo.byte_start;
                    let rel_e = e - geo.byte_start;
                    if let (Some(ps), Some(pe)) = (
                        geo.line.position_for_index(rel_s, line_height),
                        geo.line.position_for_index(rel_e, line_height),
                    ) {
                        if ps.y == pe.y {
                            selection_quads.push(fill(
                                Bounds::from_corners(
                                    point(
                                        bounds.left() + ps.x,
                                        bounds.top() + geo.y + ps.y - scroll_y,
                                    ),
                                    point(
                                        bounds.left() + pe.x,
                                        bounds.top() + geo.y + pe.y + line_height - scroll_y,
                                    ),
                                ),
                                sel_bg,
                            ));
                        } else {
                            // First visual line segment
                            selection_quads.push(fill(
                                Bounds::from_corners(
                                    point(
                                        bounds.left() + ps.x,
                                        bounds.top() + geo.y + ps.y - scroll_y,
                                    ),
                                    point(
                                        bounds.right(),
                                        bounds.top() + geo.y + ps.y + line_height - scroll_y,
                                    ),
                                ),
                                sel_bg,
                            ));
                            // Middle full lines
                            let mut row_y = ps.y + line_height;
                            while row_y < pe.y {
                                selection_quads.push(fill(
                                    Bounds::from_corners(
                                        point(
                                            bounds.left(),
                                            bounds.top() + geo.y + row_y - scroll_y,
                                        ),
                                        point(
                                            bounds.right(),
                                            bounds.top() + geo.y + row_y + line_height - scroll_y,
                                        ),
                                    ),
                                    sel_bg,
                                ));
                                row_y += line_height;
                            }
                            // Last visual line segment
                            selection_quads.push(fill(
                                Bounds::from_corners(
                                    point(bounds.left(), bounds.top() + geo.y + pe.y - scroll_y),
                                    point(
                                        bounds.left() + pe.x,
                                        bounds.top() + geo.y + pe.y + line_height - scroll_y,
                                    ),
                                ),
                                sel_bg,
                            ));
                        }
                    }
                }
            }
        }

        // Caret quad.
        let cursor = if selected.is_empty() {
            let caret_local = if is_empty {
                point(px(0.), px(0.))
            } else {
                let mut found = point(px(0.), px(0.));
                for geo in &lines {
                    if cursor_off >= geo.byte_start && cursor_off <= geo.byte_end {
                        let rel = cursor_off - geo.byte_start;
                        if let Some(p) = geo.line.position_for_index(rel, line_height) {
                            found = point(p.x, geo.y + p.y);
                        } else {
                            found = point(px(0.), geo.y);
                        }
                        break;
                    }
                }
                found
            };
            Some(fill(
                Bounds::new(
                    point(
                        bounds.left() + caret_local.x,
                        bounds.top() + caret_local.y - scroll_y,
                    ),
                    size(px(1.5), line_height),
                ),
                theme.ink,
            ))
        } else {
            None
        };

        PrepaintState {
            lines,
            selection_quads,
            cursor,
            line_height,
            content_height,
        }
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        let focus_handle = self.input.read(cx).focus_handle.clone();
        let scroll_y = self.input.read(cx).scroll_y;
        window.handle_input(
            &focus_handle,
            ElementInputHandler::new(bounds, self.input.clone()),
            cx,
        );

        let mask = gpui::ContentMask { bounds };
        window.with_content_mask(Some(mask), |window| {
            for quad in prepaint.selection_quads.drain(..) {
                window.paint_quad(quad);
            }
            for geo in &prepaint.lines {
                let origin = point(bounds.left(), bounds.top() + geo.y - scroll_y);
                let _ = geo.line.paint(
                    origin,
                    prepaint.line_height,
                    TextAlign::Left,
                    Some(Bounds::new(origin, size(bounds.size.width, geo.height))),
                    window,
                    cx,
                );
            }
            if focus_handle.is_focused(window)
                && let Some(cursor) = prepaint.cursor.take()
            {
                window.paint_quad(cursor);
            }
        });

        let saved_lines = prepaint.lines.clone();
        let lh = prepaint.line_height;
        let ch = prepaint.content_height;
        self.input.update(cx, |input, _cx| {
            input.last_lines = saved_lines;
            input.last_bounds = Some(bounds);
            input.last_line_height = lh;
            input.last_content_height = ch;
        });
    }
}

impl Render for TextInput {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let focused = self.focus_handle.is_focused(window);
        let theme = self.theme;
        let border_color = if focused {
            theme.ink
        } else {
            theme.border_strong
        };
        let role = if self.multiline {
            Role::MultilineTextInput
        } else {
            Role::TextInput
        };

        div()
            .id(("text-input", cx.entity_id().as_u64()))
            .key_context("TextInput")
            .role(role)
            .aria_label(self.placeholder.clone())
            .track_focus(&self.focus_handle)
            .cursor(CursorStyle::IBeam)
            .on_action(cx.listener(Self::backspace))
            .on_action(cx.listener(Self::delete))
            .on_action(cx.listener(Self::left))
            .on_action(cx.listener(Self::right))
            .on_action(cx.listener(Self::up))
            .on_action(cx.listener(Self::down))
            .on_action(cx.listener(Self::select_left))
            .on_action(cx.listener(Self::select_right))
            .on_action(cx.listener(Self::select_up))
            .on_action(cx.listener(Self::select_down))
            .on_action(cx.listener(Self::select_all))
            .on_action(cx.listener(Self::home))
            .on_action(cx.listener(Self::end))
            .on_action(cx.listener(Self::enter))
            .on_action(cx.listener(Self::newline))
            .on_action(cx.listener(Self::submit))
            .on_action(cx.listener(Self::cancel))
            .on_action(cx.listener(Self::paste))
            .on_action(cx.listener(Self::copy))
            .on_action(cx.listener(Self::cut))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::on_mouse_down))
            .on_mouse_up(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_mouse_up_out(MouseButton::Left, cx.listener(Self::on_mouse_up))
            .on_mouse_move(cx.listener(Self::on_mouse_move))
            .on_scroll(cx.listener(Self::on_scroll_wheel))
            .w_full()
            .min_h(self.min_height)
            .max_h(self.max_height)
            .when(!self.multiline, |el| el.h(self.min_height))
            .when(self.multiline, |el| el.h(self.min_height))
            .px(px(8.))
            .py(px(6.))
            .rounded(px(3.))
            .bg(theme.bg_paper)
            .border_1()
            .border_color(border_color)
            .text_size(px(13.))
            .line_height(px(20.))
            .child(InputTextElement { input: cx.entity() })
    }
}
