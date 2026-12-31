export const COINS = {
  BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'XRP', BNB: 'BNB',
  DOGE: 'Dogecoin', ADA: 'Cardano', AVAX: 'Avalanche', LINK: 'Chainlink',
  BCH: 'Bitcoin Cash', LTC: 'Litecoin', DOT: 'Polkadot', TRX: 'TRON',
  XLM: 'Stellar', SUI: 'Sui', HBAR: 'Hedera', UNI: 'Uniswap',
  ATOM: 'Cosmos', NEAR: 'NEAR Protocol', AAVE: 'Aave', ETC: 'Ethereum Classic',
  FIL: 'Filecoin', ARB: 'Arbitrum', OP: 'Optimism', SHIB: 'Shiba Inu',
  PEPE: 'Pepe', ICP: 'Internet Computer', INJ: 'Injective',
  RENDER: 'Render', WLD: 'Worldcoin', POL: 'Polygon'
} as const

export type Coin = keyof typeof COINS
export const STARTERS: Coin[] = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE']
export const MAX_WATCH = 12
export const MAX_ALERTS = 8

/** 使用自有属性检查交易对，保证 worker 仅向固定域名发送支持的币种代码。 */
export function isCoin(value: unknown): value is Coin {
  return typeof value === 'string' && Object.hasOwn(COINS, value)
}
