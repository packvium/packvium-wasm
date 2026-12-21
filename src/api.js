/**
 * The engine surface, bound to whichever loader the environment supplies.
 *
 * There is one implementation and two bindings: `index.js` for a browser, where the
 * WebAssembly module fetches itself over HTTP, and `node.js`, where it cannot -- a
 * `file:` URL is not something Node's `fetch` will read, so the bytes have to come off
 * disk. Splitting the two through `package.json`'s `exports` conditions rather than an
 * `if` in here is deliberate: a browser bundle never parses the Node binding at all, so
 * no bundler ever has to be told what to do with `node:fs`.
 */

import { InvalidRequestError, MalformedResult, fromWasm } from './errors.js';
import { nonFinitePointer, parseExact, stringifyExact } from './exact-json.js';

const MAX_U32 = 0xffffffff;

/** The module's answer, or the refusal it raised as the class `@packvium/engine` throws. */
/**
 * JSON text holds no infinity and no NaN, so a request holding one cannot reach the module as
 * itself, and `JSON.stringify` would send it as a different request. This package has no rule
 * table of its own, so it refuses it as the pointer-less `invalid_value`.
 */
function refuseNonFinite(request) {
  const pointer = nonFinitePointer(request);
  if (pointer !== null) throw new InvalidRequestError('invalid_value', '', `${pointer} must be a finite number`);
}

function answered(call) {
  try {
    return call();
  } catch (error) {
    throw fromWasm(error);
  }
}

export function createApi(defaultLoader) {
  let modulePromise;

  async function loadAndInitialize(loader) {
    const module = await loader();
    if (typeof module.default === 'function') {
      await module.default();
    }
    return module;
  }

  /**
   * The module, loaded once and shared by every call. A failed load is not kept: one
   * dropped `.wasm` fetch would otherwise break the page until it is reloaded, so
   * every caller waiting on it is refused and the next call starts over.
   */
  async function init(loader = defaultLoader) {
    if (modulePromise == null) {
      modulePromise = loadAndInitialize(loader).catch((error) => {
        modulePromise = null;
        throw error;
      });
    }
    return modulePromise;
  }

  async function pack(request) {
    refuseNonFinite(request);
    const wasm = await init();
    // A weight's `ticks` past 2^53 - 1 arrives as an exact `BigInt` (R19-01).
    return parseExact(answered(() => wasm.pack_json(stringifyExact(request))));
  }

  async function packJson(request) {
    const wasm = await init();
    return answered(() => wasm.pack_json(request));
  }

  async function call(entry, document, request) {
    const wasm = await init();
    return JSON.parse(answered(() => wasm[entry](JSON.stringify({ document, request }))));
  }

  /**
   * The exported commercial and control-plane API: a quote, a policy decision and catalog
   * version metadata over one canonical JSON document (docs/COMMERCE-API.md).
   *
   * The browser build has no JavaScript fallback to select between -- the WebAssembly
   * module *is* the engine here -- so these forward straight to it, and a caller gets the
   * same canonical result document `@packvium/engine` returns for the same input.
   */
  const commerce = {
    quote: (document, request) => call('commerce_quote_json', document, request),
    evaluatePolicy: (document, request) => call('commerce_evaluate_policy_json', document, request),
    catalogVersionInfo: (document, request) =>
      call('commerce_catalog_version_info_json', document, request),
  };

  /**
   * Weight rebalancing over an existing result, the WebAssembly module's `rebalance_json`
   * (docs/PUBLIC-API.md). Same name, arguments and answer as `@packvium/engine`'s
   * `rebalanceWeight`, so the call moves between the two packages unchanged.
   *
   * `maxMoves` is checked here because the module takes a `u32` and wasm-bindgen wraps
   * anything else into range: `-1` would arrive as four billion moves, not as an error.
   */
  async function rebalanceWeight(request, result, { maxMoves = 64 } = {}) {
    if (!Number.isSafeInteger(maxMoves) || maxMoves < 0 || maxMoves > MAX_U32) {
      throw new RangeError('maxMoves must be an integer from 0 to 4294967295');
    }
    const wasm = await init();
    return parseExact(
      answered(() => wasm.rebalance_json(stringifyExact(request), stringifyExact(result), maxMoves)),
    );
  }

  /**
   * Every way `result` fails to be a sound answer to `request`, as `{code, detail}` objects
   * identical to `packvium.validate`'s and `@packvium/engine`'s; an empty list means valid.
   * Throws `MalformedResult` for a result without the documented shape.
   */
  async function validate(request, result) {
    const wasm = await init();
    const outcome = JSON.parse(wasm.validate_json(stringifyExact(request), stringifyExact(result)));
    if (outcome.refusal) {
      throw new MalformedResult(outcome.refusal.message, outcome.refusal.kind);
    }
    return outcome.issues;
  }

  return { init, pack, packJson, rebalanceWeight, validate, commerce };
}
