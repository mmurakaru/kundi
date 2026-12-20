# Kundi TUI

## Chat bubbles

In 1983, [DEC’s VT220](https://www.computinghistory.org.uk/det/70526/Digital-VT220/) let programs define characters pixel by pixel at runtime with [Dynamically Redefinable Character Sets (DRCS)](https://vt100.net/mirror/mds-199909/cd3/term/vt420rm2.pdf#page=141).

Kundi borrows the idea of reusable shapes to round the corners of each prompt while keeping the message itself selectable text.

> [!NOTE]
> Filled prompts require the [Kitty graphics protocol](https://sw.kovidgoyal.net/kitty/graphics-protocol/).
> Other terminals display a rounded Unicode outline.
