# Feature: Haunted theme becomes Kiro classic purple

## Acceptance criteria
1. The `haunted` theme keeps its id (`haunted`) and its name and label ("🌫 Haunted"). Saved theme choices keep working.
2. Its palette in `extension/styles.css` follows the Kiro dark editor colours: plum-charcoal background and panels (`#211d25`, `#28242e`, `#352f3d`), border `#4a464f`, Kiro purple accent `#9e61ff`, hover `#b080ff`, and purple gradients for buttons, the header and user bubbles.
3. White text on the accent gradient, theme text on panels, muted text, lines and the accent meet WCAG 2.1 AA (4.5:1 for text, 3:1 for lines and outlines). The Graph tab colours stay within the contrast test in every theme.
4. The playground's `haunted` theme (`public/css/playground.css`) uses the same base colours.
5. `docs/appearance.mdx` describes the new look.

## Notes
- Colour source: the Kiro dark theme (`editor.background #211d25`, `focusBorder #9e61ff`, `button.background #7138cc`, `textLink.foreground #b080ff`), as published in a VS Code fork of the Kiro theme, and Kiro's brand purple `#9046FF`.
- No other theme changes.
