import { chooseMove, Difficulty, robotRandom } from './engine/ai';
import type { GameState } from './engine/game';

/** seed: o da partida (o robô sorteia por ele, para o servidor conferir); sem ele, sorteio livre. */
self.onmessage = (e: MessageEvent<{ id: number; state: GameState; difficulty: Difficulty; seed?: number }>) => {
  const { id, state, difficulty, seed } = e.data;
  self.postMessage({ id, move: chooseMove(state, difficulty, seed === undefined ? Math.random : robotRandom(seed, state.ply)) });
};
