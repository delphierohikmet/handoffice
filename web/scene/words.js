/** The drawing code is also used outside the app, so it speaks English until someone hands it a translator. */
const fill = (text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all)
let words = { t: fill, tn: (one, many, n) => fill(n === 1 ? one : many, { n: n.toLocaleString('en') }), locale: () => 'en' }

/** @param {{t(text: string, vars?: object): string, tn(one: string, many: string, n: number): string, locale(): string}} w */
export const setWords = (w) => (words = w)
export const t = (text, vars) => words.t(text, vars)
export const tn = (one, many, n) => words.tn(one, many, n)
export const locale = () => words.locale()
