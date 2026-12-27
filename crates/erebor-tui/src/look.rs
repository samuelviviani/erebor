//! What gives the console its look: big figures, cards, and snow at Christmas.

use crate::{dim, DIM, FG, LINE};
use ratatui::layout::{Alignment, Constraint, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, BorderType, Paragraph};
use ratatui::Frame;

/// Rows of a hero with big figures: a line, the figures, a line; two more give it air.
pub const HERO: u16 = 5;

/// A number three rows tall.
fn big(s: &str) -> [String; 3] {
    let mut rows = <[String; 3]>::default();
    for c in s.chars() {
        let glyph = match c {
            '0' => ["█▀█", "█ █", "▀▀▀"],
            '1' => ["▀█ ", " █ ", "▀▀▀"],
            '2' => ["▀▀█", "█▀▀", "▀▀▀"],
            '3' => ["▀▀█", "▀▀█", "▀▀▀"],
            '4' => ["█ █", "▀▀█", "  ▀"],
            '5' => ["█▀▀", "▀▀█", "▀▀▀"],
            '6' => ["█▀▀", "█▀█", "▀▀▀"],
            '7' => ["▀▀█", "  █", "  ▀"],
            '8' => ["█▀█", "█▀█", "▀▀▀"],
            '9' => ["█▀█", "▀▀█", "▀▀▀"],
            '≈' => ["▄▄▄", "▄▄▄", "   "],
            '+' => [" ▄ ", "▀█▀", "   "],
            '-' => ["   ", "▀▀▀", "   "],
            '.' => [" ", " ", "▀"],
            _ => [" ", " ", " "],
        };
        for (row, g) in rows.iter_mut().zip(glyph) {
            row.push_str(g);
            row.push(' ');
        }
    }
    rows
}

/// A figure of the hero: the number, what it is, its color.
pub struct Figure {
    pub number: String,
    pub unit: String,
    pub color: Color,
}

/// The top of a view: what is going on, one or two big figures side by side, the details.
/// Without the height for it (`HERO`), the figures are plain text.
pub fn hero(f: &mut Frame, area: Rect, top: Line, figures: &[Figure], bottom: Line) {
    let bold = |c| Style::new().fg(c).add_modifier(Modifier::BOLD);
    if area.height < HERO {
        let mut line = vec![Span::raw(" ")];
        for x in figures {
            line.push(Span::styled(
                format!("{} {}", x.number, x.unit),
                bold(x.color),
            ));
            line.push(Span::raw("   "));
        }
        line.extend(bottom.spans.into_iter().skip(1));
        f.render_widget(Paragraph::new(vec![top, Line::from(line)]), area);
        return;
    }
    let air = u16::from(area.height >= HERO + 2);
    let [t, _, mid, b, _] = Layout::vertical([1, air, 3, 1, air]).areas(area);
    f.render_widget(Paragraph::new(top), t);
    f.render_widget(Paragraph::new(bottom), b);
    let cols = Layout::horizontal(vec![Constraint::Fill(1); figures.len()]).split(mid);
    for (x, col) in figures.iter().zip(cols.iter()) {
        let rows = big(&x.number);
        let lines: Vec<Line> = rows
            .into_iter()
            .enumerate()
            .map(|(i, r)| {
                let unit = if i == 2 {
                    format!(" {}", x.unit)
                } else {
                    String::new()
                };
                Line::from(vec![
                    Span::styled(format!(" {r}"), Style::new().fg(x.color)),
                    dim(unit),
                ])
            })
            .collect();
        f.render_widget(Paragraph::new(lines), *col);
    }
}

/// A card: rounded, its title on the left and a quiet note on the right when it fits.
pub fn card<'a>(title: &'a str, note: &'a str, width: u16) -> Block<'a> {
    let b = Block::bordered()
        .border_type(BorderType::Rounded)
        .border_style(Style::new().fg(LINE))
        .title(Line::styled(
            format!(" {title} "),
            Style::new().fg(FG).add_modifier(Modifier::BOLD),
        ));
    let room = title.chars().count() + note.chars().count() + 8 <= width as usize;
    if note.is_empty() || !room {
        return b;
    }
    b.title(Line::styled(format!(" {note} "), Style::new().fg(DIM)).alignment(Alignment::Right))
}

/// The Christmas season of the app: December 1st to Epiphany.
pub fn is_snow_season(month: u32, day: u32) -> bool {
    month == 12 || (month == 1 && day <= 6)
}

/// Even but irregular, as in the app: the golden ratio spreads without repeating.
fn spread(i: usize, k: usize) -> f64 {
    ((i + 1) as f64 * k as f64 * 0.618_033_988_75).fract()
}

/// Quiet snow `secs` into the show: only where nothing is written, not even next to it.
pub fn snowfall(f: &mut Frame, area: Rect, secs: f64) {
    let buf = f.buffer_mut();
    let area = area.intersection(buf.area);
    if area.is_empty() {
        return;
    }
    for i in 0..(area.width as usize * area.height as usize / 26) {
        let near = spread(i, 7); // 0 far (slow, faint) … 1 near
        let fall = (secs / (14.0 - near * 7.0) + spread(i, 5)).fract();
        let drift = (secs * 0.4 + spread(i, 3) * 6.3).sin() * 1.4;
        let x = (spread(i, 1) * area.width as f64 + drift).max(0.0) as u16;
        let x = area.x + x.min(area.width - 1);
        let y = area.y + (fall * area.height as f64) as u16;
        let free = |x: u16| buf.cell((x, y)).is_none_or(|c| c.symbol() == " ");
        if !(free(x) && free(x + 1) && x.checked_sub(1).is_none_or(free)) {
            continue;
        }
        let gray = 240 + (near * 12.0) as u8 - if fall > 0.75 { 3 } else { 0 };
        buf[(x, y)]
            .set_symbol(if near > 0.6 { "•" } else { "·" })
            .set_fg(Color::Indexed(gray));
    }
}

/// Snow settled along the top edge of a card.
pub fn snow_cap(f: &mut Frame, card: Rect) {
    const PILE: [&str; 23] = [
        "▁", "▂", "▃", "▄", "▅", "▅", "▄", "▃", "▂", "▁", "▁", "▂", "▂", "▃", "▃", "▂", "▁", "▁",
        "▂", "▃", "▄", "▃", "▂",
    ];
    let buf = f.buffer_mut();
    for x in card.left()..card.right() {
        if let Some(c) = buf.cell_mut((x, card.y)).filter(|c| c.symbol() == "─") {
            c.set_symbol(PILE[x as usize % PILE.len()])
                .set_fg(Color::Indexed(254));
        }
    }
}
