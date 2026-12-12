// Public data copied from Kaswin's explicitly selected networks; no implicit default or activation claim.
// Endpoints are historical observations (2026-10-12/16), NOT probed by this extraction.
const freeze = net => Object.freeze({...net, nodes: Object.freeze(net.nodes)});
export const TN10 = freeze({
  key: 'tn10', networkId: 'testnet-10', addressPrefix: 'kaspatest',
  genesis: 'f896a3034873be1739fc4359236899fd3d65d2bc94f9780df0d0da3eb1cc4370',
  rest: 'https://api-tn10.kaspa.org', explorer: 'https://tn10.kaspa.stream', observedAt: '2026-10-12',
  nodes: ['wss://vector-10.kaspa.green/kaspa/testnet-10/wrpc/json',
    'wss://muon-10.kaspa.blue/kaspa/testnet-10/wrpc/json', 'wss://tn10.kaspay.top/wrpc/json',
    'wss://quark-10.kaspa.red/kaspa/testnet-10/wrpc/json', 'wss://electron-10.kaspa.stream/kaspa/testnet-10/wrpc/json'],
});
export const MAINNET = freeze({
  key: 'mainnet', networkId: 'mainnet', addressPrefix: 'kaspa',
  genesis: '58c2d4199e21f910d1571d114969cecef48f09f934d42ccb6a281a15868f2999',
  rest: 'https://api.kaspa.org', explorer: 'https://kaspa.stream', observedAt: '2026-10-16',
  nodes: ['wss://kate.kaspa.red/kaspa/mainnet/wrpc/json', 'wss://isla.kaspa.red/kaspa/mainnet/wrpc/json',
    'wss://tess.kaspa.red/kaspa/mainnet/wrpc/json', 'wss://ivy.kaspa.green/kaspa/mainnet/wrpc/json',
    'wss://dina.kaspa.green/kaspa/mainnet/wrpc/json', 'wss://eva.kaspa.green/kaspa/mainnet/wrpc/json',
    'wss://lena.kaspa.blue/kaspa/mainnet/wrpc/json', 'wss://vivi.kaspa.blue/kaspa/mainnet/wrpc/json'],
});
export function networkConfig(key) {
  if (key === 'tn10') return TN10;
  if (key === 'mainnet') return MAINNET;
  throw new Error('NETWORK_REQUIRED');
}
export function explorerLinks(net) {
  if (!net?.explorer) throw new Error('NETWORK_REQUIRED');
  const root = net.explorer.replace(/\/$/, '');
  return {transaction: id => `${root}/transactions/${encodeURIComponent(id)}`,
    address: address => `${root}/addresses/${encodeURIComponent(address)}`,
    block: hash => `${root}/blocks/${encodeURIComponent(hash)}`};
}
