// The one way a popup is put next to its trigger (conv-696): Floating UI places it, flips it to the
// free side and shifts it into the view, and keeps it there while the layout changes.
// `popup` is shown, position: absolute or fixed at left/top 0; its CSS sets no other offset.
// Returns stop(): call it when the popup closes.
import "../vendor/floating-ui.js"; // UMD build, sets globalThis.FloatingUIDOM

const { autoUpdate, computePosition, offset, flip, shift } = globalThis.FloatingUIDOM;

export function floatAt(popup, trigger, placement, gap = 8) {
  return autoUpdate(trigger, popup, () =>
    computePosition(trigger, popup, {
      strategy: getComputedStyle(popup).position,
      placement,
      middleware: [offset(gap), flip({ padding: 8 }), shift({ padding: 8 })],
    }).then(({ x, y }) => { Object.assign(popup.style, { left: `${x}px`, top: `${y}px` }); }));
}
