# @packvium/browser

Deterministic 3D bin packing and cartonization in the browser. This is the Packvium Rust
engine compiled to WebAssembly: the package contains the compiled module, so you need
neither Rust nor a separate download, and nothing is sent to a server.

Use it to pick the smallest carton for an order, build a pallet, load a shipping container,
or load a truck within its axle ratings and delivery-stop order. Every answer comes back as
coordinates and rotations for each item, with a reason for anything that did not fit.

## Install

```bash
npm install @packvium/browser
```

## Quick start

```js
import { init, pack } from '@packvium/browser';

await init();   // instantiates the module once; later calls reuse it

const request = {
  units: { length: 'mm' },
  configuration: {
    // Stop by counted work, not by the clock, so the answer is the same on any machine.
    // The time limit is only a safety fuse.
    effort_budget: { max_candidates_evaluated: 1000000 },
    time_limit_ms: 60000,
  },
  items: [
    { id: 'mug', quantity: 6, weight: '400 g', dimensions: { length: '120', width: '120', height: '100' } },
    { id: 'ladder', quantity: 1, weight: '6 kg', dimensions: { length: '1800', width: '300', height: '100' } },
  ],
  containers: [
    { id: 'box', max_payload: '15 kg', inner_dimensions: { length: '400', width: '400', height: '400' } },
  ],
};

const result = await pack(request);
console.log(result.status);          // "best_found": the ladder is longer than the box

// A refusal is an answer, not an error -- it never throws.
for (const unpacked of result.unpacked_items) {
  console.log(unpacked.item_id, unpacked.reason);   // ladder#1 no_compatible_container_dimensions
}
```

Every entry point is async, because the WebAssembly module has to be instantiated before the
first call. `init()` does that once and caches it; calling it up front is optional, and keeps
instantiation out of your first user interaction. `pack()` accepts an object and returns an
object, while `packJson()` takes and returns JSON text.

`rebalanceWeight(request, result, { maxMoves })` takes a request and the result packed from it
and moves items between that result's containers to reduce the spread of their payloads,
keeping every move that an independent validation accepts. It has the same name, arguments
and answer as `@packvium/engine`'s `rebalanceWeight`; `maxMoves` defaults to 64.

Lengths and weights are strings on purpose: they are parsed into exact integers, so `'0.1'` is a
tenth of a millimetre and never `0.09999999999999999`. The request and result are the same JSON
document every Packvium engine reads and writes; this package is the Rust engine compiled to
WebAssembly, so its answers are the Rust engine's own.

Each placement carries a `placement_id` that a later request's `fixed_placements` can quote to
pin exactly that box. Under every built-in objective the result also states
`optimality.lower_bound`, except for a made-to-measure container. A complete answer that
attains it reports `optimal`, which proves no packing obeying the request's rules scores
better, and any other answer carries the gap to the bound.

## Using it in your project

[`checkout.mjs`](examples/checkout.mjs) is written the way a cart page uses the package.
The customer changes a quantity; one function packs the cart, checks the plan with
`validate`, prices each parcel with `commerce.quote`, and returns what the page should
render. A cart that is itself wrong (a quantity of zero) comes back with a JSON Pointer to
the input to mark, and nothing is thrown at the customer.

Because the tariff is pinned by version and every amount is an exact integer, your server
computes the same parcels and the same price from the same request when the order is
placed. `@packvium/engine` has the server-side counterpart of this example.

Rules that most projects need on day one:

- An item that does not fit is not an error. The result lists it in `unpacked_items` with a
  reason, and everything else is still packed.
- Support is not required by default: `minimum_support_ratio` is 0, so an item may rest on
  nothing above the container floor, and the result then says so in `warnings`
  (`unsupported_placements: N placement(s) rest on nothing above the container floor; ...`).
  To require support, set it above 0:
  `configuration: { minimum_support_ratio: 0.75 }` asks for three quarters of the base.
- Set an `effort_budget` for any answer you store or show twice. See
  [Getting the same answer every time](#getting-the-same-answer-every-time).

## Errors

A request that is wrong (a missing field, a count of zero, an unknown unit) is refused before
anything is solved, with the same error classes `@packvium/engine` throws, exported from this
package under the same names:

```js
import { pack, InvalidRequestError } from '@packvium/browser';

try {
  await pack(request);
} catch (error) {
  if (!(error instanceof InvalidRequestError)) throw error;
  showFieldError(error.field, error.detail);   // "/items/0/quantity", "must be at least 1"
}
```

The classes:

- `InvalidRequestError` (a `RangeError`) carries `code`, `reason`, `field` (a JSON Pointer) and
  `detail`.
- `FixedPlacementError`, its subclass with code `invalid_fixed_placement`, is a fixed placement
  that is malformed or cannot hold.
- `UnsupportedFeatureError` lists the `fields` this engine does not implement yet.
- `CommerceInputError` is a commerce document or request the contract does not define.
- Text `packJson()` cannot parse is a plain `Error` with code `invalid_input`.

A request that breaks several rules reports the first one, in a fixed order that every engine
shares: an unsupported field first, then `units`, `output`, `currency`, `configuration`, the
items, the containers and the fixed placements. The order does not depend on how the request
was written.

A request that is valid but does not fit completely is no error. The result lists what was
left out, and why, in `unpacked_items`. [`examples/errors.mjs`](examples/errors.mjs) shows each
case.
[ERRORS.md](https://github.com/packvium/packvium-wasm/blob/main/docs/ERRORS.md)
has every reason, the full rule order and the handling patterns.

## Checking a result

*New in 1.7.0.*

`validate(request, result)` checks a result against the request it answers, from the JSON alone:
geometry, support and load, accounting, the result's facts and its score. It is the same
reference validator every Packvium package exports, so it returns the same list:

```js
import { MalformedResult, pack, validate } from '@packvium/browser';

const issues = await validate(request, await pack(request)); // [] -- valid
// [{ code: 'collision', detail: 'cube#1 with cube#2 in box#1' }] for two boxes in one place
```

It judges any engine's result, not only this package's. A result without the documented shape
rejects with `MalformedResult`, whose `kind` is `contract` or `shape`.

## Getting the same answer every time

`configuration.time_limit_ms` is a wall clock, and how far a search gets in it depends on the
device: a phone and a workstation can return different answers to the same request when the
clock stops the search. `configuration.effort_budget` counts work instead (candidates evaluated,
placements attempted, search nodes, restarts), so the search stops at the same point on every
device. For anything you store or compare, set an `effort_budget` and a generous `time_limit_ms`
as a fuse. `result.algorithm.time_limit_reached` tells you when the clock decided anyway.

`effort_limit` means the budget stopped work the search still had: a search that finishes on
exactly its budget reads `complete`, and `termination.any_start_truncated` says whether the
budget cut a start that might have won.

## Solver profiles

`configuration.solver_profile` picks how hard the search tries. Without one, the engine runs
`balanced`. Over JSON every profile starts from `time_limit_ms` 1000 and eight orderings, and
this engine (the Rust one) then adjusts the number of orderings per profile:

| Profile | Orderings it runs | Use it when |
| --- | --- | --- |
| `fast` | 1 | You need an answer in milliseconds, for example at checkout |
| `balanced` | up to 6 | Most work. This is the default |
| `quality` | at least 12, plus a beam over container plans | You can wait for a better arrangement |
| `exact_small` | up to 4 | The order is small and you want a proof when one exists |

An order of at most `exact_item_limit` items (7 by default) also gets an exact search, under
every profile.
[GUIDE.md](https://github.com/packvium/packvium-wasm/blob/main/docs/GUIDE.md#choosing-a-solver-profile)
compares the profiles across all engines.

## Browsers, bundlers and Node

The package has two entry points, chosen by `package.json`'s `exports` conditions:

- **browsers and bundlers** get the web build, which fetches the `.wasm` file sitting next to
  the module. Serve the package's `src/pkg/` directory with your other assets (bundlers that
  understand `new URL(..., import.meta.url)` do this for you);
- **Node** gets an entry point that reads the same `.wasm` bytes from disk, because Node's
  `fetch` cannot open a `file:` URL. Nothing to configure: `import ... from '@packvium/browser'`
  works in Node 18+, in server-side rendering and in a Node-environment test run.

`init()` also accepts a loader function, for a runtime that can do neither: it must return the
generated module's namespace, already initialized, or one whose `default` export initializes it.

## Pricing a shipment

Packvium prices a shipment in two separate ways. `commerce.quote` answers what a parcel costs
with one carrier. A container `rate_table` lets the packer choose the boxes the carrier bills
least for. A checkout usually does both: it packs with a rate table, then quotes the parcels.

### Quotes, policy and catalog versions

`commerce` provides the same deterministic commercial and control-plane API as every other
Packvium package: `quote()`, `evaluatePolicy()` and `catalogVersionInfo()`. Each works over one
document you supply, with no server round-trip, and is awaited after `init()`:

```js
import { commerce } from '@packvium/browser';

const commerceDocument = { tariffs: [{
  carrier_id: 'acme', service_id: 'ground',
  versions: [{
    effective_at: 0, dimensional_weight_divisor: 5000,
    cost_per_dimensional_kg_minor: { 'zone-a': 450 },
    minimum_charge_minor: 900, fuel_surcharge_permille: 120,
  }],
}] };
const quote = await commerce.quote(commerceDocument, {
  carrier_id: 'acme', service_id: 'ground', tariff_version: 1,
  zone: 'zone-a', actual_weight_g: 1200, volume_mm3: 6000000,
});
console.log(quote.quote.total_minor);
```

A refusal such as `tariff_not_found` comes back as `status: "rejected"` in the answer.
A document the contract does not define throws `CommerceInputError`.

### Choosing boxes by carrier charge

Give every container a `rate_table` (ascending `weight_brackets_g` and one `prices_minor` each)
and set `objective: 'lowest_landed_cost'` with a dimensional-weight divisor. From
[`objectives.mjs`](examples/objectives.mjs):

```js
// `box`, `widgets` and `dimensionalWeight` are defined at the top of examples/objectives.mjs.
const rated = (id, side, currency, prices) => box(id, side,
  { rate_table: { currency, weight_brackets_g: [6000, 20000], prices_minor: prices } });
const quoted = await pack({
  units: { length: 'mm' },
  currency: 'EUR',
  configuration: { objective: 'lowest_landed_cost', ...dimensionalWeight,
    effort_budget: { max_candidates_evaluated: 1000000 }, time_limit_ms: 60000 },
  items: widgets,
  containers: [rated('snug', '300', 'EUR', [2400, 3100]), rated('roomy', '400', 'EUR', [900, 1500])],
});
```

The roomy box wins with a charge of 1500 in `score[1]`, although it bills more dimensional
weight, because the snug box's first bracket is steep. The request's `currency` comes back in
the result and is never converted.

Every amount is an exact integer in minor units, at most 2^53 - 1.
[GUIDE.md](https://github.com/packvium/packvium-wasm/blob/main/docs/GUIDE.md#pricing-a-shipment)
compares the two ways and the three cost objectives.
[COMMERCE-API.md](https://github.com/packvium/packvium-wasm/blob/main/docs/COMMERCE-API.md)
is the full contract: the document format, every result shape and all rejection codes.

## Packaging that is not a rigid box

Three container fields change what "fits" means. This engine implements all three.
[GUIDE.md](https://github.com/packvium/packvium-wasm/blob/main/docs/GUIDE.md#packaging-that-is-not-a-rigid-box)
has the full rules and the combinations each one refuses.

### Pallet overhang

`pallet_overhang_limit: { length, width }` lets a load pass the deck by up to `length` at each
end and `width` at each side. Placements are measured from the corner of the overhang zone,
so on a deck with a 50 mm limit the deck itself starts at (50, 50). Only the deck carries
weight, and the result's `achieved_dimensions` is the deck grown by the overhang used.
[`objectives.mjs`](examples/objectives.mjs) puts a 1250 x 850 mm crate on a 1200 x 800 pallet.

### Bags

`deformable_boundary` describes a mailer or bag whose sheets fold around the load. Its `kind`
is `flat_bag` or `gusseted_bag`, the latter with a `side_gusset_depth`, a
`bottom_gusset_depth`, or both. A bag with a bottom gusset may also stand on it, with
`orientation: 'standing'`. [`shapes.mjs`](examples/shapes.mjs) fits more books into a mailer
once it has side gussets.

### Boxes cut to size

`made_to_measure` turns a container into a packaging machine: `inner_dimensions` is the
largest box it can cut, and each packed container is cut for its load on the `minimum` and
`increment` grid. The result reports the cut size and a `made_to_measure` block with its cost
and tare weight. No optimality bound is stated for such a request.

## Examples

Runnable, in [`examples/`](examples). Each one is a single file you can read top to bottom
and execute without a project around it.

| File | What it shows |
| --- | --- |
| [`checkout.mjs`](examples/checkout.mjs) | A cart page that shows parcels and a shipping estimate without calling your server: pack, validate and quote in one function, and a form error for a cart that is wrong. |
| [`basic.mjs`](examples/basic.mjs) | Initialize the module, pack an order, read placements, and see why an item was refused. |
| [`objectives.mjs`](examples/objectives.mjs) | Three objectives choosing different boxes for the same order, with the lower bound each answer states; a rate card priced in a declared `currency`; and `keep_upright`, `incompatible_tags`, `max_top_load` and `pallet_overhang_limit` changing what may be packed where. |
| [`errors.mjs`](examples/errors.mjs) | What a refused request looks like across WebAssembly: the error class, and its code, reason, field and detail. |
| [`commerce.mjs`](examples/commerce.mjs) | Quote a shipment in the browser with no server round-trip. |
| [`shapes.mjs`](examples/shapes.mjs) | Items that are not their box: complementary wedges sharing one crate as `convex_hull`, two copies of one wedge paired by a signed rotation (`-L-W+H`), a cushion that compresses under load until the crush limit refuses it, and a mailer that takes more books once it has side gussets. |
| [`rebalancing.mjs`](examples/rebalancing.mjs) | `rebalanceWeight` evening out payload between packed crates, the moves it made, and `maxMoves`. |

```bash
node examples/basic.mjs
```

All seven run unchanged in Node and, through a bundler, in a browser: they import
`@packvium/browser` by name and let the package pick its entry point.

[`browser/index.html`](examples/browser/index.html) is the same work in a real web page. It
loads the module, packs an order, validates the result and renders the placements as a table.
Serve the package directory over HTTP, for example `python3 -m http.server`, and open
`/examples/browser/`. A page opened from `file://` cannot fetch the `.wasm` file.

## Documentation

The documentation is in the source repository, not in the npm package.

| Document | Covers |
| --- | --- |
| [GUARANTEES.md](https://github.com/packvium/packvium-wasm/blob/main/docs/GUARANTEES.md) | What is promised and what is not. Start here. |
| [PUBLIC-API.md](https://github.com/packvium/packvium-wasm/blob/main/docs/PUBLIC-API.md) | Inputs, outputs and status semantics. |
| [UNITS-AND-NUMERICS.md](https://github.com/packvium/packvium-wasm/blob/main/docs/UNITS-AND-NUMERICS.md) | Units, accepted input forms, rounding policy. |
| [COMMERCE-API.md](https://github.com/packvium/packvium-wasm/blob/main/docs/COMMERCE-API.md) | The commercial/control-plane contract. |
| [GUIDE.md](https://github.com/packvium/packvium-wasm/blob/main/docs/GUIDE.md) | Solver profiles, pricing, non-rigid packaging and plan revisions, by task. |
| [ERRORS.md](https://github.com/packvium/packvium-wasm/blob/main/docs/ERRORS.md) | The errors a malformed request gets, and how to handle them. |
| [UPGRADING.md](https://github.com/packvium/packvium-wasm/blob/main/docs/UPGRADING.md) | What can change for a caller in each 1.x release, and what to do. |

Plan revisions are not part of this package. `@packvium/engine/revisions.js` has them, and
[GUIDE.md](https://github.com/packvium/packvium-wasm/blob/main/docs/GUIDE.md#revising-a-plan)
describes them.

The constraint reference and the benchmarks are at [packvium.com](https://packvium.com).

## Requirements

- a browser or bundler runtime with WebAssembly and dynamic `import()` support, or Node.js 18
  or later (the WebAssembly module uses reference types, which Node 16 cannot load);
- a custom `init()` loader only in a runtime that is neither and cannot fetch a
  package-relative WASM URL.

The release tarball is assembled and tested together with the canonical Rust source.
Its repository CI then tests the exact committed module, and tagged releases publish
only after the package version and generated files have been verified.

## The Packvium family

One request and result contract, implemented independently in four engines (Rust,
Python, PHP, JavaScript) and checked against each other on a shared fixture set: Python and
PHP to identical placements, Rust and JavaScript to a valid packing that scores no worse
than a per-fixture floor.
Pick the package for your stack; mixing them in one system is safe.

| Package | Install | Source |
| --- | --- | --- |
| Python: [`packvium`](https://pypi.org/project/packvium/) | `pip install packvium` | [packvium-python](https://github.com/packvium/packvium-python) |
| PHP: [`packvium/packvium`](https://packagist.org/packages/packvium/packvium) | `composer require packvium/packvium` | [packvium-php](https://github.com/packvium/packvium-php) |
| Rust: [`packvium`](https://crates.io/crates/packvium) | `packvium = "1.14"` | [packvium-rust](https://github.com/packvium/packvium-rust) |
| Node.js: [`@packvium/engine`](https://www.npmjs.com/package/@packvium/engine) | `npm install @packvium/engine` | [packvium-node](https://github.com/packvium/packvium-node) |
| Browser / WebAssembly: [`@packvium/browser`](https://www.npmjs.com/package/@packvium/browser) | `npm install @packvium/browser` | [packvium-wasm](https://github.com/packvium/packvium-wasm) |
| PHP FFI bridge: [`packvium/native-bridge`](https://packagist.org/packages/packvium/native-bridge) | `composer require packvium/native-bridge` | [packvium-php-bridge](https://github.com/packvium/packvium-php-bridge) |
| Python native selector: [`packvium-native`](https://pypi.org/project/packvium-native/) | `pip install 'packvium-native[native]'` | [packvium-python-adapter](https://github.com/packvium/packvium-python-adapter) |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports go through the process in
[SECURITY.md](SECURITY.md), not public issues.

## Citation

If Packvium supports your research, cite it as software. GitHub's **Cite this repository**
button reads [`CITATION.cff`](https://github.com/packvium/packvium-wasm/blob/main/CITATION.cff), and
[`codemeta.json`](https://github.com/packvium/packvium-wasm/blob/main/codemeta.json) carries the same record in
CodeMeta form.

```bibtex
@software{packvium_wasm,
  author  = {{Packvium contributors}},
  title   = {Packvium for browsers},
  version = {1.14.1},
  license = {MIT},
  url     = {https://packvium.com}
}
```

## License

MIT. See [LICENSE](LICENSE).
