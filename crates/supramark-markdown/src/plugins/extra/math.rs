//! Supramark block math.
//!
//! A standalone `$$expression$$` occupies one line. A bare `$$` opens a
//! multiline block that runs until the next bare `$$` line.
use crate::parser::block::{BlockRule, BlockState};
use crate::{MarkdownParser, Node, NodeValue, Renderer};

#[derive(Debug)]
pub struct MathBlock {
    pub value: String,
}

impl NodeValue for MathBlock {
    fn to_ast_v2(
        &self,
        node: &Node,
        ctx: &crate::supramark::AstV2Ctx<'_>,
    ) -> Option<Vec<crate::supramark::SupramarkNode>> {
        Some(vec![crate::supramark::SupramarkNode::MathBlock {
            value: self.value.clone(),
            position: ctx.position(node),
        }])
    }

    fn render(&self, _node: &Node, fmt: &mut dyn Renderer) {
        fmt.cr();
        fmt.open("div", &[]);
        fmt.text(&self.value);
        fmt.close("div");
        fmt.cr();
    }
}

pub fn add(md: &mut MarkdownParser) {
    md.block.add_rule::<MathBlockScanner>();
}

#[doc(hidden)]
pub struct MathBlockScanner;

impl MathBlockScanner {
    fn single_line(line: &str) -> Option<&str> {
        let body = line.strip_prefix("$$")?.strip_suffix("$$")?;
        // Reject additional delimiters and an escaped closing fence.
        let mut bytes = body.bytes();
        while let Some(byte) = bytes.next() {
            match byte {
                b'\\' => {
                    bytes.next()?;
                }
                b'$' => return None,
                _ => {}
            }
        }
        (!body.trim().is_empty()).then_some(body)
    }

    fn is_fence(state: &BlockState, line: usize) -> bool {
        state.get_line(line).trim() == "$$"
    }
}

impl BlockRule for MathBlockScanner {
    fn check(state: &mut BlockState) -> Option<()> {
        let line = state.get_line(state.line).trim();
        (line == "$$" || Self::single_line(line).is_some()).then_some(())
    }

    fn run(state: &mut BlockState) -> Option<(Node, usize)> {
        let line = state.get_line(state.line).trim();
        if let Some(value) = Self::single_line(line) {
            return Some((
                Node::new(MathBlock {
                    value: value.to_owned(),
                }),
                1,
            ));
        }
        if line != "$$" {
            return None;
        }

        let mut close = None;
        let mut next_line = state.line + 1;
        while next_line < state.line_max {
            if Self::is_fence(state, next_line) {
                close = Some(next_line);
                break;
            }
            next_line += 1;
        }
        let close = close?;

        let (value, _) = state.get_lines(state.line + 1, close, state.blk_indent, false);
        let node = Node::new(MathBlock { value });
        Some((node, close - state.line + 1))
    }
}

#[cfg(all(test, feature = "math"))]
mod tests {
    use crate::{parse, SupramarkNode::*};

    #[test]
    fn standalone_math_interrupts_only_its_own_line() {
        let source = "before\n$$\\left|π(x)\\right| = O(\\sqrt{x})$$\nafter";
        let Root { children, .. } = parse(source) else {
            panic!("expected root")
        };
        let [Paragraph { .. }, MathBlock {
            value,
            position: Some(span),
        }, Paragraph { .. }] = children.as_slice()
        else {
            panic!("unexpected blocks: {children:?}")
        };
        assert_eq!(value, r"\left|π(x)\right| = O(\sqrt{x})");
        assert_eq!(
            &source[span.start.byte_offset..span.end.byte_offset],
            source.lines().nth(1).unwrap()
        );
    }

    #[test]
    fn standalone_math_preserves_tex_and_escaped_dollars() {
        for (source, expected) in [
            ("  $$ x + y $$  \r\n", " x + y "),
            (r"$$x\ $$", r"x\ "),
            (r"$$\text{\$5} + x$$", r"\text{\$5} + x"),
            (r"$$x\\$$", r"x\\"),
        ] {
            let Root { children, .. } = parse(source) else {
                panic!("expected root")
            };
            assert!(
                matches!(children.as_slice(), [MathBlock { value, .. }] if value == expected),
                "{source:?}: {children:?}"
            );
        }
    }

    #[test]
    fn other_dollar_runs_stay_in_paragraphs() {
        for source in [
            "$x$",
            "before $$x$$",
            "$$x$$ after",
            "before $$x$$ after",
            "$$x$$ and $$y$$",
            "$$x$$$$y$$",
            "$$$x$$$",
            "$$$$",
            "$$   $$",
            "$$x",
            "x$$",
            r"\$$x$$",
            r"$$x\$$",
            "$$x$y$$",
            "`$$x$$`",
        ] {
            let Root { children, .. } = parse(source) else {
                panic!("expected root")
            };
            assert!(
                matches!(children.as_slice(), [Paragraph { .. }]),
                "{source:?}: {children:?}"
            );
        }
    }

    #[test]
    fn standalone_math_respects_existing_block_boundaries() {
        for source in ["    $$x$$", "```tex\n$$x$$\n```"] {
            let Root { children, .. } = parse(source) else {
                panic!("expected root")
            };
            assert!(matches!(children.as_slice(), [Code { .. }]));
        }
        let Root { children, .. } = parse("$$\n$$x$$\n$$") else {
            panic!("expected root")
        };
        assert!(matches!(children.as_slice(), [MathBlock { value, .. }] if value == "$$x$$"));
    }
}
