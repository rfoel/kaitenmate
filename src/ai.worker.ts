import { chooseMove, Difficulty } from './engine/ai';
import type { GameState } from './engine/game';

self.onmessage = (e: MessageEvent<{ id: number; state: GameState; difficulty: Difficulty }>) => {
  const { id, state, difficulty } = e.data;
  self.postMessage({ id, move: chooseMove(state, difficulty) });
};
