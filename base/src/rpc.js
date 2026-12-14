// Kaspa JSON wRPC: KCI transport shape + Kaswin lossless framing/error boundaries.
import {check,abortIfNeeded} from './bytes.js';
import {parseJson, jsonText, uint} from './json.js';

export const READ_METHODS = Object.freeze(['getServerInfo', 'getInfo', 'getBlockDagInfo', 'getSink',
  'getSinkBlueScore', 'getBlock', 'getBlocks', 'getUtxosByAddresses', 'getVirtualChainFromBlock',
  'getVirtualChainFromBlockV2', 'getFeeEstimate', 'getFeeEstimateExperimental',
  'getMempoolEntriesByAddresses', 'getMempoolEntry', 'subscribe', 'unsubscribe']);
export class RpcError extends Error {
  constructor(method, rpc) {
    super(`${method}: ${typeof rpc === 'string' ? rpc : rpc?.message ?? jsonText(rpc)}`);
    this.name = 'RpcError'; this.method = method; this.rpc = rpc;
  }
}
export function nodeUrl(value) {
  const u = new URL(value);
  check(['ws:', 'wss:'].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash, 'RPC_URL');
  check(!/\/borsh\/?$/i.test(u.pathname), 'RPC_JSON_ENDPOINT_REQUIRED');
  return u.href;
}
/** Explicit conversion helper; construction never silently changes a URL. */
export function jsonEndpoint(value) {
  const u = new URL(value);
  u.pathname = u.pathname.replace(/\/wrpc\/borsh\/?$/i, '/wrpc/json').replace(/\/wrpc\/?$/i, '/wrpc/json');
  return nodeUrl(u.href);
}
const timeout = n => { check(Number.isSafeInteger(n) && n > 0 && n <= 30000, 'RPC_TIMEOUT_RANGE'); return n; };

const addressRead = 'getUtxosByAddresses';
const addressBytes = 8 * 1024 * 1024;

// All numeric fields in a UTXO reply are unsigned integers. A fraction or
// exponent can round to an apparently valid integer during JSON conversion.
function checkAddressNumbers(raw) {
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '"') quoted = !quoted;
    else if (quoted && c === '\\') i++;
    else if (!quoted && (c === '.' || c === '-' ||
        ((c === 'e' || c === 'E') && raw[i-1] >= '0' && raw[i-1] <= '9'))) throw new Error('RPC_INTEGER');
  }
}

export class JsonRpcClient {
  constructor({url, timeoutMs = 15000, WebSocketImpl = globalThis.WebSocket, allowedMethods = READ_METHODS,
    maxFrameChars = 64 * 1024 * 1024} = {}) {
    this.url = nodeUrl(url); this.timeoutMs = timeout(timeoutMs); this.WS = WebSocketImpl;
    check(typeof this.WS === 'function', 'WEBSOCKET_REQUIRED');
    check(Number.isSafeInteger(maxFrameChars) && maxFrameChars > 0, 'RPC_FRAME_LIMIT');
    this.allowed = new Set(allowedMethods); this.maxFrameChars = maxFrameChars;
    this.ws = null; this.connecting = null; this.cancelConnect = null;
    this.pending = new Map(); this.listeners = new Map(); this.next = 0;
    this.epoch = 0; this.chainRevision = 0; this.observation = null;
  }
  addEventListener(kind, fn) {
    if (!this.listeners.has(kind)) this.listeners.set(kind, new Set());
    this.listeners.get(kind).add(fn);
  }
  removeEventListener(kind, fn) { this.listeners.get(kind)?.delete(fn); }
  emit(kind, data) { for (const fn of this.listeners.get(kind) ?? []) { try { fn(data); } catch {} } }
  connect() {
    if (this.ws?.readyState === 1) return Promise.resolve();
    if (this.connecting) return this.connecting;
    let ws;
    try { ws = new this.WS(this.url); } catch (e) { return Promise.reject(e); }
    this.ws = ws; this.epoch++;
    this.connecting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(new Error('CONNECT_TIMEOUT')), this.timeoutMs);
      this.cancelConnect = reason => { clearTimeout(timer); reject(reason); };
      ws.onopen = () => {
        if (this.ws !== ws) return;
        clearTimeout(timer); this.cancelConnect = null; this.connecting = null;
        resolve(); this.emit('connect', {});
      };
      ws.onerror = () => { if (this.ws === ws) this.close(new Error('CONNECT_FAILED')); };
      ws.onclose = () => { if (this.ws === ws) this.close(new Error('NODE_DISCONNECTED')); };
      ws.onmessage = event => { if (this.ws === ws) this.handleMessage(event.data); };
    });
    return this.connecting;
  }
  close(reason = new Error('NODE_CLOSED')) {
    const ws = this.ws; this.ws = null; this.epoch++; this.chainRevision++; this.observation = null;
    this.cancelConnect?.(reason); this.cancelConnect = null; this.connecting = null;
    if (ws) { ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null; try { ws.close(); } catch {} }
    for (const p of [...this.pending.values()]) p.finish(reason);
    if (ws) this.emit('disconnect', {reason});
  }
  async disconnect() { this.close(); }
  handleMessage(raw) {
    try {
      check(typeof raw === 'string', 'RPC_FRAME');
      const coins = this.pending.values().next().value?.method === addressRead;
      if (coins && (raw.length > addressBytes ||
          (/[^\x00-\x7f]/.test(raw) && new TextEncoder().encode(raw).length > addressBytes))) throw new Error('LIMIT');
      check(raw.length <= this.maxFrameChars, 'RPC_FRAME');
      const m = parseJson(raw, coins ? 160000 : 2_000_000);
      if (coins && m?.id != null) {
        check(this.pending.has(m.id), 'RPC_RESPONSE_ID');
        if (m.error == null) checkAddressNumbers(raw);
        else check(raw.length <= 65536, 'RPC_CONTROL_SIZE');
      }
      this.dispatch(m);
    } catch (e) { this.close(e); }
  }
  dispatch(m) {
    check(m && typeof m === 'object' && !Array.isArray(m), 'RPC_MESSAGE');
    // A contradictory envelope cannot establish either rejection or pool absence.
    check(m.error == null || m.params == null, 'RPC_MESSAGE');
    if (m.id != null) {
      const p = this.pending.get(m.id);
      if (!p) return;
      check(p.sent, 'RPC_RESPONSE_ID');
      if (m.error != null) p.finish(new RpcError(p.method, m.error));
      else {
        if (m.params?.removedChainBlockHashes?.length) {
          this.chainRevision++;
          this.emit('chain-removed', {removed: null});
        }
        p.finish(null, m.params);
      }
      return;
    }
    const params = m.params ?? {};
    if (m.method === 'virtualChainChangedNotification' || params.VirtualChainChanged) {
      const data = params.VirtualChainChanged ?? params;
      const removed = data.removedChainBlockHashes;
      const valid = Array.isArray(removed) && removed.every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h));
      if (!valid || removed.length) {
        this.chainRevision++;
        this.emit('chain-removed', {removed: valid ? removed : null});
      }
      this.emit('virtual-chain-changed', {data});
    }
  }
  call(method, params = {}, timeoutMs = this.timeoutMs, {signal, beforeSend} = {}) {
    check(this.allowed.has(method), 'RPC_METHOD'); timeout(timeoutMs); abortIfNeeded(signal);
    // Apply the smaller address frame budget before decoding the response id.
    check(!this.pending.size || (method !== addressRead &&
      this.pending.values().next().value.method !== addressRead), 'RPC_BUSY');
    check(this.next < Number.MAX_SAFE_INTEGER, 'RPC_ID_EXHAUSTED');
    const id = ++this.next, payload = jsonText({id, method, params});
    if ((method === 'subscribe' || method === 'unsubscribe') && Object.hasOwn(params, 'VirtualChainChanged')) {
      this.chainRevision++; this.observation = null;
    }
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, value) => {
        if (done) return; done = true;
        clearTimeout(timer); signal?.removeEventListener('abort', onAbort); this.pending.delete(id);
        if (error) reject(error); else resolve(value);
      };
      const onAbort = () => finish(signal.reason ?? new Error('RPC_ABORTED'));
      const timer = setTimeout(() => finish(new Error(`RPC_TIMEOUT: ${method}`)), timeoutMs);
      const request = {method, finish, sent:false};
      this.pending.set(id, request); signal?.addEventListener('abort', onAbort, {once: true});
      this.connect().then(() => {
        if (done) return;
        try {
          beforeSend?.();
          abortIfNeeded(signal); check(this.ws?.readyState === 1, 'NODE_DISCONNECTED');
          request.sent = true; this.ws.send(payload);
        } catch (e) { finish(e); }
      }, e => finish(e));
    });
  }
  subscribeVirtualChainChanged(includeAccepted = false) {
    return this.call('subscribe', {VirtualChainChanged: {include_accepted_transaction_ids: Boolean(includeAccepted)}});
  }
  /** One physical connection + observed chain-removal fence; never automatic peer failover.
   *  When watch is a Set of 64-hex selected-chain block hashes, only removals of watched blocks,
   *  malformed notifications or response-level removals invalidate this read. */
  async withChainRead(task, watch = null) {
    check(watch === null || watch instanceof Set, 'CHAIN_READ_CHANGED');
    const connection = this.connect(), epoch = this.epoch;
    await connection;
    check(this.ws?.readyState === 1 && this.epoch === epoch, 'CHAIN_READ_CHANGED');
    if (!this.observation || this.observation.epoch !== epoch) {
      this.observation = {epoch, ready: this.subscribeVirtualChainChanged(false)};
    }
    const observation = this.observation;
    try {
      const ack = await observation.ready;
      check(uint(ack?.id, 'CHAIN_READ_CHANGED') < (1n << 64n), 'CHAIN_READ_CHANGED');
    } catch (e) {
      if (this.observation === observation) this.observation = null;
      throw e;
    }
    const revision = this.chainRevision;
    let invalidated = false;
    const onRemoved = ({removed}) => {
      if (watch && (removed === null || removed.some(h => watch.has(h)))) invalidated = true;
    };
    if (watch) this.addEventListener('chain-removed', onRemoved);
    const current = () => check(this.ws?.readyState === 1 && this.epoch === epoch && this.observation === observation &&
      (watch ? !invalidated : this.chainRevision === revision), 'CHAIN_READ_CHANGED');
    try {
      current();
      const view = {
        watch: hash => { check(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), 'CHAIN_READ_CHANGED'); watch?.add(hash); },
        call: async (...args) => { current(); const result = await this.call(...args); current(); return result; }
      };
      const result = await task(view); current(); return result;
    } finally {
      if (watch) this.removeEventListener('chain-removed', onRemoved);
    }
  }
}
