// Playwright helpers for the desktop black-box checks. Keep failures free of page data.
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {TN10} from '../../base/src/networks.js';

export function check(condition) {
  if (!condition) throw new Error('check failed');
}
export const click = (frame, id) => frame.locator('#' + id).click();
export const text = (frame, id) => frame.locator('#' + id).textContent();
export const visible = (frame, id) => frame.locator('#' + id).isVisible();
export const wait = (frame, id, timeout = 30000) => frame.locator('#' + id).waitFor({timeout});
export const json = value => Buffer.from(JSON.stringify(value));

export async function pick(frame, id, buffers, duringPicker) {
  const page = frame.page();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(frame, id)]);
  if (duringPicker) await duringPicker();
  await chooser.setFiles([buffers].flat().map((buffer, i) => ({
    name: `sample-${i}.json`, mimeType: 'application/json', buffer
  })));
}

export async function download(frame, id) {
  const [file] = await Promise.all([frame.page().waitForEvent('download'), click(frame, id)]);
  try {
    const bytes = await readFile(await file.path());
    check(bytes.length > 0 && bytes.length <= 1048576);
    return bytes;
  } finally { await file.delete(); }
}

export async function noWorker(page) {
  // Worker teardown is asynchronous in Chromium. Observe the browser's target list.
  for (let i = 0; i < 100 && page.workers().length; ++i) await page.waitForTimeout(50);
  check(page.workers().length === 0);
}

export async function csp(frame, cold) {
  // Require an enforced violation. A rejected request alone can just mean offline mode.
  check(await frame.evaluate(async cold => {
    const directive = cold ? 'connect-src' : 'worker-src';
    const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]').content;
    if (!policy.split(';').some(s => s.trim() === `${directive} 'none'`)) return false;
    const blocked = new Promise(resolve => {
      document.addEventListener('securitypolicyviolation', e => {
        if (e.effectiveDirective === directive && e.disposition === 'enforce') resolve(true);
      });
      setTimeout(() => resolve(false), 3000);
    });
    if (cold) {
      try { await fetch('https://probe.invalid/'); return false; } catch {}
    } else {
      const url = URL.createObjectURL(new Blob(['close()'], {type:'text/javascript'}));
      try { new Worker(url).onerror = event => event.preventDefault(); } catch {}
      finally { URL.revokeObjectURL(url); }
    }
    return blocked;
  }, cold));
}

export async function background(frame, hidden) {
  // Headless Playwright forces tab focus. Exercise the document handler explicitly.
  await frame.evaluate(hidden => {
    if (hidden) Object.defineProperty(document, 'hidden', {value:true, configurable:true});
    else delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  check(await frame.evaluate(() => document.hidden) === hidden);
}

// Instrument the boundary only. No replacement signing code or synthetic success reply.
function observe(fallback) {
  // Playwright's serviceWorkers: 'block' reads a getter that throws inside the
  // opaque hot frame. Disable the API before any page script without reading it.
  Object.defineProperty(Navigator.prototype, 'serviceWorker', {value:undefined});
  if (fallback) {
    const Original = Blob;
    window.Blob = class extends Original {
      constructor(parts, options) {
        if (options?.type === 'text/javascript') {
          parts = ['Object.defineProperty(crypto,"subtle",{value:undefined});\n', ...parts];
        }
        super(parts, options);
      }
    };
  }
  const probe = window.desktopProbe = {signs:0, terminated:0, handoffs:[], ready:false};
  const {postMessage, terminate} = Worker.prototype;
  Worker.prototype.terminate = function () {
    ++probe.terminated;
    return terminate.call(this);
  };
  Worker.prototype.postMessage = function (message, ...args) {
    if (message.op === 'sign') {
      ++probe.signs;
      if (probe.changeIntent) {
        // Change only the amount in the message copy. Preserve the reviewed
        // digest and ID so the actual signer has to detect the mismatch.
        message = {...message, intent:{...message.intent, payment:'0.30000001'}};
      }
      if (probe.hold) {
        // Queue one real completion in this document until after cancellation.
        const deliver = this.onmessage;
        this.onmessage = event => {
          if (!event.data?.result?.signature) return deliver.call(this, event);
          probe.ready = true;
          probe.release = () => {
            delete probe.release;
            deliver.call(this, event);
          };
        };
      }
    }
    return postMessage.call(this, message, ...args);
  };
  if (parent !== window) addEventListener('message', e => {
    if (e.source === parent && document.body?.classList.contains('online')) {
      probe.handoffs.push(e.data);
    }
  });
}

// Never connect a routed socket to a server. Only these read requests are legal.
function answer(mock, method, params) {
  if (method === 'getUtxosByAddresses') {
    check(JSON.stringify(params) === JSON.stringify({addresses:[mock.address]}));
    ++mock.reads;
    return {entries:mock.entries};
  }
  check(JSON.stringify(params) === '{}');
  switch (method) {
    case 'getServerInfo':
      return {networkId:'testnet-10', isSynced:true, hasUtxoIndex:true, virtualDaaScore:12345};
    case 'getBlockDagInfo': return {network:'testnet-10'};
    case 'getFeeEstimate':
      ++mock.estimates;
      return {estimate:{normalBuckets:[{feerate:100}]}};
    case 'getSink':
      ++mock.sinks;
      return {sink:'42'.repeat(32)};
    default: throw new Error('unexpected RPC');
  }
}

export async function harness(browser, dir, scratch, report) {
  const files = {};
  report.sha256 = {};
  for (const [mode, name] of Object.entries({cold:'slh-wallet-cold.html', hot:'slh-wallet-hot.html', combined:'slh-wallet.html'})) {
    const html = await readFile(join(dir, name));
    report.sha256[name] = createHash('sha256').update(html).digest('hex');
    // Pin the three inputs for the entire run, including page reopens.
    const file = join(scratch, name);
    await writeFile(file, html, {flag:'wx'});
    files[mode] = pathToFileURL(file).href;
  }
  const mock = {reads:0, estimates:0, sinks:0, connections:0, submissions:0, denied:0, errors:0};
  const clean = () => check(!mock.denied && !mock.errors && !mock.submissions);
  async function open(mode, {fallback = false, clock = false} = {}) {
    const context = await browser.newContext({offline:true, acceptDownloads:true});
    context.on('serviceworker', () => ++mock.denied);
    context.setDefaultTimeout(10000);
    await context.route(/.*/, route => {
      if (route.request().url() === files[mode]) return route.continue();
      ++mock.denied;
      return route.abort();
    });
    await context.routeWebSocket(/.*/, socket => {
      if (mode !== 'hot' || !TN10.nodes.includes(socket.url())) {
        ++mock.denied;
        return socket.close();
      }
      ++mock.connections;
      socket.onMessage(data => {
        try {
          const {id, method, params} = JSON.parse(data);
          if (method === 'submitTransaction') ++mock.submissions;
          check(Number.isSafeInteger(id));
          socket.send(JSON.stringify({id, params:answer(mock, method, params)}));
        } catch {
          ++mock.denied;
          void socket.close();
        }
      });
    });
    await context.addInitScript(observe, fallback);
    const page = await context.newPage();
    page.on('pageerror', () => ++mock.errors);
    page.on('crash', () => ++mock.errors);
    page.on('websocket', () => ++mock.denied);
    page.on('popup', popup => { ++mock.denied; void popup.close(); });
    if (clock) await page.clock.install();
    await page.goto(files[mode]);
    check(page.url() === files[mode]);
    const frame = page.mainFrame();
    if (mode === 'cold') {
      await wait(frame, 'start');
      check((await text(frame, 'security')).includes('check passed'));
      await noWorker(page);
    } else if (mode === 'hot') await wait(frame, 'welcome');
    clean();
    return frame;
  }
  return {open, mock, clean};
}
