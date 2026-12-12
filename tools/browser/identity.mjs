import {createHash, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {background, check, click, csp, download, json, noWorker, pick, text, visible, wait} from './browser.mjs';

const random = () => randomBytes(18).toString('hex');
const close = frame => frame.page().context().close();
const fill = (frame, id, value) => frame.locator('#' + id).fill(value);

async function session(frame, unlocked, fallback = false) {
  await wait(frame, 'lockState');
  check(await text(frame, 'lockState') === (unlocked ? 'Unlocked' : 'Locked'));
  check(await visible(frame, 'lockNow') === unlocked);
  check(await frame.evaluate(() => !document.querySelector('#words li') &&
    [...document.querySelectorAll('#secretBox input,#phraseVisible,#password')].every(field => !field.value)));
  if (!unlocked) return noWorker(frame.page());
  const workers = frame.page().workers();
  check(workers.length === 1 && workers[0].url().startsWith('blob:'));
  check(await workers[0].evaluate(() => !!crypto.subtle) === !fallback);
}

// The last eight bits of a 24-word mnemonic encode the entropy checksum.
async function inspectWords(words) {
  const list = (await readFile(new URL('../../slh-wallet/wallet/english.txt', import.meta.url), 'utf8')).trim().split(/\s+/);
  check(words.length === 24 && list.length === 2048);
  const bits = words.map(word => {
    const index = list.indexOf(word);
    check(index >= 0);
    return index.toString(2).padStart(11, '0');
  }).join('');
  const entropy = Buffer.from(bits.slice(0, 256).match(/.{8}/g).map(s => parseInt(s, 2)));
  check(createHash('sha256').update(entropy).digest()[0] === parseInt(bits.slice(256), 2));
  entropy.fill(0);
  return [...words.slice(0, 23), list[list.indexOf(words[23]) ^ 1]].join(' ');
}

async function credentials(frame, words, passphrase, password) {
  await fill(frame, 'phrase', words);
  await frame.locator('#advanced summary').click();
  for (const id of ['pass', 'pass2']) await fill(frame, id, passphrase);
  for (const id of ['newPassword', 'confirmPassword']) await fill(frame, id, password);
}

async function wallet(frame, fallback = false) {
  await click(frame, 'keyGo');
  await wait(frame, 'account');
  await session(frame, true, fallback);
  const vault = await download(frame, 'firstSave');
  const watch = JSON.parse(await download(frame, 'watch'));
  check(watch.address === await text(frame, 'address') && watch.network === 'testnet-10' && watch.contract === 'slh-pay-v2');
  check(Object.keys(watch).sort().join(' ') === 'address contract experimental network pk spk');
  check(JSON.parse(vault).pk === watch.pk);
  return {vault, watch};
}

async function unlock(frame, password, target = 'account') {
  await fill(frame, 'password', password);
  await click(frame, 'loginGo');
  await wait(frame, target);
  await session(frame, true);
}

async function reopen(frame, sample) {
  await pick(frame, 'open', sample.vault);
  await wait(frame, 'login');
  check(await text(frame, 'loginAddress') === sample.watch.address);
  await unlock(frame, sample.password);
  check(await text(frame, 'address') === sample.watch.address);
}

export async function identities({open}, test) {
  const passphrase = 'é-' + random(), password = random(), replacement = random();
  let frame, phrase, original, restored, other;
  await test('coldStartupAndEnforcedCsp', async () => {
    frame = await open('cold');
    await csp(frame, true);
  });
  await test('generate24ChecksumBackupAndSave', async () => {
    await click(frame, 'new');
    await click(frame, 'keyGo');
    await wait(frame, 'paper');
    await noWorker(frame.page());
    const words = await frame.locator('#words li').allTextContents();
    phrase = words.join(' ');
    const invalid = await inspectWords(words);
    await click(frame, 'written');
    await credentials(frame, invalid, passphrase, password);
    await click(frame, 'keyGo');
    await wait(frame, 'notice');
    check((await text(frame, 'notice')).includes('spelling') && await visible(frame, 'keys'));
    await noWorker(frame.page());
    await fill(frame, 'phrase', phrase);
    original = {...await wallet(frame), password};
    await close(frame);
  });
  await test('restoreNewFilePasswordAndManualLock', async () => {
    frame = await open('cold');
    await click(frame, 'restore');
    await credentials(frame, phrase, passphrase, replacement);
    restored = await wallet(frame);
    check(isDeepStrictEqual(original.watch, restored.watch));
    const a = JSON.parse(original.vault), b = JSON.parse(restored.vault);
    for (const field of ['salt', 'nonce', 'ciphertext']) check(a[field] && b[field] && a[field] !== b[field]);
    await click(frame, 'lockNow');
    await session(frame, false);
    await click(frame, 'openLogin');
    await unlock(frame, replacement);
    await click(frame, 'clear');
    await noWorker(frame.page());
  });
  await test('cancelRestoreAndClearSecrets', async () => {
    await click(frame, 'restore');
    await credentials(frame, phrase, passphrase, replacement);
    await click(frame, 'keyGo');
    await wait(frame, 'stop');
    await click(frame, 'stop');
    await wait(frame, 'start');
    await noWorker(frame.page());
    check(await frame.evaluate(() => [...document.querySelectorAll('#secretBox input,#phraseVisible')].every(field => !field.value)));
  });
  await test('differentBip39Passphrase', async () => {
    await click(frame, 'restore');
    await credentials(frame, phrase, random(), random());
    other = await wallet(frame);
    check(other.watch.pk !== original.watch.pk && other.watch.address !== original.watch.address);
    await close(frame);
  });
  await test('workerFallbackWithoutSubtleCrypto', async () => {
    frame = await open('cold', {fallback:true});
    await click(frame, 'restore');
    await credentials(frame, phrase, passphrase.normalize('NFKD'), random());
    const fallback = await wallet(frame, true);
    check(isDeepStrictEqual(original.watch, fallback.watch));
    await close(frame);
  });
  await test('wrongPasswordAndModifiedCiphertext', async () => {
    frame = await open('cold');
    const damaged = JSON.parse(original.vault);
    damaged.ciphertext = (damaged.ciphertext[0] === '0' ? '1' : '0') + damaged.ciphertext.slice(1);
    for (const [file, secret] of [[original.vault, replacement], [json(damaged), password]]) {
      await pick(frame, 'open', file);
      await fill(frame, 'password', secret);
      await click(frame, 'loginGo');
      await wait(frame, 'notice');
      check(/wrong password|damaged/i.test(await text(frame, 'notice')));
      check(await visible(frame, 'login') && !await visible(frame, 'account') && !await visible(frame, 'sign'));
      check(await frame.locator('#password').inputValue() === '');
      await noWorker(frame.page());
      await click(frame, 'cancelLogin');
    }
  });
  await test('wrongWatchIdentity', async () => {
    await pick(frame, 'observe', json(other.watch));
    await wait(frame, 'account');
    check(await text(frame, 'address') === other.watch.address);
    await pick(frame, 'openLogin', original.vault);
    await wait(frame, 'notice');
    check(/does not match/i.test(await text(frame, 'notice')) && !await visible(frame, 'login'));
    check(await text(frame, 'lockState') === 'Watch only');
    await noWorker(frame.page());
    await click(frame, 'clear');
  });
  await test('backgroundWhileUnlocking', async () => {
    await pick(frame, 'open', original.vault);
    await fill(frame, 'password', password);
    await click(frame, 'loginGo');
    await wait(frame, 'stop');
    await background(frame, true);
    await background(frame, false);
    await wait(frame, 'start');
    await noWorker(frame.page());
    check(await frame.locator('#password').inputValue() === '' && !await visible(frame, 'account'));
    check(/background/i.test(await text(frame, 'notice')));
  });
  await test('reopenAndUnlockSavedFile', async () => {
    await reopen(frame, original);
  });
  return {sample:original, frame};
}

export async function lifecycle({open}, test, sample, draft) {
  let frame;
  await test('pickerBackgroundResumesLockedReview', async () => {
    frame = await open('cold', {clock:true});
    await frame.locator('#minutes').selectOption('1');
    await reopen(frame, sample);
    await pick(frame, 'loadDraft', draft, async () => {
      await background(frame, true);
      await session(frame, false);
    });
    await background(frame, false);
    await wait(frame, 'check');
    await session(frame, false);
    check(await frame.evaluate(() => desktopProbe.signs === 0));
  });
  await test('signerRebuildRejectsChangedPayment', async () => {
    await click(frame, 'sign');
    await unlock(frame, sample.password, 'check');
    await frame.evaluate(() => { desktopProbe.changeIntent = true; });
    await click(frame, 'sign');
    await wait(frame, 'notice');
    await frame.evaluate(() => { desktopProbe.changeIntent = false; });
    check(/does not match/i.test(await text(frame, 'notice')));
    check(await visible(frame, 'check') && !await visible(frame, 'result'));
    await session(frame, false);
  });
  for (const action of ['cancel', 'background', 'timeout']) {
    await test(action + 'WhileSigning', async () => {
      await click(frame, 'sign');
      await unlock(frame, sample.password, 'check');
      const before = await frame.evaluate(() => {
        desktopProbe.hold = true;
        return {signs:desktopProbe.signs, terminated:desktopProbe.terminated};
      });
      await click(frame, 'sign');
      await wait(frame, 'stop');
      check(await frame.evaluate(() => desktopProbe.signs) === before.signs + 1);
      if (action === 'cancel') {
        // Deliver a valid queued reply after cancel to exercise the stale callback guard.
        await frame.waitForFunction(() => desktopProbe.ready, null, {timeout:120000});
        await click(frame, 'stop');
      } else if (action === 'background') {
        await background(frame, true);
        await background(frame, false);
      } else await frame.page().clock.fastForward(61000);
      await wait(frame, 'check');
      await session(frame, false);
      check(await frame.evaluate(() => desktopProbe.terminated) > before.terminated);
      if (action === 'cancel') await frame.evaluate(() => { desktopProbe.release(); desktopProbe.ready = false; });
      check(await visible(frame, 'check') && !await visible(frame, 'result') && !await visible(frame, 'vmFile'));
      check(/unlock/i.test(await text(frame, 'sign')));
      check((await text(frame, 'notice')).toLowerCase().includes({cancel:'cancel', background:'background', timeout:'inactivity'}[action]));
    });
  }
  await close(frame);
  await test('idleTimeout', async () => {
    frame = await open('cold', {clock:true});
    await frame.locator('#minutes').selectOption('1');
    await reopen(frame, sample);
    await frame.page().clock.fastForward(61000);
    await session(frame, false);
    check(/inactivity/i.test(await text(frame, 'notice')));
    await close(frame);
  });
}

export async function combined({open}, test, sample) {
  await test('combinedWorkerShutdownAndPublicHandoff', async () => {
    const shell = await open('combined');
    async function child(title) {
      const element = await shell.waitForSelector(`iframe[title="${title}"]`);
      check(await shell.locator('iframe').count() === 1);
      return element.contentFrame();
    }
    const cold = await child('Offline signing');
    await wait(cold, 'start');
    await csp(cold, true);
    await reopen(cold, sample);
    const [worker] = shell.page().workers();
    await Promise.all([worker.waitForEvent('close'), click(cold, 'toBalance')]);
    const hot = await child('Online wallet');
    await wait(hot, 'account');
    check(cold.isDetached() && await text(hot, 'address') === sample.watch.address);
    await noWorker(shell.page());
    check(await hot.evaluate(() => {
      try { void parent.document; return false; } catch { return true; }
    }));
    const handoffs = await hot.evaluate(() => desktopProbe.handoffs);
    check(isDeepStrictEqual(handoffs, [{event:'enter', data:{watch:sample.watch, signed:null, journal:null}}]));
    check(await hot.locator('input[type=password]').count() === 0);
    await csp(hot, false);
    await click(shell, 'cold');
    const back = await child('Offline signing');
    await wait(back, 'account');
    check(hot.isDetached() && await text(back, 'address') === sample.watch.address);
    await session(back, false);
    await click(back, 'openLogin');
    await unlock(back, sample.password);
    await close(shell);
  });
}
