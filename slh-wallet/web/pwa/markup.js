import {android} from './device.js';
import {zh,label,t} from './i18n.js';

// Run once before the UI fills in wallet data and status messages.
export function localizeMarkup() {
  const language=document.getElementById('language');
  language.lang=zh?'en':'zh-CN';
  if (zh) {
    document.documentElement.lang='zh-CN';
    document.title=`SLH Wallet V2 · ${label}`;
    language.textContent='English';
    for (const el of document.querySelectorAll('[data-zh]')) {
      el.textContent=el.dataset.zh.replaceAll('{label}',label);
    }
    for (const el of document.querySelectorAll('[data-zh-aria]')) {
      el.setAttribute('aria-label',el.dataset.zhAria);
    }
    for (const el of document.querySelectorAll('[data-zh-placeholder]')) {
      el.placeholder=el.dataset.zhPlaceholder;
    }
  }
  if (android) {
    document.getElementById('installTip').textContent=t(
      'Your wallet is stored in this app. You can export an encrypted file from Manage wallet.',
      '钱包保存在此应用内，可在钱包管理中导出加密文件。'
    );
  }
}
