/**
 * JARVIS // Replicated Memory System (ported from ~/jarvis/showcase/tauri/sidecar/store.mjs & brain.mjs)
 *
 * Stores long-term facts, commitments/reminders, conversation sessions, and timestamped laptop backups
 * under ~/Jarvis/ESP32-Memory/ (compatible 1:1 with ~/Jarvis/Data/memory.json v1 schema).
 *
 * Safety & Durability:
 *   - Atomic JSON writes (temp file -> fsync -> rename) with 0600 permissions and automatic .bak copy
 *   - Corrupt files are quarantined as *.corrupt-<timestamp> and recovered from .bak
 *   - Secret/password/card-number redaction before storing extracted facts
 *   - Serialized per-file write chains & one-at-a-time memory extraction queue
 */

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const MEMORY_ROOT = process.env.JARVIS_MEMORY_DIR || path.join(os.homedir(), 'Jarvis', 'ESP32-Memory');
export const JARVIS_REPO_MEMORY = process.env.JARVIS_REPO_MEMORY || path.join(os.homedir(), 'Jarvis', 'Data', 'memory.json');

const MEMORY_FILE = path.join(MEMORY_ROOT, 'memory.json');
const SESSIONS_DIR = path.join(MEMORY_ROOT, 'sessions');
const BACKUPS_DIR = path.join(MEMORY_ROOT, 'backups');

const SESSION_FILE_RE = /^\d{8}-\d{6}-[a-z0-9]{6}\.json$/;
const KEEP_SESSIONS = 60;
const FACT_CAP = 150;
const COMMITMENT_CAP = 200;

// ---------- Atomic JSON Storage ----------

const writeChains = new Map();

export function writeJson(file, data, { backup = false } = {}) {
  const run = async () => {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
    const fh = await fs.open(tmp, 'w', 0o600);
    try {
      await fh.writeFile(JSON.stringify(data, null, 2));
      await fh.sync();
    } finally {
      await fh.close();
    }
    if (backup && existsSync(file)) {
      await fs.copyFile(file, `${file}.bak`).catch(() => {});
    }
    await fs.rename(tmp, file);
  };
  const next = (writeChains.get(file) ?? Promise.resolve()).then(run, run);
  writeChains.set(file, next.catch(() => {}));
  return next.catch((e) => console.error(`[memory] write ${path.basename(file)} failed:`, e.message));
}

export const flushWrites = () => Promise.all([...writeChains.values()]);

export function readJson(file, { backup = false } = {}) {
  const tryRead = (f) => JSON.parse(readFileSync(f, 'utf8'));
  try {
    return tryRead(file);
  } catch (e) {
    if (e.code === 'ENOENT') {
      if (backup && existsSync(`${file}.bak`)) {
        try { return tryRead(`${file}.bak`); } catch { return null; }
      }
      return null;
    }
    const aside = `${file}.corrupt-${Date.now()}`;
    try { renameSync(file, aside); } catch {}
    console.error(`[memory] ${path.basename(file)} unreadable; quarantined as ${path.basename(aside)}`);
    if (backup) {
      try { return tryRead(`${file}.bak`); } catch { return null; }
    }
    return null;
  }
}

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

// ---------- In-Memory State (Jarvis v1 Schema) ----------

let memory = null;
let memoryReadOnly = false;

function loadMemory() {
  if (memory) return memory;
  const m = readJson(MEMORY_FILE, { backup: true });
  if (typeof m?.version === 'number' && m.version > 1) {
    memoryReadOnly = true;
    console.error(`[memory] memory.json is version ${m.version}, newer than this app; read-only mode`);
  }
  memory = m?.version === 1 && Array.isArray(m.commitments)
    ? m
    : { version: 1, commitments: [], facts: [] };
  if (!Array.isArray(memory.facts)) memory.facts = [];
  return memory;
}

const saveMemory = () => (memoryReadOnly ? Promise.resolve() : writeJson(MEMORY_FILE, loadMemory(), { backup: true }));

function newId(prefix) {
  const m = loadMemory();
  const taken = new Set([...m.commitments, ...m.facts].map((x) => x.id));
  for (;;) {
    const id = `${prefix}${randomBytes(3).toString('hex')}`;
    if (!taken.has(id)) return id;
  }
}

// ---------- Facts (Long-Term Memory) ----------

const SECRETISH = /\b(?:\d[ -]?){12,19}\b|\b(?:password|passcode|passphrase|pin code|api key|secret key|access token|2fa code|one-time code)\b|AQ\.[A-Za-z0-9._-]{20,}|sk-[A-Za-z0-9]{16,}/i;

export const listFacts = () => loadMemory().facts.slice();

export async function addFact(text, { replaces = null } = {}) {
  const t = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 240);
  if (t.length < 3 || SECRETISH.test(t)) return null;
  const key = t.toLowerCase().replace(/[^a-z0-9 ]/g, '');
  const facts = loadMemory().facts;

  if (replaces) {
    const idx = facts.findIndex((f) => f.id === replaces);
    if (idx >= 0) {
      facts[idx] = { ...facts[idx], text: t, updatedAt: Date.now() };
      await saveMemory();
      return facts[idx];
    }
  }

  const same = facts.find((f) => f.text.toLowerCase().replace(/[^a-z0-9 ]/g, '') === key);
  if (same) {
    same.updatedAt = Date.now();
    await saveMemory();
    return same;
  }

  const f = { id: newId('f'), text: t, createdAt: Date.now() };
  facts.push(f);
  if (facts.length > FACT_CAP) facts.splice(0, facts.length - FACT_CAP);
  await saveMemory();
  return f;
}

export async function forgetFact(id) {
  const facts = loadMemory().facts;
  const i = facts.findIndex((f) => f.id === id);
  if (i < 0) return null;
  const [removed] = facts.splice(i, 1);
  await saveMemory();
  return removed;
}

const STOP = new Set(
  'the a an and or but to of in on at for with is are was were be it this that my me i you your his her its our their what how when where why can do does just like about from have has had will would should could not no yes so if then than'.split(' ')
);
const words = (t) => new Set(String(t).toLowerCase().match(/[a-z0-9]{3,}/g)?.filter((w) => !STOP.has(w)) ?? []);

export function pickFacts(context = '', limit = 30) {
  const facts = loadMemory().facts;
  if (facts.length <= limit) return facts.slice();
  const ctx = words(context);
  const byNew = facts.slice().sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt));
  const chosen = new Set(byNew.slice(0, 8).map((f) => f.id));
  const scored = facts
    .filter((f) => !chosen.has(f.id))
    .map((f) => {
      let hit = 0;
      for (const w of words(f.text)) if (ctx.has(w)) hit++;
      return { f, score: hit * 10 + ((f.usedAt ?? f.updatedAt ?? f.createdAt) / 1e12) };
    })
    .sort((a, b) => b.score - a.score);
  for (const { f } of scored) {
    if (chosen.size >= limit) break;
    chosen.add(f.id);
  }
  return facts.filter((f) => chosen.has(f.id));
}

export function touchFacts(ids) {
  const now = Date.now();
  const set = new Set(ids);
  for (const f of loadMemory().facts) {
    if (set.has(f.id)) f.usedAt = now;
  }
}

// ---------- Commitments & Reminders ----------

const UNIT = {
  s: 1e3, sec: 1e3, secs: 1e3, second: 1e3, seconds: 1e3,
  m: 6e4, min: 6e4, mins: 6e4, minute: 6e4, minutes: 6e4,
  h: 36e5, hr: 36e5, hrs: 36e5, hour: 36e5, hours: 36e5,
  d: 864e5, day: 864e5, days: 864e5,
};

export function parseDue(due, now = Date.now()) {
  if (due == null || due === '') return null;
  const s = String(due).trim().toLowerCase();
  const rel = /^(?:in\s+)?((?:\d+(?:\.\d+)?\s*[a-z]+\s*)+)$/.exec(s);
  if (rel && /^in\s/.test(s)) {
    let ms = 0;
    for (const [, n, u] of rel[1].matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/g)) {
      if (!UNIT[u]) return undefined;
      ms += parseFloat(n) * UNIT[u];
    }
    return ms > 0 ? now + ms : undefined;
  }
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T10:00`) : new Date(String(due).trim());
  return Number.isNaN(d.getTime()) ? undefined : d.getTime();
}

export const openCommitments = () => loadMemory().commitments.filter((c) => c.status === 'open');
export const listCommitments = () => loadMemory().commitments.slice();

export async function addCommitment(text, dueInput = null, kind = 'commitment', repeat = null) {
  const dueMs = typeof dueInput === 'number' ? dueInput : parseDue(dueInput);
  const c = {
    id: newId('c'),
    text: String(text || '').trim().slice(0, 200),
    due: dueMs ?? null,
    createdAt: Date.now(),
    status: 'open',
    remindedAt: null,
    kind: kind === 'reminder' ? 'reminder' : 'commitment',
    ...(repeat ? { repeat: String(repeat).trim() } : {}),
  };
  const m = loadMemory();
  m.commitments.push(c);
  if (m.commitments.length > COMMITMENT_CAP) {
    const done = m.commitments.filter((x) => x.status !== 'open');
    const drop = new Set(
      done
        .sort((a, b) => (a.doneAt ?? a.createdAt) - (b.doneAt ?? b.createdAt))
        .slice(0, m.commitments.length - COMMITMENT_CAP)
        .map((x) => x.id)
    );
    m.commitments = m.commitments.filter((x) => !drop.has(x.id));
  }
  await saveMemory();
  return c;
}

export async function completeCommitment(id, status = 'done') {
  const c = loadMemory().commitments.find((x) => x.id === id);
  if (!c) return null;
  c.status = status;
  if (status !== 'open') c.doneAt = Date.now();
  else delete c.doneAt;
  await saveMemory();
  return { ...c };
}

// ---------- Sessions & Transcripts ----------

export function newSession(provider = 'gemini', model = 'gemini-3.5-flash-lite') {
  const now = new Date();
  return {
    version: 1,
    id: `${stamp(now)}-${randomBytes(3).toString('hex')}`,
    startedAt: now.getTime(),
    lastActiveAt: now.getTime(),
    provider,
    model,
    messages: [],
  };
}

export async function saveSession(session) {
  if (!session?.messages?.length) return;
  session.lastActiveAt = Date.now();
  await writeJson(path.join(SESSIONS_DIR, `${session.id}.json`), session);
  await pruneSessions();
}

export async function pruneSessions() {
  let names;
  try {
    names = (await fs.readdir(SESSIONS_DIR)).filter((n) => SESSION_FILE_RE.test(n)).sort();
  } catch {
    return;
  }
  const drop = names.slice(0, Math.max(0, names.length - KEEP_SESSIONS));
  for (const n of drop) {
    await fs.unlink(path.join(SESSIONS_DIR, n)).catch(() => {});
    await fs.unlink(path.join(SESSIONS_DIR, n.replace(/\.json$/, '.folded.jsonl'))).catch(() => {});
  }
}

// ---------- Prompt Context Block ----------

export function buildMemoryPromptBlock(context = '', userName = 'Aiden') {
  const picked = pickFacts(context, 25);
  const open = openCommitments().slice(0, 15);
  if (!picked.length && !open.length) return '';
  touchFacts(picked.map((f) => f.id));
  const lines = [];
  if (picked.length) {
    lines.push(`Long-term memory about ${userName}:`);
    for (const f of picked) lines.push(`- [${f.id}] ${f.text}`);
  }
  if (open.length) {
    lines.push('Open commitments / reminders:');
    for (const c of open) {
      const dueStr = c.due ? ` (due ${new Date(c.due).toLocaleString()})` : '';
      lines.push(`- [${c.id}] ${c.text}${dueStr}`);
    }
  }
  return lines.join('\n');
}

// ---------- Jarvis Brain-Style Fact Extraction Pass ----------

function oneAtATime() {
  let last = Promise.resolve();
  return (fn) => {
    const p = last.then(fn);
    last = p.catch(() => {});
    return p;
  };
}
const memoryQueue = oneAtATime();

export function memoryPrompt(name = 'Aiden') {
  return `You read a conversation between ${name} and their Jarvis assistant and pick out lasting facts to remember about ${name}. You never talk to ${name}; you only write JSON.
Reply with one JSON object and nothing else: {"facts": [{"text": "...", "replaces": "f123"}]}.
Facts are lasting things about ${name} worth knowing in every future conversation: who they are and what they do, their projects, goals, hardware, apps and tools, people they mention, preferences and how they like to work.
- Only what ${name} said themselves or clearly showed. Nothing guessed, nothing the assistant said.
- Not small talk, passing moods, one-off tasks, or anything tied to a date/time.
- Never secrets: no passwords, API keys, codes, card or account numbers.
- One short sentence each, naming ${name}, under 200 characters.
- Return only facts that are new, or that update a current fact (set "replaces" to its id). If nothing new, return {"facts":[]}.`;
}

export function parseExtractedFacts(rawText, knownIds = []) {
  const raw = String(rawText ?? '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '');
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a < 0 || b < a) return [];
  const j = JSON.parse(raw.slice(a, b + 1));
  const known = new Set(knownIds);
  return (Array.isArray(j.facts) ? j.facts : [])
    .flatMap((f) => {
      const t = String(typeof f === 'string' ? f : f?.text ?? '').replace(/\s+/g, ' ').trim();
      if (t.length < 3 || t.length > 240 || SECRETISH.test(t)) return [];
      const replaces = typeof f?.replaces === 'string' && known.has(f.replaces) ? f.replaces : null;
      return [{ text: t, replaces }];
    })
    .slice(0, 15);
}

/**
 * Runs the Jarvis-style memory pass over recent messages using an OpenAI-compatible chat endpoint.
 */
export function runMemoryPass({ messages, apiUrl, apiKey, model, userName = 'Aiden' }) {
  return memoryQueue(async () => {
    if (!apiKey || !Array.isArray(messages) || !messages.length) return { added: [] };
    const userChars = messages
      .filter((m) => m.role === 'user')
      .map((m) => (typeof m.content === 'string' ? m.content : ''))
      .join(' ')
      .trim().length;
    if (userChars < 20) return { added: [] };

    const turns = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => `${m.role === 'user' ? userName : 'Assistant'}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content).slice(0, 200)}`)
      .join('\n')
      .slice(-6000);

    const existing = listFacts();
    const knownBlock = existing.length ? existing.map((f) => `- ${f.id}: ${f.text}`).join('\n') : '(none yet)';
    const prompt = `Current facts (id: text):\n${knownBlock}\n\nConversation, oldest first:\n${turns}\n\nWrite the JSON now.`;

    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: memoryPrompt(userName) },
          { role: 'user', content: prompt },
        ],
        max_completion_tokens: 500,
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`Memory pass HTTP ${res.status}`);
    const data = await res.json();
    const replyText = data?.choices?.[0]?.message?.content || '';
    const extracted = parseExtractedFacts(replyText, existing.map((f) => f.id));
    const added = [];
    for (const item of extracted) {
      const saved = await addFact(item.text, { replaces: item.replaces });
      if (saved) added.push(saved);
    }
    return { added, totalFacts: listFacts().length };
  });
}

// ---------- Laptop Backup, Restore & Jarvis Repo Sync ----------

export async function createBackup(label = 'manual') {
  const safeLabel = String(label || 'manual').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32) || 'manual';
  const filename = `memory-${stamp()}-${safeLabel}.json`;
  const fullPath = path.join(BACKUPS_DIR, filename);
  const snapshot = {
    ...loadMemory(),
    backedUpAt: new Date().toISOString(),
    label: safeLabel,
  };
  await writeJson(fullPath, snapshot);
  return { ok: true, filename, path: fullPath, facts: snapshot.facts.length, commitments: snapshot.commitments.length };
}

export async function listBackups() {
  try {
    const files = (await fs.readdir(BACKUPS_DIR)).filter((f) => f.endsWith('.json')).sort().reverse();
    return files.map((f) => ({ filename: f, path: path.join(BACKUPS_DIR, f) }));
  } catch {
    return [];
  }
}

export async function restoreBackup(filename) {
  const base = path.basename(String(filename || ''));
  if (!base.endsWith('.json')) throw new Error('Invalid backup filename');
  const fullPath = path.join(BACKUPS_DIR, base);
  const snap = readJson(fullPath);
  if (!snap || snap.version !== 1 || !Array.isArray(snap.facts) || !Array.isArray(snap.commitments)) {
    throw new Error('Backup file is missing or invalid');
  }
  await createBackup('pre-restore');
  memory = { version: 1, commitments: snap.commitments, facts: snap.facts };
  await saveMemory();
  return { ok: true, restored: base, facts: memory.facts.length, commitments: memory.commitments.length };
}

/**
 * Syncs facts & commitments from ~/Jarvis/Data/memory.json (the main Jarvis desktop repo on this laptop)
 * into ~/Jarvis/ESP32-Memory/memory.json without duplicating existing entries, and creates a backup snapshot.
 */
export async function syncFromJarvisRepo({ alsoExportToJarvis = false } = {}) {
  const repoMem = readJson(JARVIS_REPO_MEMORY, { backup: true });
  let importedFacts = 0;
  let importedCommitments = 0;

  if (repoMem && repoMem.version === 1) {
    const m = loadMemory();
    const existingFactKeys = new Set(m.facts.map((f) => f.text.toLowerCase().replace(/[^a-z0-9 ]/g, '')));
    for (const f of repoMem.facts || []) {
      const key = String(f.text || '').toLowerCase().replace(/[^a-z0-9 ]/g, '');
      if (key && !existingFactKeys.has(key)) {
        m.facts.push({ id: f.id || newId('f'), text: f.text, createdAt: f.createdAt || Date.now(), ...(f.usedAt ? { usedAt: f.usedAt } : {}) });
        existingFactKeys.add(key);
        importedFacts++;
      }
    }
    const existingCommitIds = new Set(m.commitments.map((c) => c.id));
    for (const c of repoMem.commitments || []) {
      if (c.id && !existingCommitIds.has(c.id)) {
        m.commitments.push(c);
        existingCommitIds.add(c.id);
        importedCommitments++;
      }
    }
    if (importedFacts > 0 || importedCommitments > 0) {
      await saveMemory();
    }
  }

  if (alsoExportToJarvis && existsSync(path.dirname(JARVIS_REPO_MEMORY))) {
    const m = loadMemory();
    await writeJson(JARVIS_REPO_MEMORY, { version: 1, commitments: m.commitments, facts: m.facts }, { backup: true });
  }

  const backup = await createBackup('jarvis-sync');
  return {
    ok: true,
    source: JARVIS_REPO_MEMORY,
    destination: MEMORY_FILE,
    importedFacts,
    importedCommitments,
    totalFacts: loadMemory().facts.length,
    totalCommitments: loadMemory().commitments.length,
    backup: backup.path,
  };
}

export function getMemorySummary() {
  const m = loadMemory();
  return {
    root: MEMORY_ROOT,
    file: MEMORY_FILE,
    version: m.version,
    facts: m.facts,
    commitments: m.commitments,
    factCount: m.facts.length,
    openCommitmentCount: m.commitments.filter((c) => c.status === 'open').length,
  };
}
