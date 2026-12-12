#!/usr/bin/env node
// V-01 desktop only. Standard output is a single allowlisted JSON report.
import {createRequire} from 'node:module';
import {lstat, mkdtemp, open, realpath, rm} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {arch, release, type} from 'node:os';
import {check, harness} from './browser.mjs';
import {combined, identities, lifecycle} from './identity.mjs';
import {drafts, invalidDrafts, sign, verify} from './payments.mjs';

process.umask(0o077);
const require = createRequire(import.meta.url);
const playwright = process.env.SLH_PLAYWRIGHT || 'playwright';
const report = {
  status:'FAIL', started:new Date().toISOString(), os:`${type()} ${release()} ${arch()}`,
  node:process.version, protocol:'file:', headless:true, network:'offline with read-only mock WebSocket',
  simulated:['worker without SubtleCrypto', 'document visibility', 'page clock', 'file chooser selection'],
  checks:{}, privateExports:0
};
let stage = 'arguments';

async function exportPair(destination, plans) {
  const created = [];
  try {
    for (const [i, name] of ['two-output.signed.json', 'single-output.signed.json'].entries()) {
      const path = join(destination, name);
      const file = await open(path, 'wx', 0o600);
      created.push(path);
      try { await file.writeFile(plans[i].signed); }
      finally { await file.close(); }
    }
    report.privateExports = created.length;
  } catch (error) {
    for (const path of created) await rm(path, {force:true});
    throw error;
  }
}

async function run() {
  const [dir, flag, destination, ...extra] = process.argv.slice(2);
  check(dir && !extra.length && (flag === undefined || (flag === '--private-dir' && destination)));
  if (destination) {
    stage = 'privateDirectory';
    const stat = await lstat(destination);
    check(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077));
    check(await realpath(destination) === resolve(destination));
  }
  stage = 'launch';
  const scratch = await mkdtemp('/tmp/slh-desktop-');
  let browser;
  try {
    // Isolate Chromium's profile, downloads and crash directory from user data.
    for (const key of ['DEBUG', 'PWDEBUG', 'DEBUG_FILE', 'PLAYWRIGHT_DEBUG_LOG']) delete process.env[key];
    process.env.TMPDIR = scratch;
    report.playwright = require(playwright + '/package.json').version;
    check(report.playwright === '1.63.0');
    browser = await require(playwright).chromium.launch({
      executablePath:'/usr/bin/chromium', headless:true, downloadsPath:scratch,
      env:{HOME:scratch, TMPDIR:scratch, PATH:'/usr/bin:/bin', LANG:'C.UTF-8'},
      args:['--disable-background-networking', '--disable-component-update', '--disable-sync',
        '--disable-breakpad', '--disable-quic', '--host-resolver-rules=MAP * ~NOTFOUND',
        '--proxy-server=http://127.0.0.1:0', '--proxy-bypass-list=<-loopback>']
    });
    report.chromium = browser.version();
    stage = 'loadArtifacts';
    const h = await harness(browser, dir, scratch, report);
    async function test(name, action) {
      stage = name;
      await action();
      h.clean();
      report.checks[name] = 'PASS';
      stage = 'betweenChecks';
    }
    const {sample, frame} = await identities(h, test);
    const plans = await drafts(h, test, sample.watch, frame);
    await invalidDrafts(frame, test, plans);
    await sign(frame, test, plans);
    await verify(h, test, plans);
    await lifecycle(h, test, sample, plans[0].draft);
    await combined(h, test, sample);
    stage = 'networkAndShutdown';
    await browser.close();
    browser = null;
    h.clean();
    const {reads, estimates, sinks, connections, submissions, denied} = h.mock;
    report.mock = {reads, estimates, sinks, connections, submissions, denied};
    report.payments = plans.map(p => ({outputs:p.outputs.length, inputSompi:String(p.total),
      paymentSompi:String(p.pay), changeSompi:String(p.change), feeSompi:String(p.total - p.pay - p.change)}));
    if (destination) {
      stage = 'privateExport';
      await exportPair(destination, plans);
    }
  } finally {
    try { await browser?.close(); }
    finally { await rm(scratch, {recursive:true, force:true}); }
  }
}

try {
  await run();
  report.status = 'PASS';
} catch (error) {
  // Never print exceptions, assertion operands, Playwright logs or DOM content.
  report.checks[stage] = 'FAIL';
  report.locations = String(error?.stack).split('\n').filter(line => /^\s+at /.test(line))
    .map(line => line.match(/\/(browser|desktop|identity|payments)\.mjs:\d+:\d+\)?$/)?.[0].slice(1).replace(')', ''))
    .filter(Boolean).slice(0, 5);
  process.exitCode = 1;
}
report.passed = Object.values(report.checks).filter(value => value === 'PASS').length;
report.finished = new Date().toISOString();
console.log(JSON.stringify(report, null, 2));
