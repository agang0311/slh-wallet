"""Differential and adversarial tests. Logs omit all key and witness bytes."""
from copy import deepcopy
from hashlib import blake2b, sha256
import json
import struct
import subprocess
from fixtures import (HERE, NET, RECIPIENT, attach, binding, contract, draft, keypair,
                      p2sh_spk, probe, push, scriptgen, sign, verify)
from wallet.script import query_address
from slh205 import verify_counted
from bound import bound

passed = 0
failed = []
limits = {n:bound(n)['upperUnits'] for n in (1,2)}


def record(name, ok, **fields):
    global passed
    if ok:
        passed += 1
    else:
        failed.append(name)
    print(json.dumps(dict(case=name, status='PASS' if ok else 'FAIL', **fields)), flush=True)


def vm(name, tx, expect=None, *, kind='V2', mass_error=None, stage='vm', earlier=None):
    result = probe(tx)
    items = result['inputs']
    first = items[0] if items else {}
    error = first.get('error') or result.get('error')
    valid = expect is None
    mass = result.get('mass', {})
    ok = (result['stage'] == stage and (error is None if valid else (error or '').startswith(expect))
          and result['ok'] == (valid and mass_error is None))
    if stage == 'vm':
        ok &= len(items)==len(tx['inputs']) and all(item['ok']==valid for item in items)
        ok &= (result['vmOk'] == valid and first['ok'] == valid and first['usedSigOps'] == 0)
        if mass_error:
            ok &= not mass[mass_error]
        if kind == 'V2' and valid:
            ok &= (first['usedUnits'] <= limits[len(tx['outputs'])]
                   and first['coveringBudget'] == first['usedUnits']//10000)
    record(name, ok, kind=kind, expected=expect or 'ACCEPT', stage=result['stage'],
           isolationRule=earlier, vmOk=result.get('vmOk'), error=error, units=first.get('usedUnits'),
           coveringCBU=first.get('coveringBudget'), limit=first.get('committedUnits'), mass=mass)
    return result


def flip(data, i):
    return data[:i] + bytes([data[i]^1]) + data[i+1:]


def change(tx, path, replacement):
    other = deepcopy(tx)
    target = other
    *parents, last = path.split('.')
    for k in parents:
        target = target[int(k) if k.isdigit() else k]
    target[last] = replacement
    return other


def covenant(tx, index):
    # consensus/core/src/hashing/covenant_id.rs, single authorized output
    i, = tx['inputs']
    o = tx['outputs'][index]
    spk = bytes.fromhex(o['spk'])
    data = bytes.fromhex(i['transactionId']) + struct.pack('<IQIQHQ', i['index'], 1, index,
                  int(o['amount']), int.from_bytes(spk[:2],'big'), len(spk)-2) + spk[2:]
    return dict(authorizingInput=0, covenantId=blake2b(data, key=b'CovenantID', digest_size=32).hexdigest())


def signed(sk, pk, n, two, *, index=None, sequence=None, total=None, output=None):
    r = contract(pk)
    tx = draft(r, n, two)
    i = tx['inputs'][0]
    if index is not None:
        i['index'] = index
    if sequence is not None:
        i['sequence'] = str(sequence)
    if total is not None:
        i['amount'] = str(total)
        tx['outputs'][0]['amount'] = str(total - 20_000_000 - 30_000_000*two)
    if output is not None:
        tx['outputs'][0]['spk'] = output
    msg = binding.digest(NET, tx)
    sig = sign(sk, msg)
    return attach(tx, r, sig), sig, msg


def mutations(tx, other, sig, other_sig, pk, other_pk, result):
    i, = tx['inputs']
    a, b = tx['outputs']
    redeem = contract(pk)
    additional = dict(i, transactionId='ab'*32)
    for name, path, value, reason in [
        ('pay_script', 'outputs.0.spk', '000020'+'ab'*32+'ac', 'EvalFalse'),
        ('pay_version', 'outputs.0.spk', '0001'+a['spk'][4:], 'EvalFalse'),
        ('pay_amount', 'outputs.0.amount', str(int(a['amount'])-1), 'EvalFalse'),
        ('change_script', 'outputs.1.spk', RECIPIENT, 'VerifyError'),
        ('change_version', 'outputs.1.spk', '0001'+b['spk'][4:], 'VerifyError'),
        ('change_amount', 'outputs.1.amount', str(int(b['amount'])+1), 'EvalFalse'),
        ('swap', 'outputs', [b,a], 'VerifyError'),
        ('outpoint_id', 'inputs.0.transactionId', 'a0'*32, 'EvalFalse'),
        ('outpoint_index', 'inputs.0.index', 0xffffffff, 'EvalFalse'),
        ('utxo_value', 'inputs.0.amount', str(int(i['amount'])+1), 'EvalFalse'),
        ('utxo_p2sh', 'inputs.0.spk', p2sh_spk(contract(other_pk)).hex(), 'EvalFalse'),
        ('sequence', 'inputs.0.sequence', '0', 'EvalFalse'),
        ('lock_time', 'lockTime', '1', 'VerifyError'),
        ('lane', 'subnetworkId', '00010000'+'00'*16, 'VerifyError'),
        ('payload', 'payload', 'ff', 'VerifyError'),
        ('add_input', 'inputs', [i,additional], 'VerifyError'),
        ('third_output', 'outputs', [a,b,dict(a,amount='5000000')], 'VerifyError'),
        ('delete_change', 'outputs', [a], 'EvalFalse'),
        ('delete_all_outputs', 'outputs', [], 'VerifyError'),
        ('pay_covenant', 'outputs.0.covenant', covenant(tx,0), 'VerifyError'),
        ('change_covenant', 'outputs.1.covenant', covenant(tx,1), 'VerifyError')]:
        vm(name, change(tx, path, value), reason)
    one = deepcopy(other)
    one['outputs'].append(dict(b,amount='5000000'))
    vm('add_change', one, 'EvalFalse')
    vm('native_gas', change(tx,'gas','1'), 'VerifyError', earlier='TxHasGas')
    vm('future_version', change(tx,'version',2), 'VerifyError', earlier='UnknownTxVersion')
    legacy = change(tx,'version',0)
    legacy['inputs'][0].pop('computeBudget')
    legacy['inputs'][0]['sigOpCount'] = 40
    vm('legacy_version', legacy, 'VerifyError')
    invalid = dict(authorizingInput=0, covenantId='00'*32)
    vm('bad_genesis', change(tx,'outputs.0.covenant',invalid), 'WrongGenesisCovenantId', stage='covenants')
    vm('auth_out_of_range', change(tx,'outputs.1.covenant',dict(invalid,authorizingInput=1)),
       'AuthInputOutOfBounds',stage='covenants')
    for name, position in [('R',0),('FORS_secret',16),('FORS_path',32),('WOTS',2928),
                           ('XMSS_path',3488),('final_auth',7855)]:
        vm(name, attach(deepcopy(tx),redeem,flip(sig,position)), 'EvalFalse')
    for name, wrong in [('truncated',sig[:-1]),('extended',sig+b'\0'),('empty_signature',b''),
                        ('wrong_message',other_sig)]:
        vm(name, attach(deepcopy(tx),redeem,wrong), 'EvalFalse')
    vm('wrong_redeem',attach(deepcopy(tx),flip(redeem,77),sig),'EvalFalse')
    wrong = deepcopy(other)
    wrong['inputs'][0]['spk'] = p2sh_spk(contract(other_pk)).hex()
    vm('wrong_key_contract',attach(wrong,contract(other_pk),other_sig),'EvalFalse')
    raw = bytes.fromhex(i['signatureScript'])
    alternate = b'\x4e'+len(sig).to_bytes(4,'little')+sig+push(redeem)
    for name, data, reason in [('extra_stack',b'\x51'+raw,'CleanStack'),
                               ('non_push',b'\x51\x75'+raw,'SignatureScriptNotPushOnly'),
                               ('missing_signature',push(redeem),'InvalidStackOperation'),
                               ('overflow_stack',b'\x00'*245+raw,'StackSizeExceeded'),
                               ('wider_push',alternate,None)]:
        vm(name, change(tx,'inputs.0.signatureScript',data.hex()),reason)
    budget = result['inputs'][0]['coveringBudget']
    for n in [0,budget-1,budget,258,399,401,65535]:
        updated = change(tx,'inputs.0.computeBudget',n)
        got = vm(f'budget_{n}',updated,'ExceededCommittedScriptUnits' if n < budget else None,
                 mass_error='withinBlockLimits' if n==65535 else None)
        record(f'budget_{n}_digest',binding.digest(NET,updated)==binding.digest(NET,tx)
               and got['mass']['compute']==result['mass']['compute']+(n-400)*100)
    for path, value in [('inputs.0.index',-1), ('inputs.0.index',2**32), ('inputs.0.sequence',str(2**64)),
                        ('inputs.0.sequence','01'), ('inputs.0.computeBudget',65536),
                        ('inputs.0.spk','0001'+i['spk'][4:]), ('outputs.0.amount','0')]:
        invalid = change(tx,path,value)
        p = subprocess.run([HERE/'vm-probe','check','-'],input=json.dumps(invalid).encode(),capture_output=True)
        record('fixture_'+path+'_'+str(value)[:5],p.returncode==2 and not p.stdout,stage='fixture',vmOk=None)
    storage = result['mass']['storage']
    for delta in [-1,0,1]:
        updated = dict(tx,storageMass=str(storage+delta))
        vm(f'storage_delta_{delta}',updated,mass_error='storageMatches' if delta else None)


def micro():
    # These standalone P2SH scripts exercise engine rules separately from V2 authorization.
    for name, code, reason in [
        ('alt_underflow','6c','EmptyStack'),('alt_cleared','516b51',None),
        ('empty_final','5175','EmptyStack'),('unclean_final','5151','CleanStack'),
        ('stack_244','00'*244+'6d'*122+'51',None),('stack_245','00'*245,'StackSizeExceeded'),
        ('combined_245','516b'+'00'*244,'StackSizeExceeded'),
        ('pick_negative','4f79','InvalidState'),('input_oob','51ba','InvalidInputIndex'),
        ('output_oob','51c2','InvalidOutputIndex'),('sign_bit','028000ce02800087',None),
        ('negative_zero','0180009c',None),('padded_zero','020000009c',None),
        ('nine_byte_number','09'+'00'*9+'009c','NumberTooBig'),
        ('num2bin_too_wide','5159cd','NotMinimalData'),('num2bin_short','02ff0051cd','Serialization')]:
        script = bytes.fromhex(code)
        tx = draft(script,1,False)
        tx['inputs'][0]['signatureScript'] = push(script).hex()
        vm(name,tx,reason,kind='P2SH micro')


def cross(rows):
    payload = []
    for name, pk, sig, msg, good, tx, _ in rows:
        valid, _counts = verify_counted(pk,sig,msg)
        ossl = verify(pk,sig,msg)
        record(name+'_reference', valid==ossl==good, python=valid, openssl=ossl)
        payload.append(dict(pk=pk.hex(),sig=sig.hex(),msg=msg.hex(),tx=tx))
    result = subprocess.run(['node',HERE/'cross.mjs'],input=json.dumps(payload).encode(),capture_output=True)
    if result.returncode:
        raise RuntimeError('JS comparison failed, check locked local npm dependencies and wallet checks')
    for row, js in zip(rows, json.loads(result.stdout), strict=True):
        name, pk, sig, msg, good, tx, rust = row
        ok = js['noble']==js['reconstruct']==good
        if tx:
            spk = p2sh_spk(contract(pk))
            ok &= (js['template'] and js['address']==query_address(NET,spk) and js['spk']==spk.hex()
                   and js['digest']==msg.hex() and js['txId']==rust['txId']
                   and all(js[k]==rust['mass'][k] for k in ['compute','storage','transient'])
                   and js['rejected']==['computeBudget','storageMass','pushEncoding','sameLengthHeader'])
        record(name+'_js',ok,noble=js['noble'],reconstruct=js['reconstruct'],walletReject=js.get('rejected'))


def vectors():
    folder = HERE.parent / 'slh-wallet/wallet/fixtures/testnet-10-under1'
    pk, sig, msg = [(folder/(name+'.bin')).read_bytes() for name in ['pk','signature','digest']]
    record('pinned_vector', [sha256(x).hexdigest() for x in (pk,sig,msg)] == [
        'd3c74b779de4f0851f8a7bb4381892ab24503fa9ea420f554aaf415f93626173',
        '0b9341dfc27539ddfc31349dc2cfb6f99c2353402aa5db26766efde339de7103',
        '7d41b270ec00d9610fdae1865a9c01c656fa07afcebc39e5d8d7deb484266ddc'])
    rows = []
    for name, key, s, m in [('known',pk,sig,msg), ('wrong_msg',pk,sig,flip(msg,0)),
                            ('wrong_pk',flip(pk,0),sig,msg)] + [
                            (f'bit_{n}',pk,flip(sig,n),msg) for n in (0,16,32,2928,7855)]:
        good = name=='known'
        script = scriptgen.verifier(key)
        tx = draft(script,0,False)
        tx['inputs'][0]['signatureScript'] = (push(s)+push(m)+push(script)).hex()
        vm(name,tx,None if good else 'EvalFalse',kind='historical vector fragment')
        rows.append((name,key,s,m,good,None,None))
    return rows


def noble_export():
    p = subprocess.run(['node', HERE/'cross.mjs', '--synthetic'], capture_output=True)
    if p.returncode:
        raise RuntimeError('synthetic noble export failed')
    data = json.loads(p.stdout)
    tx, pk = data['signed'], bytes.fromhex(data['pk'])
    raw = bytes.fromhex(tx['inputs'][0]['signatureScript'])
    sig = raw[3:7859]
    msg = binding.digest(NET,tx)
    result = vm('noble_export',tx)
    record('noble_to_python',raw==push(sig)+push(contract(pk)) and data['digest']==msg.hex()
           and data['txId']==result['txId'] and tx['inputs'][0]['spk']==p2sh_spk(contract(pk)).hex())
    return ('noble_export',pk,sig,msg,True,tx,result)


def main():
    rows = vectors()
    keys = [keypair(),keypair()]
    for n, (k, two, index, seq, total) in enumerate([
            (0,True,127,2**64-1,90_000_000), (0,False,0,0,80_000_000),
            (1,True,128,2**63,100_000_000), (1,False,0xffffffff,2**63-1,2_900_000_000_000_000_000),
            (0,False,0x7fffffff,127,21_832_160), (1,True,0x80000000,128,95_000_000)]):
        sk, pk = keys[k]
        tx, sig, msg = signed(sk,pk,n,two,index=index,sequence=seq,total=total)
        name = f'key{k}_index{index}_sequence{seq}_amount{total}'
        result = vm(name,tx)
        rows.append((name,pk,sig,msg,True,tx,result))
        if n == 0:
            two_tx, two_sig, two_result = tx, sig, result
        if n == 1:
            mutations(two_tx,tx,two_sig,sig,pk,keys[1][1],two_result)
    for fee, threshold in [(20_000_000,21_832_160),(17_964_600,19_780_953)]:
        for amount in range(threshold-1,threshold+2):
            sk, pk = keys[0]
            r = contract(pk)
            tx = draft(r,7,False)
            tx['inputs'][0]['amount'] = str(amount)
            tx['outputs'][0]['amount'] = str(amount-fee)
            attach(tx,r,sign(sk,binding.digest(NET,tx)))
            got = vm(f'storage_limit_{amount}',tx,mass_error='withinBlockLimits' if amount<threshold else None)
            record(f'exact_storage_{amount}',got['mass']['storage']==10**12//(amount-fee)-10**12//amount)
    tx, _, _ = signed(*keys[0],8,True,total=10**12,output='0000'+'51'*10000)
    vm('max_output_script',tx)
    micro()
    rows.append(noble_export())
    cross(rows)
    print(json.dumps(dict(passed=passed,failures=failed,status='FAIL' if failed else 'PASS')))
    return int(bool(failed))


if __name__ == '__main__':
    raise SystemExit(main())
