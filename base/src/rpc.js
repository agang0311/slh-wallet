// Kaspa JSON wRPC: KCI transport shape + Kaswin lossless framing/error boundaries.
import {check,abortIfNeeded} from './bytes.js';
import {parseJson, jsonText} from './json.js';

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

export class JsonRpcClient {
  constructor({url, timeoutMs = 15000, WebSocketImpl = globalThis.WebSocket, allowedMethods = READ_METHODS,
    maxFrameChars = 64 * 1024 * 1024} = {}) {
    this.url = nodeUrl(url); this.timeoutMs = timeout(timeoutMs); this.WS = WebSocketImpl;
    check(typeof this.WS === 'function', 'WEBSOCKET_REQUIRED');
    check(Number.isSafeInteger(maxFrameChars) && maxFrameChars > 0, 'RPC_FRAME_LIMIT');
    this.allowed = new Set(allowedMethods); this.maxFrameChars = maxFrameChars;
    this.ws = null; this.connecting = null; this.cancelConnect = null;
    this.pending = new Map(); this.listeners = new Map(); this.next = 0;
    this.epoch = 0; this.chainRevision = 0; this.observation = null; this.info = null;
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
    const ws = this.ws; this.ws = null; this.epoch++; this.chainRevision++; this.observation = null; this.info = null;
    this.cancelConnect?.(reason); this.cancelConnect = null; this.connecting = null;
    if (ws) { ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null; try { ws.close(); } catch {} }
    for (const p of [...this.pending.values()]) p.finish(reason);
    if (ws) this.emit('disconnect', {reason});
  }
  async disconnect() { this.close(); }
  handleMessage(raw) {
    try {
      check(typeof raw === 'string' && raw.length <= this.maxFrameChars, 'RPC_FRAME');
      const readingCoins=[...this.pending.values()].some(p=>p.method==='getUtxosByAddresses');
      if (readingCoins && raw.length>8*1024*1024) throw new Error('LIMIT');
      const m = parseJson(raw,readingCoins?160000:2_000_000);
      check(m && typeof m === 'object' && !Array.isArray(m), 'RPC_MESSAGE');
      if (m.id != null) {
        const p = this.pending.get(m.id);
        if (!p) return;
        if (m.error != null) p.finish(new RpcError(p.method, m.error));
        else {
          if (m.params?.removedChainBlockHashes?.length) this.chainRevision++;
          p.finish(null, m.params);
        }
        return;
      }
      const params = m.params ?? {};
      if (m.method === 'virtualChainChangedNotification' || params.VirtualChainChanged) {
        const data = params.VirtualChainChanged ?? params;
        if (!Array.isArray(data.removedChainBlockHashes) || data.removedChainBlockHashes.length) this.chainRevision++;
        this.emit('virtual-chain-changed', {data});
      } else if (m.method === 'utxosChangedNotification' || params.UtxosChanged) {
        this.emit('utxos-changed', {data: params.UtxosChanged ?? params});
      }
    } catch (e) { this.close(e); }
  }
  call(method, params = {}, timeoutMs = this.timeoutMs, {signal} = {}) {
    check(this.allowed.has(method), 'RPC_METHOD'); timeout(timeoutMs); abortIfNeeded(signal);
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
      this.pending.set(id, {method, finish}); signal?.addEventListener('abort', onAbort, {once: true});
      this.connect().then(() => {
        if (done) return;
        try {
          abortIfNeeded(signal); check(this.ws?.readyState === 1, 'NODE_DISCONNECTED'); this.ws.send(payload);
        } catch (e) { finish(e); }
      }, e => finish(e));
    });
  }
  subscribeUtxosChanged(addresses) { return this.call('subscribe', {UtxosChanged: {addresses}}); }
  unsubscribeUtxosChanged(addresses) { return this.call('unsubscribe', {UtxosChanged: {addresses}}); }
  subscribeVirtualChainChanged(includeAccepted = false) {
    return this.call('subscribe', {VirtualChainChanged: {include_accepted_transaction_ids: Boolean(includeAccepted)}});
  }
  /** One physical connection + observed chain-removal fence; never automatic peer failover. */
  async withChainRead(task) {
    await this.connect();
    const epoch = this.epoch;
    if (!this.observation || this.observation.epoch !== epoch) {
      this.observation = {epoch, ready: this.subscribeVirtualChainChanged(false)};
    }
    const observation = this.observation;
    try { await observation.ready; } catch (e) {
      if (this.observation === observation) this.observation = null;
      throw e;
    }
    const revision = this.chainRevision;
    const current = () => check(this.ws?.readyState === 1 && this.epoch === epoch && this.chainRevision === revision, 'CHAIN_READ_CHANGED');
    current();
    const view = {call: async (...args) => { current(); const result = await this.call(...args); current(); return result; }};
    const result = await task(view); current(); return result;
  }
}
