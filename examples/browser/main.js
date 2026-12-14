/**
 * Pack an order in a web page, check the answer, and show where every item goes.
 *
 * `index.html` maps `@packvium/browser` to the package's browser entry, so this file
 * imports it exactly as an application would. Nothing here talks to a server.
 */

import { init, pack, validate } from '@packvium/browser';

const request = {
  units: { length: 'mm' },
  configuration: {
    // Counted work decides where the search stops, so every browser gives the same
    // answer. The wall-clock limit is only a safety fuse.
    effort_budget: { max_candidates_evaluated: 1000000 },
    time_limit_ms: 60000,
  },
  items: [
    { id: 'mug', quantity: 6, dimensions: { length: '120', width: '120', height: '100' }, weight: '400 g' },
    { id: 'plate', quantity: 8, dimensions: { length: '260', width: '260', height: '20' }, weight: '600 g' },
  ],
  containers: [
    { id: 'box', inner_dimensions: { length: '400', width: '400', height: '400' }, max_payload: '15 kg' },
  ],
};

const output = document.getElementById('output');

function cell(text, className) {
  const element = document.createElement('td');
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function placementRow(placement) {
  const { x, y, z } = placement.position;
  const row = document.createElement('tr');
  row.append(
    cell(placement.item_id),
    cell(x.value, 'number'),
    cell(y.value, 'number'),
    cell(z.value, 'number'),
    cell(placement.orientation),
  );
  return row;
}

function containerTable(container, index) {
  const table = document.createElement('table');
  table.className = 'placements';
  table.createCaption().textContent =
    `Box ${index + 1} (${container.container_type}): ${container.placements.length} placements, ` +
    `${container.volume_utilization} of the volume used`;
  const unit = container.placements[0]?.position.x.unit ?? '';
  table.createTHead().innerHTML =
    `<tr><th>Item</th><th>x (${unit})</th><th>y (${unit})</th><th>z (${unit})</th><th>Orientation</th></tr>`;
  table.createTBody().append(...container.placements.map(placementRow));
  return table;
}

function unpackedList(unpackedItems) {
  const list = document.createElement('ul');
  for (const unpacked of unpackedItems) {
    const entry = document.createElement('li');
    entry.textContent = `${unpacked.item_id} not packed: ${unpacked.reason}`;
    list.append(entry);
  }
  return list;
}

async function run() {
  // Fetches and instantiates the .wasm file once. Later calls reuse it.
  await init();
  const result = await pack(request);
  // An empty list means the result is valid for this request.
  const issues = await validate(request, result);

  document.getElementById('status').textContent = result.status;
  document.getElementById('validation').textContent =
    issues.length === 0 ? 'no issues' : issues.map((issue) => issue.code).join(', ');
  output.append(...result.containers.map(containerTable));
  if (result.unpacked_items.length > 0) output.append(unpackedList(result.unpacked_items));
  output.dataset.issues = String(issues.length);
  output.dataset.state = 'done';
}

run().catch((error) => {
  output.textContent = `Error: ${error.message}`;
  output.dataset.state = 'error';
});
