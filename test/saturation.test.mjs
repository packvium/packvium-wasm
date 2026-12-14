import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';

/**
 * / audit C-04: a JSON count past 2^32 is narrowed to `usize`, which is 32 bits on
 * the wasm32 target this package ships. A truncating cast turns 2^32 into 0 and 2^32 + 1
 * into 1; the core saturates instead (`to_usize`, `grid::items_per_layer`). The Rust tests
 * prove the helpers on a 64-bit host only, so these run the same boundaries through the
 * built module. Each case pairs a value past 2^32, which must act as "no limit", with a
 * small control, which must bite -- so a pass cannot come from the field being ignored.
 */

const built = new URL('../src/pkg/packvium_wasm_bg.wasm', import.meta.url);
const TWO_TO_32 = 2 ** 32;

const skipWithoutModule = (t) => {
  if (existsSync(built)) return false;
  t.skip('src/pkg/ is produced by wasm-pack and is not in this repository');
  return true;
};

const placedCount = (result) =>
  result.containers.reduce((sum, container) => sum + container.placements.length, 0);

const cubes = (quantity, extra = {}) => ({
  id: 'cube', quantity, dimensions: { length: '1', width: '1', height: '1' }, ...extra,
});

const oneBox = (extra = {}) => ({
  id: 'box', quantity: 1, inner_dimensions: { length: '2', width: '2', height: '2' }, ...extra,
});

const placedInOneBox = async (container, item) => {
  const { pack } = await import('../src/node.js');
  return placedCount(await pack({ items: [item], containers: [container] }));
};

test('a tag limit of 2^32 or 2^32 + 1 does not truncate to 0 or 1 on wasm32', async (t) => {
  if (skipWithoutModule(t)) return;
  const fragile = cubes(3, { tags: ['fragile'] });
  for (const limit of [TWO_TO_32, TWO_TO_32 + 1]) {
    assert.equal(await placedInOneBox(oneBox({ tag_limits: { fragile: limit } }), fragile), 3, `limit ${limit}`);
  }
  assert.equal(await placedInOneBox(oneBox({ tag_limits: { fragile: 1 } }), fragile), 1);
});

test('a max_items of 2^32 + 1 does not truncate to 1 on wasm32', async (t) => {
  if (skipWithoutModule(t)) return;
  assert.equal(await placedInOneBox(oneBox({ max_items: TWO_TO_32 + 1 }), cubes(3)), 3);
  assert.equal(await placedInOneBox(oneBox({ max_items: 1 }), cubes(3)), 1);
});

/** The scene `portfolio.rs` caps starts with; counted work, not the clock, ends each start. */
const startIds = async (maxRestarts) => {
  const { pack } = await import('../src/node.js');
  const carton = (id, width, height) => ({
    id, dimensions: { length: '350', width: String(width), height: String(height) },
  });
  const effortBudget = {
    max_candidates_evaluated: 1_000_000, max_placement_attempts: 1_000_000, max_search_nodes: 1_000_000,
    ...(maxRestarts === undefined ? {} : { max_restarts: maxRestarts }),
  };
  const result = await pack({
    units: { length: 'mm' },
    items: [carton('b1', 250, 140), carton('b2', 250, 140), carton('b3', 230, 130), carton('b4', 250, 140)],
    containers: [{ id: 'box', inner_dimensions: { length: '600', width: '400', height: '250' } }],
    configuration: {
      solver_profile: 'balanced', multi_start_orders: 6, solvers: ['extreme_points'],
      time_limit_ms: 60_000, effort_budget: effortBudget,
    },
  });
  return result.termination.starts.map((start) => start.id);
};

test('a max_restarts of 2^32 or 2^32 + 2 does not truncate to 0 or 2 on wasm32', async (t) => {
  if (skipWithoutModule(t)) return;
  const uncapped = await startIds(undefined);
  assert.equal(uncapped.length, 6);
  for (const restarts of [TWO_TO_32, TWO_TO_32 + 2]) {
    assert.deepEqual(await startIds(restarts), uncapped, `max_restarts ${restarts}`);
  }
  assert.equal((await startIds(2)).length, 2);
});

test('a grid layer of 2^32 cells does not truncate to 0 on wasm32', async (t) => {
  if (skipWithoutModule(t)) return;
  const { pack } = await import('../src/node.js');
  // 65536 x 65536 cubes per layer: a truncating cast made the layer count divide by zero.
  const result = await pack({
    items: [cubes(3)],
    containers: [{ id: 'flat', inner_dimensions: { length: '65536', width: '65536', height: '1' } }],
    configuration: { solvers: ['grid'] },
  });
  assert.equal(result.algorithm.solver, 'grid');
  assert.equal(result.status, 'feasible');
  assert.equal(placedCount(result), 3);
});
