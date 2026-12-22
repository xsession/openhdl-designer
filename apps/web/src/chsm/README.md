# Drawing and outline of CHSM

`model.js`, `geometry.js`, `gui.mjs`, `drawing_view.js`, `linear_view.js`, `linear_layout.js` and `drawing.css` come from
CHSM's editor (`chsm/web`, MIT, see `LICENSE`). Two changes: a group of conditions is headed `when`, and `Gui` and `DrawingView` take their SVG element, and an
`AbortSignal` that ends their window listeners, instead of looking for `#paper` in the page.

`layout.ts` is CHSM's `layout.py` (places states, routes transitions) for machines without states inside of states.
`machine.ts` joins both to the project's `StateMachine`.
