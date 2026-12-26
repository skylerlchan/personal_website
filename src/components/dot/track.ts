/** Screens of scroll between two stops. */
export const LEG = 1.6;
/** Words beside the picture instead of below it: the same rule as in dot.css. It goes by shape, so a phone on its side is wide too. */
export const WIDE = "(min-width: 560px) and (orientation: landscape)";
/** How many times the whole way lies on the page, one after the other. We stand in the middle one, so there is as much above as below: the way has no end in either direction. */
export const ROUNDS = 5;
/** Height of the scroll track, in large-viewport heights. */
export const trackHeight = (stops: number) => stops * ROUNDS * LEG + 1;
