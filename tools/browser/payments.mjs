import {createECDH, createHash, randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {encodeAddress} from '../../base/src/address.js';
import {sompiToKas} from '../../base/src/amount.js';
import {check, click, csp, download, json, pick, text, visible, wait} from './browser.mjs';

const amount = n => sompiToKas(n) + ' TKAS';
const fee = 20000000n;
const hash = bytes => createHash('sha256').update(bytes).digest();
const hex = str => Buffer.from(str, 'hex');
function le(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}

// Derive the review digest independently from the actual exported fields.
function digest({inputs:[input], outputs}) {
  return hash(Buffer.concat([
    Buffer.from('Kaspa/SLH-DSA-SHA2-128s/pay/v2\0testnet-10\0'),
    hex(input.transactionId), le(input.index), le(input.sequence), le(input.amount), hash(hex(input.spk)),
    Buffer.of(outputs.length), ...outputs.flatMap(o => [le(o.amount), hash(hex(o.spk))])
  ])).toString('hex');
}

function payment(watch, index, total, pay) {
  const destination = createECDH('secp256k1').generateKeys(undefined, 'compressed').subarray(1);
  const recipient = encodeAddress(0, destination, 'kaspatest');
  const change = total - pay - fee;
  const outpoint = {transactionId:randomBytes(32).toString('hex'), index};
  const entry = {address:watch.address, outpoint, utxoEntry:{
    amount:total.toString(), scriptPublicKey:watch.spk, blockDaaScore:5000, isCoinbase:false, covenantId:null
  }};
  const outputs = [{amount:String(pay), spk:`000020${destination.toString('hex')}ac`, covenant:null}];
  if (change) outputs.push({amount:String(change), spk:watch.spk, covenant:null});
  return {recipient, outpoint, entry, total, pay, change, outputs, address:watch.address};
}

async function fields(frame, id) {
  return frame.locator('#' + id).evaluate(list => Object.fromEntries(
    [...list.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.firstChild.textContent])
  ));
}
function checkPayment(rows, p) {
  check(rows.Recipient === p.recipient && rows.Payment === amount(p.pay) && rows.Fee === amount(fee));
  if (p.change) check(rows.Change === amount(p.change) && rows['Change address · This wallet'] === p.address);
  else check(rows.Change.startsWith('None'));
}
function checkInput(rows, p) {
  check(rows.Outpoint === `${p.outpoint.transactionId}:${p.outpoint.index}` && rows.Sequence === '0');
  check(rows['Local transaction ID'] === p.txid);
}

async function lastPage(frame, plan) {
  check(await text(frame, 'balance') === '103.55');
  const breakdown = await text(frame, 'breakdown');
  for (const row of ['Spendable · 1.55 TKAS (2)', 'Amount / policy limited · 100 TKAS (1000)', 'Excluded coinbase / covenant · 2 TKAS (2)']) {
    check(breakdown.includes(row));
  }
  for (let i = 0; i < 10; ++i) await click(frame, 'nextPage');
  check(await text(frame, 'range') === '1001–1002 of 1002');
  check(await text(frame, 'outpoint') === `${plan.outpoint.transactionId}:${plan.outpoint.index}`);
  check(await frame.locator('#nextPage').isDisabled());
}

export async function drafts({open, mock}, test, watch, cold) {
  const plans = [payment(watch, 0, 100000000n, 30000000n), payment(watch, 1, 55000000n, 35000000n)];
  let hot;
  await test('hotCspFeeEstimateAndPageEleven', async () => {
    mock.address = watch.address;
    const extra = (index, options) => ({address:watch.address,
      outpoint:{transactionId:index.toString(16).padStart(64, '0'), index:0},
      utxoEntry:{...plans[0].entry.utxoEntry, ...options}});
    mock.entries = [
      ...Array.from({length:1000}, (_, n) => extra(n + 1, {amount:'10000000'})),
      ...plans.map(p => p.entry), extra(1001, {isCoinbase:true}), extra(1002, {covenantId:'ab'.repeat(32)})
    ];
    mock.baseline = mock.entries;
    hot = await open('hot');
    await csp(hot, false);
    await pick(hot, 'importWatch', json(watch));
    await wait(hot, 'account');
    check(await text(hot, 'address') === watch.address);
    await click(hot, 'refresh');
    await wait(hot, 'compose');
    check(mock.reads === 1 && mock.estimates === 1);
    check((await text(hot, 'estimate')).includes('100 sompi/g'));
    await lastPage(hot, plans[0]);
  });
  await test('coldSnapshotClassificationAndPageEleven', async () => {
    await pick(cold, 'snapshot', await download(hot, 'snapshot'));
    await wait(cold, 'compose');
    await lastPage(cold, plans[0]);
    await cold.locator('#to').fill(plans[0].recipient);
    await cold.locator('#pay').fill(sompiToKas(plans[0].pay));
    await click(cold, 'review');
    await wait(cold, 'check');
    plans[0].fromSnapshot = JSON.parse(await download(cold, 'draft'));
    await click(cold, 'back');
  });
  await test('twoIndependentHotDrafts', async () => {
    for (const p of plans) {
      const options = await hot.locator('#coins option').allTextContents();
      const index = options.findIndex(s => s.includes(p.outpoint.transactionId.slice(0, 8)));
      check(index >= 0);
      await hot.locator('#coins').selectOption({index});
      await hot.locator('#to').fill(p.recipient);
      if (p.change) await hot.locator('#pay').fill(sompiToKas(p.pay));
      else await click(hot, 'max');
      check(await hot.locator('#pay').inputValue() === sompiToKas(p.pay));
      await click(hot, 'prepare');
      await wait(hot, 'draftBox');
      checkPayment(await fields(hot, 'draftInfo'), p);
      const details = await fields(hot, 'draftInfoDetails');
      p.txid = details['Local transaction ID'];
      check(/^[0-9a-f]{64}$/.test(p.txid));
      checkInput(details, p);
      p.draft = await download(hot, 'exportDraft');
      const tx = JSON.parse(p.draft);
      if (p.fromSnapshot) check(isDeepStrictEqual(tx, p.fromSnapshot));
      const input = {...p.outpoint, amount:String(p.total), sequence:'0', spk:watch.spk, computeBudget:400, signatureScript:''};
      check(isDeepStrictEqual(tx, {version:1, subnetworkId:'00'.repeat(20), payload:'', lockTime:'0', gas:'0', inputs:[input], outputs:p.outputs}));
    }
    check(plans[0].txid !== plans[1].txid);
    await hot.page().context().close();
  });
  return plans;
}

async function rejectDraft(frame, files, expected) {
  await pick(frame, 'loadDraft', files);
  await wait(frame, 'notice');
  check(await visible(frame, 'account') && !await visible(frame, 'check'));
  check(!await visible(frame, 'result') && await frame.evaluate(() => desktopProbe.signs === 0));
  if (expected) check(expected.test(await text(frame, 'notice')));
}

export async function invalidDrafts(frame, test, plans) {
  const draft = plans[0].draft;
  await test('duplicateOutpointAcrossDrafts', async () => {
    const different = JSON.parse(draft);
    different.inputs[0].sequence = '1';
    await rejectDraft(frame, [draft, json(different)], /same input|duplicate/i);
  });
  await test('rejectMalformedAndOversizedDrafts', async () => {
    const raw = draft.toString();
    const malicious = '<i id="untrusted-markup">unexpected</i>';
    const bad = [
      Buffer.from(raw.replace('{', '{"versi\\u006fn":1,')),
      Buffer.from('['.repeat(20) + raw + ']'.repeat(20)),
      Buffer.from(raw.padEnd(65537)),
      json({...JSON.parse(raw), extra:malicious})
    ];
    for (const value of bad) await rejectDraft(frame, value);
    check(await frame.locator('#untrusted-markup').count() === 0);
  });
  await test('rejectDustChangeAndOverCap', async () => {
    const dust = JSON.parse(draft);
    dust.outputs[0].amount = '70000000';
    dust.outputs[1].amount = '10000000';
    await rejectDraft(frame, json(dust), /change.*too small/i);
    const overCap = JSON.parse(draft);
    overCap.outputs[0].amount = '24999999';
    await rejectDraft(frame, json(overCap), /fee cap/i);
  });
  await test('rejectInvalidAmountIndexAndSequence', async () => {
    for (const values of [{amount:'1.000000001'}, {amount:'9007199254740993'}, {index:4294967296}, {sequence:'18446744073709551616'}]) {
      const tx = JSON.parse(draft);
      Object.assign(tx.inputs[0], values);
      await rejectDraft(frame, json(tx));
    }
  });
}

export async function sign(frame, test, plans) {
  for (const [i, p] of plans.entries()) {
    await test(i ? 'approveSingleOutputMax' : 'approveTwoOutputsWithChange', async () => {
      if (!i) await pick(frame, 'loadDraft', plans.map(row => row.draft));
      await wait(frame, 'check');
      check(await text(frame, 'position') === `PAYMENT ${i + 1} OF 2`);
      check(await text(frame, 'lockState') === 'Unlocked');
      check(await frame.evaluate(() => desktopProbe.signs) === i);
      const details = await fields(frame, 'details');
      checkPayment({...details, Payment:await text(frame, 'send') + ' TKAS'}, p);
      check(details.Input === amount(p.total) && details['Total spent'] === amount(p.pay + fee));
      const technical = await fields(frame, 'technical');
      checkInput(technical, p);
      check(technical['Compute budget'] === '400 CBU');
      const masses = technical['Mass · compute / storage / transient'].split(' / ');
      check(masses.length === 3 && masses.every(n => /^\d+$/.test(n)));
      p.storageMass = BigInt(masses[1]);
      const draft = JSON.parse(p.draft);
      check(technical['Message digest'] === digest(draft));
      check(isDeepStrictEqual(JSON.parse(await download(frame, 'draft')), draft));
      await click(frame, 'sign');
      await wait(frame, 'result', 120000);
      check(await frame.evaluate(() => desktopProbe.signs) === i + 1);
      const receipt = await fields(frame, 'receipt');
      checkPayment(receipt, p);
      check(receipt['Local transaction ID'] === p.txid);
      p.signed = await download(frame, 'vmFile');
      p.rpc = await download(frame, 'rpcFile');
      const signed = JSON.parse(p.signed);
      const witness = signed.inputs[0].signatureScript;
      check(/^[a-f0-9]+$/.test(witness) && witness.length === 89623 * 2);
      check(digest(signed) === technical['Message digest']);
      signed.inputs[0].signatureScript = '';
      check(isDeepStrictEqual(signed, draft));
      const rpc = JSON.parse(p.rpc,(key,v,context)=>key==='value'?BigInt(context.source):v);
      check(Number.isSafeInteger(rpc.storageMass) && BigInt(rpc.storageMass) === p.storageMass);
      check(isDeepStrictEqual(rpc, {
        version:1, lockTime:0, gas:0, subnetworkId:draft.subnetworkId, payload:'', storageMass:rpc.storageMass, verboseData:null,
        inputs:[{previousOutpoint:p.outpoint, signatureScript:witness, sequence:0, sigOpCount:0, computeBudget:400, verboseData:null}],
        outputs:p.outputs.map(o => ({value:BigInt(o.amount), scriptPublicKey:o.spk, covenant:null, verboseData:null}))
      }));
      await click(frame, 'finish');
    });
  }
  await wait(frame, 'account');
  await frame.page().context().close();
}

async function importSigned(frame, data) {
  await pick(frame, 'importSigned', data);
  await wait(frame, 'broadcast');
  check(!await visible(frame, 'approval') && await frame.locator('#send').isDisabled());
}

export async function verify({open, mock}, test, plans) {
  const hot = await open('hot');
  await test('hotRejectsChangedSignatureAndRpcMass', async () => {
    const badSignature = JSON.parse(plans[0].signed);
    const input = badSignature.inputs[0];
    const s = input.signatureScript;
    input.signatureScript = s.slice(0, 6) + (s[6] === '0' ? '1' : '0') + s.slice(7);
    const badMass = JSON.parse(plans[1].rpc);
    ++badMass.storageMass;
    for (const bad of [badSignature, badMass]) {
      await importSigned(hot, json(bad));
      await click(hot, 'verify');
      await wait(hot, 'notice');
      check(!await visible(hot, 'approval') && await hot.locator('#send').isDisabled());
      check((bad === badSignature ? /SLH-DSA verification failed/i : /witness, budget/i).test(await text(hot, 'notice')));
      await click(hot, 'clear');
    }
  });
  for (const p of plans) {
    for (const format of ['signed', 'rpc']) {
      await test(`hotReviewAndRecheck_${format}_${p.outputs.length}outputs`, async () => {
        const before = mock.reads, sinks = mock.sinks;
        mock.entries = mock.baseline;
        await importSigned(hot, p[format]);
        check(await text(hot, 'address') === p.address && mock.reads === before);
        await click(hot, 'verify');
        await wait(hot, 'approval');
        check(await hot.locator('#send').isEnabled());
        checkPayment(await fields(hot, 'paymentInfo'), p);
        const details = await fields(hot, 'paymentInfoDetails');
        checkInput(details, p);
        check(details.Input === amount(p.total) && details.Outputs === String(p.outputs.length));
        check((await text(hot, 'send')).includes(amount(p.pay)));
        check(mock.reads === before + 1 && mock.sinks === sinks && mock.submissions === 0);
        // Only an explicit click may trigger a second read. Invalidate the input
        // before that click. Even a mock submit is a failure in this suite.
        if (format === 'signed') mock.entries = mock.baseline.filter(e => e !== p.entry);
        else {
          mock.entries = structuredClone(mock.entries);
          // Minus one preserves the storage quote for both fixtures. The live
          // amount still changes the V2 digest, so reconstruction must fail.
          mock.entries.find(e => e.outpoint.transactionId === p.outpoint.transactionId).utxoEntry.amount = String(p.total - 1n);
        }
        await click(hot, 'send');
        await wait(hot, 'notice');
        check(mock.reads === before + 2 && mock.sinks === sinks + 1 && mock.submissions === 0);
        check(!await visible(hot, 'approval') && await hot.locator('#send').isDisabled());
        check((format === 'signed' ? /input unavailable/i : /SLH-DSA verification failed/i).test(await text(hot, 'notice')));
        check(/not submitted/i.test(await text(hot, 'verifyNote')));
        check(!await visible(hot, 'attempt') && (await text(hot, 'journalCount')).startsWith('0 recorded'));
        await click(hot, 'clear');
      });
    }
  }
  await hot.page().context().close();
}
