import type { Game } from "../../shared/model";
/** Changes the game. With a message, a notice offers to undo the change. */
export type Edit = (change: (g: Game) => void, undo?: string) => void;
