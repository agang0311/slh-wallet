// Only the Hot document imports this module. A page is a presentation cache,
// never the conflict index or a grant to replay a transaction.
import {Journal,signedOutpoint} from './journal.js';
import {check} from '../../base/src/bytes.js';

export const states={
  unknown:'Submission outcome unknown', submitted:'Node returned the expected ID · Acceptance unverified',
  rejected:'Node explicitly rejected this attempt', pending:'Pending in the node’s mempool or orphan pool',
  accepted:'Selected-chain acceptance observed · Full record', unconfirmed:'No pool entry or verified acceptance',
  unavailable:'Status uncertain · Check again'
};
export function journalView({$,text,show,notice,fields,download,click,fileAction,operation,changed,raw}) {
  const journal=new Journal();
  let page=[],after=null,volume=null,generation=0;
  const selected=()=>page.find(r=>r.txid===$('journalRows').value);
  const label=row=>row.imported && !row.checked ? `Imported · Unverified claim (${row.status})` : states[row.status];
  function info() {
    const row=selected();
    if (!row) { $('journalInfo').replaceChildren(); return; }
    const source=row.imported ? 'Imported backup or mode handoff · original attempt unverified' : 'Local attempt';
    const outcome=row.imported ? `Unverified claim (${row.outcome})` : states[row.outcome];
    const pairs=[['Source',source],['Transaction ID',row.txid],['Outpoint',row.outpoint],['Last attempt',`${row.attemptedAt} · ${outcome}`],
      ['Recorded observation · Check again',`${row.updatedAt} · ${label(row)}`],['History',row.archived?'Archived · Conflict protection active':'Active']];
    if (row.accepting) pairs.push([row.imported && !row.checked ? 'Imported block · Unverified' : row.status==='accepted' ? 'Observed accepting block' : 'Earlier acceptance unverified · Possible reorganization or incomplete data',row.accepting]);
    fields('journalInfo',pairs);
  }
  $('journalRows').onchange=info;
  async function warning() {
    const data=raw(); show('priorAttempt',false);
    if (!data) return;
    const row=await journal.byPoint(signedOutpoint(data));
    if (data!==raw() || !row) return;
    text('priorAttempt',`Already attempted for this input · ${row.txid}. Check this ID before proceeding. Only an exact replay can be considered.`);
    show('priorAttempt',true);
  }
  async function render(id=$('journalRows').value,cursor=null) {
    const seq=++generation;
    const {records,next,total}=await journal.page(cursor,50);
    if (seq!==generation) return;
    page=records; after=next;
    if (id && !records.some(r=>r.txid===id)) {
      const pinned=await journal.byId(id);
      if (seq!==generation) return;
      if (pinned) page=[pinned,...records];
    }
    const select=$('journalRows'); select.replaceChildren();
    for (const r of page) select.add(new Option(`${r.archived?'Archive':'Active'} · ${r.txid.slice(0,12)}…${r.txid.slice(-8)} · ${label(r)}`,r.txid));
    if (page.some(r=>r.txid===id)) select.value=id;
    text('journalCount',`${total} recorded inputs · ${records.length} on this page${page.length>records.length?' plus selected transaction':''}. Local and imported history. Recheck every status.`);
    show('journalNext',!!next); show('journalDetails',!!page.length); info(); await warning();
  }
  function restartBackup() { volume=null; show('exportNext',false); text('backupProgress',''); }
  function save(file) {
    download(`slh-tn10-journal-${file.batch}-${file.part}.json`,file);
  }
  async function exportPart(cursor) {
    const {file,next}=await journal.volume(cursor).catch(error=>{
      if (error.message==='JOURNAL_CHANGED') { restartBackup(); text('backupProgress','Incomplete batch. Restart the export.'); }
      throw error;
    });
    save(file); volume=next; show('exportNext',!!next);
    text('backupProgress',`Volume ${file.part} of ${file.parts} · ${file.count} records. ${next?'More volumes remain.':'End of batch.'} Verify your downloads. Repeat the export if another tab made changes.`);
  }
  click('journalFirst',()=>render()); click('journalNext',()=>render('',after));
  click('exportJournal',()=>exportPart(null)); click('exportNext',()=>exportPart(volume));
  fileAction('importJournal',data=>operation('Checking journal volume…',async()=>{
    restartBackup(); await journal.merge(data); changed(); await render();
    notice(`Volume ${data.part} of ${data.parts} merged. Check all other volumes and current status before acting.`);
  }));
  async function open(file) {
    await journal.open(__SOLO__);
    const why=journal.openError==='JOURNAL_QUOTA'?'Storage quota exhausted. ':journal.openError?'Storage probe failed. ':'';
    text('storageMode',journal.persistent ? 'Persistent journal · IndexedDB on this origin. Storage can be cleared or evicted. Back up regularly.' :
      `${why}Session only · A crash, reload or closing this tab loses the journal. Import previous backups before paying.`);
    $('storageMode').className=journal.persistent?'fine':'caution';
    if (file!=null) { check(!__SOLO__,'JOURNAL'); await journal.merge(file); }
    await render();
  }
  return {journal,open,render,warning,selected,save,restartBackup};
}
