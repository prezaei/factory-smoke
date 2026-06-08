/**
 * Minesweeper logic tests — runs with: node minesweeper.test.js
 * Extracts and exercises the core game logic in isolation (no DOM).
 */

// ── Helpers ─────────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function assert(condition, label) {
  if (condition) {
    console.log(`  ✓ ${label}`);
    passed++;
  } else {
    console.error(`  ✗ ${label}`);
    failed++;
  }
}

function assertEqual(a, b, label) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (ok) {
    console.log(`  ✓ ${label}`);
    passed++;
  } else {
    console.error(`  ✗ ${label}  (got ${JSON.stringify(a)}, expected ${JSON.stringify(b)})`);
    failed++;
  }
}

function describe(name, fn) {
  console.log(`\n${name}`);
  fn();
}

// ── Game Logic (extracted from minesweeper.html) ─────────────────────────────

const DIFFICULTIES = {
  beginner:     { rows: 9,  cols: 9,  mines: 10 },
  intermediate: { rows: 16, cols: 16, mines: 40 },
  expert:       { rows: 16, cols: 30, mines: 99 },
};

function createBoard(rows, cols) {
  const board = [];
  for (let r = 0; r < rows; r++) {
    board[r] = [];
    for (let c = 0; c < cols; c++) {
      board[r][c] = { mine: false, revealed: false, flagged: false, adjacent: 0 };
    }
  }
  return board;
}

function forEachNeighbour(board, r, c, fn) {
  const rows = board.length, cols = board[0].length;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) fn(nr, nc);
    }
  }
}

function countAdjacentMines(board, r, c) {
  let count = 0;
  forEachNeighbour(board, r, c, (nr, nc) => { if (board[nr][nc].mine) count++; });
  return count;
}

function placeMines(board, rows, cols, mineCount, safeRow, safeCol) {
  const safe = new Set();
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const nr = safeRow + dr, nc = safeCol + dc;
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols) {
        safe.add(nr * cols + nc);
      }
    }
  }

  let placed = 0;
  let attempts = 0;
  while (placed < mineCount && attempts < 100000) {
    attempts++;
    const idx = Math.floor(Math.random() * rows * cols);
    if (safe.has(idx)) continue;
    const r = Math.floor(idx / cols), c = idx % cols;
    if (!board[r][c].mine) {
      board[r][c].mine = true;
      placed++;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!board[r][c].mine) {
        board[r][c].adjacent = countAdjacentMines(board, r, c);
      }
    }
  }
}

function revealCell(board, r, c, state) {
  const cell = board[r][c];
  if (cell.revealed || cell.flagged) return;

  cell.revealed = true;
  state.revealedCount++;

  if (cell.mine) {
    cell.hitMine = true;
    state.gameStatus = 'lost';
    return;
  }

  if (cell.adjacent === 0) {
    forEachNeighbour(board, r, c, (nr, nc) => revealCell(board, nr, nc, state));
  }
}

function checkWin(rows, cols, mineCount, revealedCount) {
  return revealedCount >= rows * cols - mineCount;
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('Board creation', () => {
  const board = createBoard(9, 9);
  assert(board.length === 9, 'has correct number of rows');
  assert(board[0].length === 9, 'has correct number of cols');
  assert(board.every(row => row.every(c => !c.mine)), 'no mines initially');
  assert(board.every(row => row.every(c => !c.revealed)), 'all cells hidden');
  assert(board.every(row => row.every(c => !c.flagged)), 'no flags initially');
  assert(board.every(row => row.every(c => c.adjacent === 0)), 'zero adjacency initially');
});

describe('Mine placement', () => {
  const { rows, cols, mines } = DIFFICULTIES.beginner;
  const board = createBoard(rows, cols);
  placeMines(board, rows, cols, mines, 4, 4);

  const totalMines = board.flat().filter(c => c.mine).length;
  assertEqual(totalMines, mines, 'correct number of mines placed');

  assert(!board[4][4].mine, 'first-click cell is safe');
  assert(!board[3][3].mine, 'neighbour (3,3) of first click is safe');
  assert(!board[3][4].mine, 'neighbour (3,4) of first click is safe');
  assert(!board[3][5].mine, 'neighbour (3,5) of first click is safe');
  assert(!board[4][3].mine, 'neighbour (4,3) of first click is safe');
  assert(!board[4][5].mine, 'neighbour (4,5) of first click is safe');
  assert(!board[5][3].mine, 'neighbour (5,3) of first click is safe');
  assert(!board[5][4].mine, 'neighbour (5,4) of first click is safe');
  assert(!board[5][5].mine, 'neighbour (5,5) of first click is safe');
});

describe('Mine placement — corner first click', () => {
  const { rows, cols, mines } = DIFFICULTIES.beginner;
  const board = createBoard(rows, cols);
  placeMines(board, rows, cols, mines, 0, 0);

  assert(!board[0][0].mine, 'corner first-click cell is safe');
  assert(!board[0][1].mine, 'neighbour (0,1) of corner click is safe');
  assert(!board[1][0].mine, 'neighbour (1,0) of corner click is safe');
  assert(!board[1][1].mine, 'neighbour (1,1) of corner click is safe');

  const total = board.flat().filter(c => c.mine).length;
  assertEqual(total, mines, 'correct mine count for corner start');
});

describe('Adjacency counts', () => {
  // Build a 3x3 board with mines at corners
  const board = createBoard(3, 3);
  board[0][0].mine = true;
  board[0][2].mine = true;
  board[2][0].mine = true;
  board[2][2].mine = true;

  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      if (!board[r][c].mine) board[r][c].adjacent = countAdjacentMines(board, r, c);

  assertEqual(board[1][1].adjacent, 4, 'center cell has 4 adjacent mines');
  assertEqual(board[0][1].adjacent, 2, 'top-center has 2 adjacent mines');
  assertEqual(board[1][0].adjacent, 2, 'left-center has 2 adjacent mines');
});

describe('Reveal mechanics', () => {
  const board = createBoard(5, 5);
  // Place a mine at (0,0) only
  board[0][0].mine = true;
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++)
      if (!board[r][c].mine) board[r][c].adjacent = countAdjacentMines(board, r, c);

  const state = { revealedCount: 0, gameStatus: 'playing' };

  revealCell(board, 4, 4, state); // bottom-right corner — far from mine, should cascade
  assert(board[4][4].revealed, 'clicked cell is revealed');
  assert(state.gameStatus === 'playing', 'game still playing after safe reveal');

  // All cells not adjacent to the mine should be revealed via flood fill
  const revealed = board.flat().filter(c => c.revealed).length;
  assert(revealed > 1, 'flood-fill revealed multiple cells from empty cell');
});

describe('Reveal mine triggers loss', () => {
  const board = createBoard(3, 3);
  board[1][1].mine = true;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      if (!board[r][c].mine) board[r][c].adjacent = countAdjacentMines(board, r, c);

  const state = { revealedCount: 0, gameStatus: 'playing' };
  revealCell(board, 1, 1, state);

  assert(board[1][1].revealed, 'mine cell is marked revealed');
  assert(board[1][1].hitMine, 'mine cell flagged as hit');
  assertEqual(state.gameStatus, 'lost', 'game status is lost');
});

describe('Flagging does not reveal', () => {
  const board = createBoard(3, 3);
  board[0][0].mine = true;
  board[0][0].flagged = true;

  const state = { revealedCount: 0, gameStatus: 'playing' };
  revealCell(board, 0, 0, state);

  assert(!board[0][0].revealed, 'flagged cell cannot be revealed');
  assertEqual(state.gameStatus, 'playing', 'game status unchanged after flagged cell click');
});

describe('Win condition', () => {
  const { rows, cols, mines } = DIFFICULTIES.beginner;
  const totalCells = rows * cols;
  const safeCells = totalCells - mines;

  assert(!checkWin(rows, cols, mines, safeCells - 1), 'not won with one safe cell remaining');
  assert(checkWin(rows, cols, mines, safeCells), 'won when all safe cells revealed');
  assert(checkWin(rows, cols, mines, safeCells + 1), 'won even with excess count');
});

describe('Difficulty configurations', () => {
  const cfg = DIFFICULTIES;
  assert(cfg.beginner.mines < cfg.intermediate.mines, 'beginner has fewer mines than intermediate');
  assert(cfg.intermediate.mines < cfg.expert.mines, 'intermediate has fewer mines than expert');
  assert(cfg.beginner.rows * cfg.beginner.cols > cfg.beginner.mines, 'beginner board has more cells than mines');
  assert(cfg.intermediate.rows * cfg.intermediate.cols > cfg.intermediate.mines, 'intermediate board is valid');
  assert(cfg.expert.rows * cfg.expert.cols > cfg.expert.mines, 'expert board is valid');
});

describe('Neighbour iteration — edge cases', () => {
  const board = createBoard(3, 3);
  let count = 0;
  forEachNeighbour(board, 0, 0, () => count++);
  assertEqual(count, 3, 'corner cell has 3 neighbours');

  count = 0;
  forEachNeighbour(board, 0, 1, () => count++);
  assertEqual(count, 5, 'edge cell has 5 neighbours');

  count = 0;
  forEachNeighbour(board, 1, 1, () => count++);
  assertEqual(count, 8, 'center cell has 8 neighbours');
});

describe('Mine count constraints', () => {
  // Ensure mine count never exceeds safe cells
  for (const [name, cfg] of Object.entries(DIFFICULTIES)) {
    const safeCells = cfg.rows * cfg.cols - cfg.mines;
    assert(safeCells > 0, `${name}: at least one safe cell exists`);
    assert(cfg.mines > 0, `${name}: at least one mine`);
  }
});

describe('Flood fill does not reveal flagged cells', () => {
  const board = createBoard(5, 5);
  // No mines — entire board should cascade from any cell
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 5; c++)
      board[r][c].adjacent = 0;

  // Flag center cell
  board[2][2].flagged = true;

  const state = { revealedCount: 0, gameStatus: 'playing' };
  revealCell(board, 0, 0, state);

  assert(!board[2][2].revealed, 'flagged cell stays hidden during flood fill');
});

// ── Summary ───────────────────────────────────────────────────────────────────

console.log(`\n${'─'.repeat(50)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
} else {
  console.log('All tests passed! ✓');
}
