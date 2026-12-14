import {android,nativeCall} from './device.js';
import {passwordMin,prefix,unit} from '../domain.js';
import {label,t} from './i18n.js';
export const $=id=>document.getElementById(id);
export const text=(id,value)=>{ $(id).textContent=value; };
export const show=(id,yes)=>{ $(id).hidden=!yes; };
export function note(message='') { text('notice',message); show('notice',!!message); }
export function clearSecrets() {
  for (const el of document.querySelectorAll('input.secret')) el.value='';
  $('words').replaceChildren(); $('extra').open=false;
}
export function page(id) {
  clearSecrets(); note();
  for (const el of document.querySelectorAll('#content > section')) el.hidden=el.id!==id;
  const configurable=['walletList','start','login','home'].includes(id);
  show('nodeSettings',configurable); $('nodeSettings').open=false;
  $('language').disabled=$('switchNetwork').disabled=!configurable;
  window.scrollTo(0,0);
}
export function save(name,body) {
  if (android) return nativeCall('export',{name,body}).then(()=>note(t('File saved.','文件已保存。')));
  const url=URL.createObjectURL(new Blob([body,'\n'],{type:'application/json'}));
  const link=document.createElement('a'); link.href=url; link.download=name;
  link.click(); setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export async function openJSON(input,limit) {
  const [f]=input.files; input.value='';
  if (!f?.size || f.size>limit) throw new Error('FILE');
  return new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
}
const errors={
  CONTEXT:t('Open the wallet directly at its HTTPS address. File previews and embedded pages are not supported.','请通过独立 HTTPS 网址打开钱包。文件预览和嵌入页面不受支持。'),
  STORAGE:t('Unable to save or read data on this device. Check browser storage permissions and available space.','无法保存或读取本机数据。请检查浏览器存储权限与剩余空间。'),
  DUPLICATE_WALLET:t('This wallet is already on this device. Its password and settings are unchanged. Go back to the wallet list and select it.','本机已有这个钱包，原有密码和设置保持不变。请返回列表选择它。'),
  NAME:t('Use 1 to 24 characters for the wallet name.','请使用 1 至 24 个字符作为钱包名称。'),
  CHANGED:t('The wallet on this device has changed. Reopen the app.','本机钱包已更改，请重新打开应用。'),
  WORDS:t('Enter 24 valid English words.','请输入 24 个正确的英文单词。'),
  CHECKSUM:t('Check the order and spelling of your recovery words.','请检查助记词顺序和拼写。'),
  BACKUP:t('The recovery phrase does not match the backup you just made. Check it again.','与刚才的备份不一致，请重新核对。'),
  PASS:t('The additional passphrases do not match.','两次输入的附加口令不一致。'),
  PUBLIC:t('Public example wallets cannot be used.','不能使用公开示例钱包。'),
  PASSWORD:t(`The wallet password must be at least ${passwordMin} characters and no more than 1,024 bytes. It cannot consist entirely of spaces.`,`钱包密码至少 ${passwordMin} 个字符，最多 1,024 字节，不能全为空格。`),
  CONFIRM:t('The wallet passwords do not match.','两次输入的钱包密码不一致。'),
  VAULT_NETWORK:t(`The wallet file does not match the current network (${label}). Switch networks first.`,`钱包文件与当前 ${label} 不匹配，请先切换网络。`),
  CUSTOM_NODE:t('Enter a complete wss:// JSON wRPC URL without a username, password, query parameters, or fragment.','请填写完整的 wss:// JSON wRPC 地址，不含账号、密码、查询参数或片段。'),
  NODE_NETWORK_MISMATCH:t(`Operation stopped. The node is not on ${label}.`,`节点不属于 ${label}，已停止。`),
  NODE_DAG_NETWORK_MISMATCH:t(`Operation stopped. The node’s DAG network does not match ${label}.`,`节点的 DAG 网络与 ${label} 不符，已停止。`),
  DECRYPT:t('The password is incorrect or the wallet file could not be decrypted. Try again with the original wallet password.','密码不正确或钱包文件无法解密。请使用原钱包密码重试。'),
  CAMERA:t('Camera unavailable. Allow camera access in Settings or choose “From photo”.','无法打开相机。请在设置中允许使用相机，或点「从相册选取」。'),
  PHOTO:t('Could not open that photo. Try a smaller JPEG or PNG screenshot.','无法打开图片，请选择较小的 JPEG 或 PNG 截图。'),
  QR_MISSING:t('No QR code found. Center one clear code in the frame or choose a cropped photo.','没找到二维码。请对准一个清晰的二维码，或选择裁剪后的图片。'),
  QR_MULTIPLE:t('More than one QR code found. Show only the recipient’s code.','识别到多个二维码，请只保留收款码。'),
  QR_NETWORK:t(`This code is for a different network. Scan a ${label} address starting with ${prefix}:`, `二维码网络不符，请扫描 ${prefix}: 开头的 ${label} 地址。`),
  QR_INVALID:t('Scan a valid Kaspa receiving address. Links and payment instructions are not supported.','请扫描有效的 Kaspa 收款地址。不支持网页链接或其他付款指令。'),
  QR_SELF:t('This is your own receiving address. Scan the recipient’s code.','这是当前钱包自己的地址，请扫描对方的收款码。'),
  FILE:t('Select a valid wallet JSON file.','请选择有效的钱包 JSON 文件。'),
  WORKER:t('Unable to start the isolated signer. Use an up-to-date browser.','无法启动隔离签名器，请使用新版浏览器。'),
  CRYPTO:t('A local cryptographic operation failed. Check the available memory on your device.','本地加密操作失败，请检查设备可用内存。'),
  MISMATCH:t('Operation stopped. The wallet or transaction does not match what you reviewed.','钱包或交易与审核内容不一致，操作已停止。'),
  LOCKED:t('Verify your identity again after locking or canceling.','锁定或取消后需要重新验证。'),
  NETWORK:t('Unable to connect to the node. Check your connection or try another node.','无法连接节点，请检查网络或换个节点。'),
  NODE_UNSYNCED:t('The node has not finished syncing. Try another node.','节点尚未同步，请更换节点。'),
  NODE_UTXO_INDEX_REQUIRED:t('This node lacks a UTXO index. Try another node.','该节点缺少 UTXO 索引，请更换节点。'),
  LIMIT:t('The address query limit was exceeded. The full balance cannot be displayed. Use the standalone Hot app to verify a specific output.','地址查询超限，无法显示完整余额。可用独立 Hot 核验指定输出。'),
  NO_MATCH:t('No single UTXO matches. Adjust the amount and fee, or select one input manually and tap “Max”.','没有匹配的单个 UTXO。请调整金额和手续费，或手动选一个输入再点「全部」。'),
  COIN:t('Select one available input.','请选择可用的单个输入。'),
  SPENT:t('This input is unavailable and may already be spent. Check the transaction status first.','输入不可用，可能已经花费。请先核对交易状态。'),
  UTXO:t('The node returned incomplete or inconsistent input details.','节点返回的输入信息不完整或不一致。'),
  RECIPIENT:t(`Enter a different valid recipient address starting with ${prefix}:`,`请填写其他有效的 ${prefix}: 收款地址。`),
  AMOUNT:t('Enter a positive number with up to 8 decimal places.','请输入正数，最多 8 位小数。'),
  CHANGE:t('The input cannot cover the amount and fee.','输入不足以支付金额与手续费。'),
  DUST:t('The change is too small. Reduce the payment amount or select “Max” to spend the entire input.','找零太小，请减少付款金额或主动选择全部。'),
  FLOOR:t('The fee is below the estimated minimum relay fee.','手续费低于预计转发下限。'),
  FEE:t('The calculated fee looks incorrect. Review it again.','手续费计算异常，请重新核对。'),
  CAP:t(`The estimated fee exceeds the limit of 0.25 ${unit}. Try again later.`,`预计手续费超过 0.25 ${unit} 上限，请稍后再试。`),
  MASS_LIMIT:t('The transaction exceeds the mass limit. Adjust the amount or select a different input.','交易质量超限，请调整金额或改选输入。'),
  FEE_RATE:t('The node reported an unusual fee rate. Switch nodes and review the fee again.','节点费率异常，请换节点后重新核对。'),
  FEE_CONVERGE:t('Unable to calculate a stable fee. Adjust the amount and review the fee again.','无法确定稳定的手续费，请调整金额后重新核对。'),
  SIGN:t('Signature verification failed. The transaction cannot be broadcast.','签名校验失败，无法广播。'),
  SIGNED:t('The signed file does not meet the V2 payment rules.','签名文件不符合 V2 支付规则。'),
  PENDING:t('The node has already seen this transaction. Check its status first.','节点已看到这笔交易，请先查状态。'),
  EXPIRED:t('The review has expired. Review the details again.','审核已过期，请重新核对。'),
  TXID:t('Enter a 64-digit hexadecimal transaction ID.','请输入 64 位十六进制交易 ID。'),
  JOURNAL_STORAGE:t('Operation stopped. Unable to read or save the broadcast history.','无法读取或保存广播记录，已停止操作。'),
  JOURNAL_QUOTA:t('Operation stopped. There is not enough storage space.','存储空间不足，已停止操作。'),
  CANCELLED:t('The operation was canceled or timed out. Try again or use your wallet password.','操作已取消或超时。你可以重试或改用钱包密码。'),
  BINDING:t('Quick unlock is unavailable. Unlock with your wallet password, then turn off quick unlock and set it up again.','快捷解锁配置无法使用。请用钱包密码解锁后关闭并重新绑定。'),
  NATIVE:t('Unable to connect to the native component. Reopen the app.','本机组件无法连接，请重新打开应用。'),
  BIOMETRIC_UNAVAILABLE:t('Strong biometric authentication is unavailable. Check your device’s fingerprint settings or use your wallet password.','强生物识别不可用，请检查设备指纹设置或使用钱包密码。'),
  BIOMETRIC_FAILED:t('Device verification did not finish. Use your wallet password. If needed, turn off quick unlock and set it up again.','本机验证未完成。请使用密码，必要时关闭并重新绑定。'),
  PRF:t('The passkey could not provide the data needed for decryption. Use your wallet password.','通行密钥无法提供解密材料。请使用钱包密码。'),
};
export function problem(error) {
  const code=String(error?.message || '');
  if (code==='WORDS' && error.position) return note(t(`Check word ${error.position}.`,`请检查第 ${error.position} 个单词。`));
  if (Object.hasOwn(errors,code)) return note(errors[code]);
  if (/^(PRF|PASSKEY|WEBAUTHN|CREDENTIAL)/.test(code) || ['NotAllowedError','NotSupportedError','AbortError','SecurityError'].includes(error?.name))
    return note(t('Device verification was canceled or this device does not support passkey decryption. You can still use your wallet password.','系统验证已取消或当前设备不支持通行密钥解密。可以继续使用钱包密码。'));
  if (/^(NODE|NETWORK|RPC|CHAIN|CONNECT|WEBSOCKET)/.test(code)) return note(errors.NETWORK);
  if (code.startsWith('ADDRESS')) return note(errors.RECIPIENT);
  note(t('The operation did not finish. Check your input and device permissions. If you already submitted a transaction, check its status first.','操作未完成，请检查输入和设备权限。如果之前提交过交易，请先查询状态。'));
}
