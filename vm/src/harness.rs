use anyhow::{Context, Result, ensure};
use kaspa_consensus_core::{
    config::params::TESTNET_PARAMS,
    hashing::sighash::SigHashReusedValuesUnsync,
    mass::{ComputeBudget, Gram, Mass, MassCalculator, transaction_estimated_serialized_size},
    tx::{
        CovenantBinding, PopulatedTransaction, ScriptPublicKey, Transaction, TransactionId,
        TransactionInput, TransactionOutpoint, TransactionOutput, UtxoEntry,
    },
};
use kaspa_txscript::{
    EngineCtx, EngineFlags, TxScriptEngine, caches::Cache, covenants::CovenantsContext,
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fixture {
    version: u16,
    lock_time: String,
    subnetwork_id: String,
    gas: String,
    payload: String,
    pub storage_mass: Option<String>,
    inputs: Vec<Input>,
    outputs: Vec<Output>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    transaction_id: String,
    index: u32,
    sequence: String,
    amount: String,
    spk: String,
    signature_script: String,
    compute_budget: Option<u16>,
    sig_op_count: Option<u8>,
    #[serde(default)]
    block_daa_score: Option<String>,
    #[serde(default)]
    is_coinbase: bool,
    #[serde(default)]
    covenant_id: Option<TransactionId>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Output {
    amount: String,
    spk: String,
    covenant: Option<CovenantBinding>,
}

fn decimal(value: &str) -> Result<u64> {
    ensure!(
        value == "0" || (!value.starts_with('0') && value.bytes().all(|b| b.is_ascii_digit())),
        "expected unsigned decimal string"
    );
    Ok(value.parse()?)
}
fn spk(encoded: &str) -> Result<ScriptPublicKey> {
    let bytes = hex::decode(encoded)?;
    ensure!(bytes.len() >= 2, "SPK needs two version bytes");
    let (version, script) = bytes.split_at(2);
    Ok(ScriptPublicKey::from_vec(
        u16::from_be_bytes(version.try_into()?),
        script.to_vec(),
    ))
}
impl Fixture {
    pub fn populate(self) -> Result<(Transaction, Vec<UtxoEntry>)> {
        ensure!(
            !self.inputs.is_empty()
                && self.inputs.len() <= TESTNET_PARAMS.max_tx_inputs
                && self.outputs.len() <= TESTNET_PARAMS.max_tx_outputs,
            "out of range input or output count"
        );
        let mut entries = Vec::new();
        let mut inputs = Vec::new();
        let mut total_in = 0u64;
        for input in self.inputs {
            let amount = decimal(&input.amount)?;
            total_in = total_in
                .checked_add(amount)
                .context("input sum exceeds u64")?;
            let script_public_key = spk(&input.spk)?;
            ensure!(
                script_public_key.version() == 0
                    && script_public_key.script().len() <= TESTNET_PARAMS.max_script_public_key_len,
                "unsupported UTXO script version or size"
            );
            ensure!(amount > 0, "input amount must be positive");
            entries.push(UtxoEntry {
                amount,
                script_public_key,
                block_daa_score: decimal(input.block_daa_score.as_deref().unwrap_or("0"))?,
                is_coinbase: input.is_coinbase,
                covenant_id: input.covenant_id,
            });
            let outpoint = TransactionOutpoint::new(input.transaction_id.parse()?, input.index);
            let witness = hex::decode(input.signature_script)?;
            ensure!(
                witness.len() <= TESTNET_PARAMS.max_signature_script_len,
                "oversized witness"
            );
            let sequence = decimal(&input.sequence)?;
            inputs.push(
                match (self.version, input.sig_op_count, input.compute_budget) {
                    (0, Some(count), None) => {
                        TransactionInput::new(outpoint, witness, sequence, count)
                    }
                    (1.., None, Some(budget)) => TransactionInput::new_with_compute_budget(
                        outpoint, witness, sequence, budget,
                    ),
                    _ => anyhow::bail!("incompatible input commitment"),
                },
            );
        }
        let outputs = self
            .outputs
            .into_iter()
            .map(|output| -> Result<_> {
                let amount = decimal(&output.amount)?;
                ensure!(amount > 0, "output amount must be positive");
                let output_spk = spk(&output.spk)?;
                ensure!(
                    output_spk.script().len() <= TESTNET_PARAMS.max_script_public_key_len,
                    "oversized output script"
                );
                Ok(TransactionOutput::with_covenant(
                    amount,
                    output_spk,
                    output.covenant,
                ))
            })
            .collect::<Result<_>>()?;
        let tx = Transaction::new(
            self.version,
            inputs,
            outputs,
            decimal(&self.lock_time)?,
            self.subnetwork_id.parse()?,
            decimal(&self.gas)?,
            hex::decode(self.payload)?,
        );
        ensure!(!tx.is_coinbase(), "expected a spending transaction");
        Ok((tx, entries))
    }
}

pub fn measure(tx: &Transaction, entries: Vec<UtxoEntry>, storage: Option<u64>) -> Result<Value> {
    let params = &TESTNET_PARAMS;
    let populated = PopulatedTransaction::new(tx, entries);
    let covenants = match CovenantsContext::from_tx(&populated) {
        Ok(c) => c,
        Err(e) => {
            return Ok(
                json!({"ok": false,"stage":"covenants", "error": format!("{e:?}"), "inputs":[]}),
            );
        }
    };
    let calc = MassCalculator::new_with_consensus_params(params);
    let contextual = calc.calc_contextual_masses(&populated);
    let calculated = contextual.map(|c| c.storage_mass);
    tx.set_storage_mass(storage.or(calculated).context("mass overflow")?);
    let cache = Cache::new(128);
    let reused = SigHashReusedValuesUnsync::new();
    let ctx = EngineCtx::new(&cache)
        .with_reused(&reused)
        .with_covenants_ctx(&covenants);
    let flags = EngineFlags {
        sigop_script_units: Gram(params.mass_per_sig_op).into(),
    };
    let mut results = Vec::new();
    for (idx, (input, entry)) in tx.inputs.iter().zip(&populated.entries).enumerate() {
        let committed = input.compute_commit.allowed_script_units();
        let mut vm = TxScriptEngine::from_transaction_input_with_script_units_limit(
            &populated, input, idx, entry, ctx, flags, committed,
        );
        let started = std::time::Instant::now();
        let outcome = vm.execute();
        let elapsed_ns = started.elapsed().as_nanos() as u64;
        let used = vm.used_script_units();
        results.push(json!({"index":idx, "ok":outcome.is_ok(), "error":outcome.as_ref().err().map(|e|format!("{e:?}")),
            "usedUnits":used.0, "elapsedNs":elapsed_ns, "usedSigOps":vm.used_sig_ops(), "committedUnits":committed.0,
            "coveringBudget":outcome.ok().and_then(|_| ComputeBudget::checked_covering_script_units(used)).map(|b|b.0),
            "signatureScriptBytes":input.signature_script.len(), "withinSignatureScriptLimit":input.signature_script.len() <= params.max_signature_script_len}));
    }
    let nc = calc.calc_non_contextual_masses(tx);
    let limits = params.block_mass_limits;
    let normalized = contextual.map(|c| Mass::new(nc, c).normalized_max(&limits.cofactors()));
    let vm_ok = results.iter().all(|r| r["ok"] == true);
    let mass_ok = calculated == Some(tx.storage_mass())
        && normalized.is_some_and(|v| v <= limits.reference());
    Ok(
        json!({"mode":"check", "stage":"vm", "network":"testnet-10", "sigopUnits":flags.sigop_script_units.0,
        "txId":tx.id().to_string(), "vmOk":vm_ok, "ok":vm_ok && mass_ok, "inputs":results,
        "mass":{"committedStorage":tx.storage_mass(), "storageMatches":calculated == Some(tx.storage_mass()),"estimatedBytes":transaction_estimated_serialized_size(tx), "compute":nc.compute_mass, "transient":nc.transient_mass, "storage":calculated, "normalized":normalized,"withinBlockLimits":normalized.is_some_and(|v|v<=limits.reference())}}),
    )
}
