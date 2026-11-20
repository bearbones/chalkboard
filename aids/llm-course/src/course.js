// The course outline: parts, chapters in order, reference pages, and the
// cross-chapter indexes (glossary, pathologies, widgets) built from them.

import { chapter as autograd } from './chapters/autograd.js';
import { chapter as tokensEmbeddings } from './chapters/tokens-embeddings.js';
import { chapter as recurrenceToAttention } from './chapters/recurrence-to-attention.js';
import { chapter as mhaRope } from './chapters/mha-rope.js';
import { chapter as transformerBlock } from './chapters/transformer-block.js';
import { chapter as kvCacheRoofline } from './chapters/kv-cache-roofline.js';
import { chapter as flashAttention } from './chapters/flash-attention.js';
import { chapter as sampling } from './chapters/sampling.js';
import { chapter as postTraining } from './chapters/post-training.js';
import { chapter as evalsAgents } from './chapters/evals-agents.js';
import { chapter as people } from './reference/people.js';
import { chapter as symbols } from './reference/symbols.js';
import { chapter as pathologies } from './reference/pathologies.js';
import { chapter as glossary } from './reference/glossary.js';

export const PARTS = [
  {
    id: 'foundations',
    numeral: 'I',
    title: 'Part I · Circuits & calculus',
    name: 'From circuits and calculus to attention',
    blurb: 'Reverse-mode autograd on a computational graph, subword tokens and cross-entropy, and trading z⁻¹ feedback poles for content-addressed attention.',
    chapters: [autograd, tokensEmbeddings, recurrenceToAttention],
  },
  {
    id: 'transformer',
    numeral: 'II',
    title: 'Part II · Inside the block',
    name: 'Inside the Transformer block',
    blurb: 'Parallel subspace heads, causal masking, rotary phase embeddings, pre-norm residuals, SwiGLU, and decoupled weight decay with AdamW.',
    chapters: [mhaRope, transformerBlock],
  },
  {
    id: 'inference',
    numeral: 'III',
    title: 'Part III · Hardware reality',
    name: 'Inference, memory, and hardware reality',
    blurb: 'KV caching across the roofline wall, IO-aware tiled FlashAttention without softmax overflow, and turning logits back into text.',
    chapters: [kvCacheRoofline, flashAttention, sampling],
  },
  {
    id: 'alignment-evals',
    numeral: 'IV',
    title: 'Part IV · Alignment & evals',
    name: 'Post-training, verifiable rewards, and evaluation',
    blurb: 'Turning base predictors into reasoning agents via SFT, DPO, and GRPO, and measuring them honestly with pass@k, Cohen’s κ, and clean harnesses.',
    chapters: [postTraining, evalsAgents],
  },
];

export const REFERENCE = [people, symbols, pathologies, glossary];

export const CHAPTERS = PARTS.flatMap((p) => p.chapters);
CHAPTERS.forEach((c, k) => (c.n = k + 1));
const ALL = [...CHAPTERS, ...REFERENCE];
const BY_ID = Object.fromEntries(ALL.map((c) => [c.id, c]));
const PART_OF = Object.fromEntries(PARTS.flatMap((p) => p.chapters.map((c) => [c.id, p])));

let glossaryCache = null;
let pathologyCache = null;

export const course = {
  parts: PARTS,
  chapters: CHAPTERS,
  reference: REFERENCE,
  all: ALL,
  byId: (id) => BY_ID[id] || null,
  partOf: (id) => PART_OF[id] || null,
  neighbours(id) {
    const list = BY_ID[id] && PART_OF[id] ? CHAPTERS : REFERENCE;
    const k = list.findIndex((c) => c.id === id);
    return { prev: list[k - 1] || null, next: list[k + 1] || null };
  },
  widget(name) {
    for (const c of ALL) if (c.widgets?.[name]) return c.widgets[name];
    return null;
  },
  glossary() {
    if (glossaryCache) return glossaryCache;
    glossaryCache = {};
    for (const c of ALL) {
      for (const [key, g] of Object.entries(c.glossary || {})) {
        if (!glossaryCache[key]) glossaryCache[key] = { ...g, chapter: c.id, chapterTitle: c.short || c.title };
      }
    }
    return glossaryCache;
  },
  pathologies() {
    if (pathologyCache) return pathologyCache;
    pathologyCache = CHAPTERS.flatMap((c) => (c.pathologies || []).map((p) => ({ ...p, chapter: c.id, chapterTitle: c.short || c.title })));
    return pathologyCache;
  },
};
