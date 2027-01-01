// prices.js の型（メガネのアプリから使うため）
export type Offer = {
  shop: 'otachu' | 'fullahead' | 'yuyutei'; title: string; note: string; rarity: string; buy: number | null; sell: number | null
  stock: string; at: string; since: string; date: string; set: string; setId: string; url: string; past: [string, number | null, number | null][]
}
export type Card = { no: string; rarity: string; name: string; set: string; color: string; packs: string[]; offers: Offer[]; buy: number | null; sell: number | null }
export type Data = { at: string }
export const SHOPS: Record<string, string>
export const COLORS: string[]
export function unlock(data: Uint8Array, key: string): Promise<Data>
export function cards(...all: Data[]): Card[]
export function packs(all: Card[]): { label: string; packs: [string, string][] }[]
export type Choices = { label: string; list: [string, string][] }[]
export function numberChoices(all: Card[], pack?: string): Choices
export function keepNumber(no: string, choices: Choices): string
export function search(all: Card[], text: string, colors?: string[], sort?: 'buy' | 'high' | 'low' | 'no', pack?: string, no?: string): Card[]
export function moves(r: Offer, field: 'buy' | 'sell', days?: number): { from: string; changes: { day: string; from: number | null; to: number | null }[]; diff: number | null }
export function lastMove(r: Offer, field: 'buy' | 'sell'): { diff: number; day: string } | null
export const yen: (n: number) => string
export const stockText: (r: Offer) => string
export const when: (at: string) => string
