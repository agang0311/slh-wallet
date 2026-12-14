import {words} from 'wallet:words';
import {mnemonic} from '../mnemonic.js';
import {$,text,note} from './ui.js';

// The 24 editable cells are the only copy kept between edits. No saved draft.
const dictionary=new Set(words);
const fields=[];
function mask(hidden) {
  for (const input of fields) input.type=hidden?'password':'text';
  text('maskWords',hidden?'显示单词':'隐藏单词');
  $('maskWords').setAttribute('aria-pressed',String(hidden));
}
function mark(input) {
  const bad=input.value!=='' && !dictionary.has(input.value);
  input.setAttribute('aria-invalid',String(bad));
  return bad;
}
function update() {
  const count=fields.filter(f=>f.value!=='').length;
  text('wordCount',`已填 ${count} / 24`);
  const invalid=fields.flatMap((f,i)=>mark(f)?[i+1]:[]);
  text('wordError',invalid.length?`第 ${invalid.join('、')} 个单词不在英文词表中，请核对。`:'');
}
function focus(index) {
  if (index<fields.length) fields[index].focus();
  else fields.at(-1).blur();
}
function distribute(index,value) {
  const parts=value.normalize('NFKD').trim().toLowerCase().split(/\s+/u);
  if (parts.length>fields.length-index || parts.some(w=>w.length>32)) {
    note('内容超出剩余输入框，请从第 1 格开始填写完整的 24 个单词。'); return;
  }
  // Do not replace previously entered neighbouring words by accident.
  if (fields.slice(index+1,index+parts.length).some(f=>f.value)) {
    note('后面的格子已有内容，请先清空要替换的单词。'); return;
  }
  parts.forEach((part,i)=>{fields[index+i].value=part;});
  update();
  if (parts.length>1 || /\s$/u.test(value)) focus(index+parts.length);
}
export function initWords() {
  for (let i=0;i<24;i++) {
    const label=document.createElement('label'), input=document.createElement('input');
    label.append(String(i+1),input); $('phrase').append(label);
    input.className='secret'; input.autocomplete='off'; input.spellcheck=false;
    input.setAttribute('aria-label',`第 ${i+1} 个助记词`);
    input.setAttribute('autocorrect','off'); input.setAttribute('autocapitalize','none');
    input.enterKeyHint=i===23?'done':'next'; input.lang='en'; input.maxLength=512;
    fields.push(input);
    input.onpaste=e=>{
      const data=e.clipboardData?.getData('text/plain');
      if (data && /\s/u.test(data)) { e.preventDefault(); distribute(i,data); }
    };
    input.onkeydown=e=>{
      if (!e.isComposing && ['Enter',' '].includes(e.key)) { e.preventDefault(); focus(i+1); }
    };
    input.oninput=e=>{ if (!e.isComposing) distribute(i,input.value); };
    input.oncompositionend=()=>distribute(i,input.value);
  }
  $('maskWords').onclick=()=>mask(fields[0].type==='text');
  resetWords();
}
export function resetWords() {
  for (const field of fields) field.value='';
  mask(false); update();
}
export function phraseBytes() {
  const bad=fields.findIndex(f=>!dictionary.has(f.value));
  if (bad>=0) {
    const error=new Error('WORDS'); error.position=bad+1; throw error;
  }
  return mnemonic(fields.map(f=>f.value).join(' '));
}
