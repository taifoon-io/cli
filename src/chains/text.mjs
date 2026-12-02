// The words of the chain verbs: a reason or a line key of text.json with its facts filled in ({name} → the fact; a missing fact is —).
import { readFileSync } from 'node:fs';

export const TEXT = JSON.parse(readFileSync(new URL('./text.json', import.meta.url), 'utf8'));
const fill = (tpl, facts) => tpl.replace(/\{([a-z_]+)\}/g, (_, k) => { const v = facts?.[k]; return v === undefined || v === null || v === '' ? '—' : Array.isArray(v) ? v.join(', ') : String(v); });

/** a refusal's words: its reason's text with the refusal's own facts; an unknown reason reads as itself */
export const reasonText = (r) => { const key = r?.reason ?? r?.state; return TEXT.reasons[key] ? fill(TEXT.reasons[key], r) : String(key ?? r?.error ?? '—'); };
/** one output line */
export const line = (key, facts) => fill(TEXT.lines[key], facts);
